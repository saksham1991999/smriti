"""Refuses an oversized request body before FastAPI reads it.

A route dependency runs after FastAPI has read the body, so the size cap for a batch route is
enforced here as a pure ASGI middleware. Uvicorn frames a request by its Content-Length, so the
body cannot be longer than that header says. A request without one (a chunked body) is refused.
"""

from __future__ import annotations

from starlette.types import ASGIApp, Receive, Scope, Send

from smriti_api.core.errors import problem_response


class BodyLimit:
    def __init__(self, app: ASGIApp, *, path: str, max_bytes: int) -> None:
        self._app = app
        self._path = path
        self._max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] != self._path or scope["method"] != "POST":
            await self._app(scope, receive, send)
            return
        length = dict(scope["headers"]).get(b"content-length")
        if length is None:
            refused = problem_response(411, "length_required", "Send a Content-Length")
        elif int(length) > self._max_bytes:
            refused = problem_response(
                413, "batch_too_large", "Send fewer events", limit=self._max_bytes
            )
        else:
            await self._app(scope, receive, send)
            return
        await refused(scope, receive, send)
