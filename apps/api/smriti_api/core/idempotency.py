"""Idempotency keys for mutations that touch progress or money (AGENTS.md "API", TRD §5).

The client sends ``Idempotency-Key``. The first request with a key runs and its response is
stored in Redis for 24 hours; a repeat with the same key and body gets the stored response.
The same key with a different body is a 422. DB_SCHEMA has no idempotency table, so Redis is
the store; sync events are idempotent by ``event_id`` in Postgres instead.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from redis.asyncio import Redis

from smriti_api.core.errors import ApiError

TTL_S = 24 * 3600
# A lock lasts this long and is renewed while its mutation runs. A crashed holder blocks its key
# for at most this long.
LOCK_TTL_S = 60
# The lock holds the owner's token: release and renewal touch it only while the token matches.
_RELEASE = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0"
)
_EXTEND = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then"
    " return redis.call('expire', KEYS[1], ARGV[2]) end return 0"
)


def body_fingerprint(body: Any) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()


def validate_key(key: str | None, *, required: bool = True) -> str | None:
    if key is None:
        if required:
            raise ApiError(400, "idempotency_key_required", "Send an Idempotency-Key header")
        return None
    if not 8 <= len(key) <= 128 or not all(c.isalnum() or c in "-_:." for c in key):
        raise ApiError(
            400, "idempotency_key_invalid", "Idempotency-Key must be 8-128 safe characters"
        )
    return key


class IdempotencyStore:
    def __init__(self, redis: Redis) -> None:
        self._redis = redis

    async def run(
        self,
        *,
        scope: str,
        subject: str,
        key: str,
        body: Any,
        fn: Callable[[], Awaitable[tuple[int, Any]]],
    ) -> tuple[int, Any]:
        base = f"idem:{scope}:{subject}:{key}"
        lock = f"{base}:lock"
        fingerprint = body_fingerprint(body)
        stored = await self._redis.get(base)
        if stored is not None:
            return self._replay(stored, fingerprint)
        token = uuid.uuid4().hex
        acquired = await self._redis.set(lock, token, nx=True, ex=LOCK_TTL_S)
        if not acquired:
            stored = await self._redis.get(base)
            if stored is not None:
                return self._replay(stored, fingerprint)
            raise ApiError(409, "idempotency_in_progress", "The same request is still running")
        renewal = asyncio.create_task(self._renew(lock, token))
        try:
            # The read above can predate another request's stored result, so read again here.
            stored = await self._redis.get(base)
            if stored is not None:
                return self._replay(stored, fingerprint)
            status, result = await fn()
            if status < 500:
                record = json.dumps(
                    {"fp": fingerprint, "status": status, "body": result}, default=str
                )
                await self._redis.set(base, record, ex=TTL_S)
            return status, result
        finally:
            renewal.cancel()
            await self._redis.register_script(_RELEASE)(keys=[lock], args=[token])

    async def _renew(self, lock: str, token: str) -> None:
        """Keeps the lock alive while the mutation runs, so a slow AI call cannot outlive it."""
        while True:
            await asyncio.sleep(LOCK_TTL_S / 3)
            await self._redis.register_script(_EXTEND)(keys=[lock], args=[token, LOCK_TTL_S])

    @staticmethod
    def _replay(stored: str, fingerprint: str) -> tuple[int, Any]:
        record = json.loads(stored)
        if record["fp"] != fingerprint:
            raise ApiError(
                422,
                "idempotency_key_reused",
                "This Idempotency-Key was used for a different request",
            )
        return int(record["status"]), record["body"]
