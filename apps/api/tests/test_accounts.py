"""Dev auth, link, guest merge, deletion and guest erase (auth flow §6.3-6.8)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from smriti_api.core.deps import AppServices
from smriti_api.services.accounts import merge_guest, purge_deleted_accounts
from smriti_api.services.analytics import FakeAnalyticsSink
from smriti_api.services.jobs import InlineJobQueue, JobDeps
from tests.helpers import (
    Session,
    event,
    get_state,
    google,
    lesson_completed,
    new_guest,
    post_events,
)


def email() -> str:
    return f"learner-{uuid.uuid4().hex[:10]}@example.com"


async def signed_in(client: httpx.AsyncClient, address: str | None = None) -> Session:
    r = await google(client, address or email())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["user"]["is_anonymous"] is False
    return Session(
        token=body["access_token"], user_id=uuid.UUID(body["user"]["id"]), device_id=uuid.uuid4()
    )


async def drain(services: AppServices) -> None:
    if isinstance(services.jobs, InlineJobQueue):
        await services.jobs.drain()


async def test_dev_token_is_shaped_like_supabase(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    guest = await new_guest(client)
    ctx = await services.verifier.verify(guest.token)
    assert ctx.is_anonymous
    assert ctx.role == "authenticated"
    assert ctx.claims["aud"] == "authenticated"
    assert ctx.amr[0].method == "anonymous"
    me = await client.get("/v1/me", headers=guest.headers)
    assert me.status_code == 200
    assert me.json()["profile"]["is_guest"] is True


async def test_link_keeps_the_user_and_its_progress(client: httpx.AsyncClient) -> None:
    guest = await new_guest(client)
    await post_events(client, guest, [lesson_completed()])
    r = await google(client, email(), "Asha Verma", link_as=guest)
    assert r.status_code == 200, r.text
    linked = Session(
        token=r.json()["access_token"],
        user_id=uuid.UUID(r.json()["user"]["id"]),
        device_id=guest.device_id,
    )
    assert linked.user_id == guest.user_id
    assert r.json()["user"]["is_anonymous"] is False

    headers = {**linked.headers, "Idempotency-Key": "link-0001"}
    first = await client.post("/v1/auth/linked", json={}, headers=headers)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["profile"]["display_name"] == "Asha"
    assert body["profile"]["is_guest"] is False
    assert body["consent_needed"] is False
    again = await client.post("/v1/auth/linked", json={}, headers=headers)
    assert again.json() == body
    me = (await client.get("/v1/me", headers=linked.headers)).json()
    assert me["handle"].startswith("learner_")
    assert me["signed_up_at"] is not None
    state = await get_state(client, linked)
    assert state["streak"]["current"] == 1


async def test_minor_gets_no_public_handle(client: httpx.AsyncClient) -> None:
    guest = await new_guest(client)
    await post_events(client, guest, [event("onboarding_answer", {"step": "class", "value": 8})])
    r = await google(client, email(), "Ravi Kumar", link_as=guest)
    token = r.json()["access_token"]
    await client.post("/v1/auth/linked", json={}, headers={"Authorization": f"Bearer {token}"})
    me = (await client.get("/v1/me", headers={"Authorization": f"Bearer {token}"})).json()
    assert me["profile"]["age_band"] == "13_17"
    assert me["handle"] is None
    assert me["discoverable"] is False
    assert me["profile"]["display_name"] == "Ravi"


async def test_guest_gets_login_required_on_hard_login_endpoints(client: httpx.AsyncClient) -> None:
    guest = await new_guest(client)
    r = await client.post("/v1/auth/linked", json={}, headers=guest.headers)
    assert r.status_code == 401
    assert r.json()["code"] == "login_required"
    assert r.json()["reason"] == "link"
    assert r.headers["content-type"].startswith("application/problem+json")


async def test_merge_guest_into_existing_account(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    address = email()
    account = await signed_in(client, address)
    yesterday = datetime.now(UTC) - timedelta(days=1)
    await post_events(
        client,
        account,
        [lesson_completed(at=yesterday), event("pet_named", {"species": "cat", "name": "Miso"})],
    )

    guest = await new_guest(client)
    deck, card = str(uuid.uuid4()), str(uuid.uuid4())
    await post_events(
        client,
        guest,
        [
            lesson_completed(),
            event("pet_named", {"species": "dog", "name": "Bholu"}),
            event(
                "deck_card_upserted",
                {"user_card_id": card, "deck_id": deck, "front": "a", "back": "b"},
            ),
            event(
                "review_rated",
                {"card_ref": f"d:{card}", "rating": 3, "confidence": None, "ms_to_answer": 1},
            ),
        ],
    )

    # linkIdentity fails: the Google account already has a Smriti account.
    r = await google(client, address, link_as=guest)
    assert r.status_code == 409
    assert r.json()["code"] == "identity_already_exists"

    intent = await client.post(
        "/v1/account/merge-intents", json={"has_unsent_events": False}, headers=guest.headers
    )
    assert intent.status_code == 200, intent.text
    token = intent.json()["merge_intent"]

    signed_back = await signed_in(client, address)
    assert signed_back.user_id == account.user_id
    r = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": True},
        headers={
            **signed_back.headers,
            "X-Device-Id": str(guest.device_id),
            "Idempotency-Key": "merge-0001",
        },
    )
    assert r.status_code == 202, r.text
    merge_id = r.json()["merge_id"]
    await drain(services)

    status = (
        await client.get(f"/v1/account/merges/{merge_id}", headers=signed_back.headers)
    ).json()
    assert status["status"] == "done", status
    assert status["stats"]["pet_kept"] in ("account", "both")
    assert status["stats"]["days_added"] >= 1

    state = await get_state(client, signed_back)
    assert state["streak"]["current"] == 2  # yesterday (account) + today (guest)
    assert state["wallet"]["xp_total"] >= 32
    assert state["pet"]["name"] == "Miso"  # the account's buddy stays the main pet
    assert [c["card_ref"] for c in state["srs"]["cards"]] == [f"d:{card}"]

    gone = await client.get("/v1/me", headers=guest.headers)
    assert gone.status_code == 401
    assert gone.json()["code"] == "session_ended"

    # The intent was single use.
    again = await client.post(
        "/v1/account/merges", json={"merge_intent": token}, headers=signed_back.headers
    )
    assert again.status_code == 410
    assert isinstance(services.analytics, FakeAnalyticsSink)
    assert (guest.user_id, account.user_id) in services.analytics.aliases


async def test_merge_without_progress_only_deletes_the_guest(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    await post_events(client, guest, [lesson_completed()])
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]
    r = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": False},
        headers={**account.headers, "X-Device-Id": str(guest.device_id)},
    )
    await drain(services)
    status = (
        await client.get(f"/v1/account/merges/{r.json()['merge_id']}", headers=account.headers)
    ).json()
    assert status["status"] == "done"
    state = await get_state(client, account)
    assert state["streak"]["current"] == 0
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 401


async def test_merge_retry_after_copy_does_not_add_progress_twice(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert isinstance(services.jobs, InlineJobQueue)
    account = await signed_in(client)
    guest = await new_guest(client)
    async with services.db.admin_tx() as session:
        await session.execute(
            text(
                "insert into learn.concept_mastery (user_id, concept_id, attempts, correct) "
                "values (:a, 'merge-retry-test', 2, 1), (:b, 'merge-retry-test', 3, 2)"
            ),
            {"a": guest.user_id, "b": account.user_id},
        )

    original_delete = services.auth_admin.delete_user
    delete_attempts = 0

    async def fail_once(user_id: uuid.UUID) -> None:
        nonlocal delete_attempts
        delete_attempts += 1
        if delete_attempts == 1:
            raise RuntimeError("simulated auth outage")
        await original_delete(user_id)

    monkeypatch.setattr(services.auth_admin, "delete_user", fail_once)
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]
    response = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": True},
        headers={
            **account.headers,
            "X-Device-Id": str(guest.device_id),
            "Idempotency-Key": "merge-retry-copy",
        },
    )
    assert response.status_code == 202
    await drain(services)
    merge_id = uuid.UUID(response.json()["merge_id"])
    async with services.db.admin_tx() as session:
        checkpoint = (
            await session.execute(
                text("select status, data_merged_at, stats from app.account_merges where id = :m"),
                {"m": merge_id},
            )
        ).one()
        first = (
            await session.execute(
                text(
                    "select attempts, correct from learn.concept_mastery where user_id = :u and concept_id = 'merge-retry-test'"
                ),
                {"u": account.user_id},
            )
        ).one()
    assert checkpoint.data_merged_at is not None
    assert checkpoint.status == "failed"
    assert tuple(first) == (5, 3)

    result = await merge_guest(services.jobs._deps, merge_id)
    assert result["status"] == "done"
    assert result["stats"] == checkpoint.stats
    async with services.db.admin_tx() as session:
        after = (
            await session.execute(
                text(
                    "select attempts, correct from learn.concept_mastery where user_id = :u and concept_id = 'merge-retry-test'"
                ),
                {"u": account.user_id},
            )
        ).one()
    assert tuple(after) == (5, 3)


async def test_simultaneous_merge_jobs_run_external_effects_once(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert isinstance(services.jobs, InlineJobQueue)
    account = await signed_in(client)
    guest = await new_guest(client)
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]

    async def leave_queued(*args: object, **kwargs: object) -> None:
        pass

    monkeypatch.setattr(services.jobs, "enqueue", leave_queued)
    response = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": True},
        headers={**account.headers, "X-Device-Id": str(guest.device_id)},
    )
    merge_id = uuid.UUID(response.json()["merge_id"])
    entered, release = asyncio.Event(), asyncio.Event()
    original_delete = services.auth_admin.delete_user
    deletes = 0

    async def delayed_delete(user_id: uuid.UUID) -> None:
        nonlocal deletes
        deletes += 1
        entered.set()
        await release.wait()
        await original_delete(user_id)

    monkeypatch.setattr(services.auth_admin, "delete_user", delayed_delete)
    first = asyncio.create_task(merge_guest(services.jobs._deps, merge_id))
    await asyncio.wait_for(entered.wait(), timeout=5)
    try:
        assert await merge_guest(services.jobs._deps, merge_id) == {"status": "skipped"}
    finally:
        release.set()
    assert (await asyncio.wait_for(first, timeout=5))["status"] == "done"
    assert deletes == 1


async def test_merge_intent_rules(client: httpx.AsyncClient) -> None:
    account = await signed_in(client)
    r = await client.post("/v1/account/merge-intents", json={}, headers=account.headers)
    assert r.json()["code"] == "not_a_guest"
    r = await client.post(
        "/v1/account/merges", json={"merge_intent": "x" * 40}, headers=account.headers
    )
    assert r.status_code == 410
    assert r.json()["code"] == "merge_intent_invalid"


async def test_guardian_merge_requires_conversion_and_preserves_child_link(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    guardian = await signed_in(client)
    child = await new_guest(client)
    guest = await new_guest(client)
    async with services.db.admin_tx() as session:
        await session.execute(
            text("update app.profiles set account_kind = 'guardian' where user_id = :u"),
            {"u": guardian.user_id},
        )
        await session.execute(
            text(
                "insert into app.guardian_links (guardian_user_id, learner_user_id, kind) values (:g, :c, 'consent')"
            ),
            {"g": guardian.user_id, "c": child.user_id},
        )
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]
    headers = {**guardian.headers, "X-Device-Id": str(guest.device_id)}
    denied = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": True, "convert_guardian": False},
        headers={**headers, "Idempotency-Key": "guardian-no-conversion"},
    )
    assert denied.status_code == 409
    assert denied.json()["code"] == "account_is_guardian"
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 200
    accepted = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token, "include_progress": True, "convert_guardian": True},
        headers={**headers, "Idempotency-Key": "guardian-with-conversion"},
    )
    assert accepted.status_code == 202
    await drain(services)
    async with services.db.admin_tx() as session:
        kind = (
            await session.execute(
                text("select account_kind from app.profiles where user_id = :u"),
                {"u": guardian.user_id},
            )
        ).scalar_one()
        links = (
            await session.execute(
                text(
                    "select count(*) from app.guardian_links where guardian_user_id = :g and learner_user_id = :c and revoked_at is null"
                ),
                {"g": guardian.user_id, "c": child.user_id},
            )
        ).scalar_one()
    assert kind == "learner"
    assert links == 1
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 401


async def test_merge_rejects_unsent_progress_and_a_different_device(
    client: httpx.AsyncClient,
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    token = (
        await client.post(
            "/v1/account/merge-intents", json={"has_unsent_events": True}, headers=guest.headers
        )
    ).json()["merge_intent"]
    wrong_device = await client.post(
        "/v1/account/merges", json={"merge_intent": token}, headers=account.headers
    )
    assert (wrong_device.status_code, wrong_device.json()["code"]) == (403, "merge_device_mismatch")
    unsent = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token},
        headers={**account.headers, "X-Device-Id": str(guest.device_id)},
    )
    assert (unsent.status_code, unsent.json()["code"]) == (409, "merge_unsent_events")
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 200


async def test_merge_rejects_a_guest_linked_after_the_intent_was_issued(
    client: httpx.AsyncClient,
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]
    assert (await google(client, email(), link_as=guest)).status_code == 200
    response = await client.post(
        "/v1/account/merges",
        json={"merge_intent": token},
        headers={**account.headers, "X-Device-Id": str(guest.device_id)},
    )
    assert (response.status_code, response.json()["code"]) == (409, "source_not_guest")


async def test_merge_queue_failure_can_retry_without_reusing_the_guest(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    token = (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
        "merge_intent"
    ]
    original_enqueue = services.jobs.enqueue
    attempts = 0

    async def fail_once(job: str, *args: object, job_id: str | None = None) -> None:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("simulated queue outage")
        await original_enqueue(job, *args, job_id=job_id)

    monkeypatch.setattr(services.jobs, "enqueue", fail_once)
    headers = {
        **account.headers,
        "X-Device-Id": str(guest.device_id),
        "Idempotency-Key": "merge-queue-retry",
    }
    body = {"merge_intent": token, "include_progress": True}
    with pytest.raises(RuntimeError, match="simulated queue outage"):
        await client.post("/v1/account/merges", json=body, headers=headers)
    async with services.db.admin_tx() as session:
        first_id = (
            await session.execute(
                text("select id from app.account_merges where source_user_id = :u"),
                {"u": guest.user_id},
            )
        ).scalar_one()
    changed = await client.post(
        "/v1/account/merges", json={**body, "include_progress": False}, headers=headers
    )
    assert (changed.status_code, changed.json()["code"]) == (422, "idempotency_key_reused")
    other_device = await client.post(
        "/v1/account/merges", json=body, headers={**headers, "X-Device-Id": str(uuid.uuid4())}
    )
    assert (other_device.status_code, other_device.json()["code"]) == (403, "merge_device_mismatch")
    retried = await client.post("/v1/account/merges", json=body, headers=headers)
    assert retried.status_code == 202
    assert uuid.UUID(retried.json()["merge_id"]) == first_id
    await drain(services)
    assert (await client.get(f"/v1/account/merges/{first_id}", headers=account.headers)).json()[
        "status"
    ] == "done"
    async with services.db.admin_tx() as session:
        assert (
            await session.execute(
                text("select count(*) from app.account_merges where source_user_id = :u"),
                {"u": guest.user_id},
            )
        ).scalar_one() == 1


async def test_only_one_merge_can_claim_a_guest_and_late_sync_is_kept(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await signed_in(client)
    other = await signed_in(client)
    guest = await new_guest(client)
    tokens = [
        (await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)).json()[
            "merge_intent"
        ]
        for _ in range(2)
    ]

    async def hold_job(_job: str, *_args: object, job_id: str | None = None) -> None:
        del job_id

    monkeypatch.setattr(services.jobs, "enqueue", hold_job)
    responses = await asyncio.gather(
        *[
            client.post(
                "/v1/account/merges",
                json={"merge_intent": token},
                headers={
                    **target.headers,
                    "X-Device-Id": str(guest.device_id),
                    "Idempotency-Key": f"merge-race-{i:04d}",
                },
            )
            for i, (target, token) in enumerate(zip([account, other], tokens, strict=True))
        ]
    )
    assert sorted(r.status_code for r in responses) == [202, 409]
    late = await client.post(
        "/v1/sync/events",
        json={"device_id": str(guest.device_id), "events": [lesson_completed()]},
        headers=guest.headers,
    )
    assert (late.status_code, late.json()["code"]) == (409, "guest_merge_in_progress")
    with pytest.raises(DBAPIError, match="guest_merge_in_progress"):
        async with services.db.admin_tx() as session:
            await session.execute(
                text("update auth.users set is_anonymous = false where id = :u"),
                {"u": guest.user_id},
            )


async def test_guest_sync_waits_only_while_a_merge_can_still_run(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    account = await signed_in(client)
    # (status, code, attempts, sync status). The sweeper retries merge_error below 9 attempts.
    for status, code, attempts, expected in (
        ("failed", "merge_error", 3, 409),
        ("failed", "merge_error", 9, 200),
        ("failed", "target_unavailable", 1, 200),
    ):
        guest = await new_guest(client)
        async with services.db.admin_tx() as session:
            await session.execute(
                text(
                    "insert into app.account_merges (source_user_id, target_user_id, status,"
                    " failure_code, attempts) values (:a, :b, :s, :c, :n)"
                ),
                {"a": guest.user_id, "b": account.user_id, "s": status, "c": code, "n": attempts},
            )
        late = await client.post(
            "/v1/sync/events",
            json={"device_id": str(guest.device_id), "events": [lesson_completed()]},
            headers=guest.headers,
        )
        assert late.status_code == expected, (code, attempts, late.text)


async def test_link_waiting_on_merge_lock_cannot_upgrade_the_guest(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    started = asyncio.Event()

    async def upgrade() -> None:
        async with services.db.admin_tx() as session:
            started.set()
            await session.execute(
                text("update auth.users set is_anonymous = false where id = :u"),
                {"u": guest.user_id},
            )

    async with services.db.admin_tx() as session:
        assert (
            await session.execute(text("select app.lock_merge_guest(:u)"), {"u": guest.user_id})
        ).scalar_one()
        await session.execute(
            text(
                "insert into app.account_merges (source_user_id, target_user_id, status) values (:a, :b, 'queued')"
            ),
            {"a": guest.user_id, "b": account.user_id},
        )
        task = asyncio.create_task(upgrade())
        await started.wait()
        async with asyncio.timeout(3):
            while True:
                async with services.db.admin_tx() as observer:
                    waiting = (
                        await observer.execute(
                            text(
                                "select exists(select 1 from pg_stat_activity "
                                "where wait_event_type = 'Lock' "
                                "and query like 'update auth.users set is_anonymous = false%')"
                            )
                        )
                    ).scalar_one()
                if waiting:
                    break
                await asyncio.sleep(0.01)
    with pytest.raises(DBAPIError, match="guest_merge_in_progress"):
        await task


async def test_deletion_grace_cancel_and_purge(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    account = await signed_in(client)
    r = await client.post(
        "/v1/account/deletion", headers={**account.headers, "Idempotency-Key": "delete-0001"}
    )
    assert r.status_code == 202, r.text
    when = datetime.fromisoformat(r.json()["scheduled_for"])
    assert timedelta(days=6, hours=23) < when - datetime.now(UTC) <= timedelta(days=7)

    blocked = await client.get("/v1/me", headers=account.headers)
    assert blocked.status_code == 409
    assert blocked.json()["code"] == "account_deletion_scheduled"

    cancel = await client.delete("/v1/account/deletion", headers=account.headers)
    assert cancel.status_code == 200
    assert (await client.get("/v1/me", headers=account.headers)).status_code == 200

    await client.post("/v1/account/deletion", headers=account.headers)
    async with services.db.admin_tx() as session:
        await session.execute(
            text(
                "update app.profiles set deletion_scheduled_for = now() - interval '1 minute' where user_id = :u"
            ),
            {"u": account.user_id},
        )
    deps = JobDeps(db=services.db, auth_admin=services.auth_admin, analytics=services.analytics)
    assert await purge_deleted_accounts(deps) >= 1
    async with services.db.admin_tx() as session:
        left = (
            await session.execute(
                text("select count(*) from auth.users where id = :u"), {"u": account.user_id}
            )
        ).scalar_one()
    assert left == 0


async def test_deletion_needs_a_recent_sign_in(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    account = await signed_in(client)
    stale, _ = services.verifier.mint_dev_token(
        account.user_id, is_anonymous=False, provider="google"
    )
    ctx = await services.verifier.verify(stale)
    assert ctx.amr_fresh_within(300)
    # Re-sign the same claims with an old sign-in time.
    import jwt

    claims = dict(ctx.claims)
    claims["amr"] = [{"method": "oauth", "timestamp": int(datetime.now(UTC).timestamp()) - 3600}]
    old = jwt.encode(claims, services.verifier.dev_secret, algorithm="HS256")
    r = await client.post("/v1/account/deletion", headers={"Authorization": f"Bearer {old}"})
    assert r.status_code == 401
    assert r.json()["code"] == "reauth_required"


async def test_guest_erase(client: httpx.AsyncClient) -> None:
    guest = await new_guest(client)
    await post_events(client, guest, [lesson_completed()])
    r = await client.delete("/v1/account", headers=guest.headers)
    assert r.status_code == 204
    assert (await client.delete("/v1/account", headers=guest.headers)).status_code == 204
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 401
    account = await signed_in(client)
    r = await client.delete("/v1/account", headers=account.headers)
    assert r.status_code == 409


async def test_guest_erase_does_not_delete_a_queued_merge_source(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    await post_events(client, guest, [lesson_completed()])
    intent = (
        await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)
    ).json()["merge_intent"]

    async def leave_queued(*args: object, **kwargs: object) -> None:
        pass

    monkeypatch.setattr(services.jobs, "enqueue", leave_queued)
    started = await client.post(
        "/v1/account/merges",
        json={"merge_intent": intent, "include_progress": True},
        headers={**account.headers, "X-Device-Id": str(guest.device_id)},
    )
    assert started.status_code == 202
    erased = await client.delete("/v1/account", headers=guest.headers)
    assert erased.status_code == 409
    assert erased.json()["code"] == "guest_merge_in_progress"
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 200

    assert isinstance(services.jobs, InlineJobQueue)
    result = await merge_guest(services.jobs._deps, uuid.UUID(started.json()["merge_id"]))
    assert result["status"] == "done"
    assert (await get_state(client, account))["streak"]["current"] > 0


async def test_merge_and_link_are_blocked_during_guest_erase(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await signed_in(client)
    guest = await new_guest(client)
    intent = (
        await client.post("/v1/account/merge-intents", json={}, headers=guest.headers)
    ).json()["merge_intent"]
    entered = asyncio.Event()
    release = asyncio.Event()
    original_delete = services.auth_admin.delete_user

    async def delayed_delete(user_id: uuid.UUID) -> None:
        entered.set()
        await release.wait()
        await original_delete(user_id)

    monkeypatch.setattr(services.auth_admin, "delete_user", delayed_delete)
    erase = asyncio.create_task(client.delete("/v1/account", headers=guest.headers))
    await asyncio.wait_for(entered.wait(), timeout=5)
    try:
        response = await client.post(
            "/v1/account/merges",
            json={"merge_intent": intent, "include_progress": True},
            headers={**account.headers, "X-Device-Id": str(guest.device_id)},
        )
        assert response.status_code == 409
        assert response.json()["code"] == "guest_erasure_in_progress"
        with pytest.raises(DBAPIError, match="guest_erasure_in_progress"):
            async with services.db.admin_tx() as session:
                await session.execute(
                    text("update auth.users set is_anonymous = false where id = :u"),
                    {"u": guest.user_id},
                )
    finally:
        release.set()
    assert (await asyncio.wait_for(erase, timeout=5)).status_code == 204


async def test_old_guest_token_cannot_erase_a_linked_account(client: httpx.AsyncClient) -> None:
    guest = await new_guest(client)
    linked = await google(client, email(), "Asha", link_as=guest)
    assert linked.status_code == 200
    erased = await client.delete("/v1/account", headers=guest.headers)
    assert erased.status_code == 409
    assert erased.json()["code"] == "not_a_guest"
    linked_session = Session(
        token=linked.json()["access_token"], user_id=guest.user_id, device_id=guest.device_id
    )
    assert (await client.get("/v1/me", headers=linked_session.headers)).status_code == 200


async def test_failed_guest_erase_can_be_retried_without_allowing_a_link(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    guest = await new_guest(client)
    original_delete = services.auth_admin.delete_user
    failures = 0

    async def fail_once(user_id: uuid.UUID) -> None:
        nonlocal failures
        failures += 1
        if failures == 1:
            raise RuntimeError("simulated auth outage")
        await original_delete(user_id)

    monkeypatch.setattr(services.auth_admin, "delete_user", fail_once)
    with pytest.raises(RuntimeError, match="simulated auth outage"):
        await client.delete("/v1/account", headers=guest.headers)
    context = await services.verifier.verify(guest.token)
    with pytest.raises(DBAPIError, match="permission denied"):
        async with services.db.user_tx(context.claims) as session:
            await session.execute(
                text("delete from app.guest_erasure_claims where user_id = :u"),
                {"u": guest.user_id},
            )
    with pytest.raises(DBAPIError, match="guest_erasure_in_progress"):
        async with services.db.admin_tx() as session:
            await session.execute(
                text("update auth.users set is_anonymous = false where id = :u"),
                {"u": guest.user_id},
            )
    assert (await client.delete("/v1/account", headers=guest.headers)).status_code == 204
    assert (await client.get("/v1/me", headers=guest.headers)).status_code == 401


async def test_guest_erase_retry_after_lost_success_response(
    client: httpx.AsyncClient, services: AppServices, monkeypatch: pytest.MonkeyPatch
) -> None:
    guest = await new_guest(client)
    original_delete = services.auth_admin.delete_user

    async def delete_then_disconnect(user_id: uuid.UUID) -> None:
        await original_delete(user_id)
        raise RuntimeError("simulated lost response")

    monkeypatch.setattr(services.auth_admin, "delete_user", delete_then_disconnect)
    with pytest.raises(RuntimeError, match="simulated lost response"):
        await client.delete("/v1/account", headers=guest.headers)
    assert (await client.delete("/v1/account", headers=guest.headers)).status_code == 204
