"""Fakes for every provider interface. They are clearly fake: names start with ``Fake`` and
outputs are marked (``fake://`` URLs, ``[fake]`` text, ``fake-*`` model names), so nothing can
pass for real output. Image and speech bytes are still real files (a grey PNG, silent MP3
frames), so the local stack can store, serve and play them."""

from __future__ import annotations

import hashlib
import json
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime, timedelta
from typing import Literal

from smriti_api.ai.interfaces import (
    AudioResult,
    ChatMessage,
    GeneratedImage,
    ImageResult,
    LLMChunk,
    LLMResult,
    Tier,
    ToolSpec,
    Transcript,
    VoiceContext,
    VoiceSession,
)

# A 64x64 grey PNG with a "smriti fake image" text chunk: services/media.py accepts it.
FAKE_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAAAAACPAi4CAAAAGXRFWHRDb21tZW50AHNtcml0aSBmYWtlIGltYWdl"
    "MAxrkAAAACpJREFUeNrtzEERAAAMAiD7JzOWIfbbQQDSowgEAoFAIBAIBAKBQCD4HgwECoC1kY5DTwAAAABJRU5E"
    "rkJggg=="
)
# 10 silent MPEG-1 Layer III frames (32 kbps, 48 kHz, mono, 96 bytes each): 0.24 s of silence.
# Each frame is a 4-byte header and zeroed side info, which decodes to silence.
SILENT_MP3 = (b"\xff\xfb\x14\xc0" + bytes(92)) * 10


class FakeLLMProvider:
    name = "fake"

    def __init__(self, replies: Sequence[str] | None = None) -> None:
        self._replies = list(replies or [])
        self.calls: list[tuple[Tier, list[ChatMessage]]] = []

    def _next(self, messages: Sequence[ChatMessage]) -> str:
        if self._replies:
            return self._replies.pop(0)
        last = next((m.content for m in reversed(messages) if m.role == "user"), "")
        text = f"[fake] {last if isinstance(last, str) else 'ok'}"
        system = " ".join(str(m.content) for m in messages if m.role == "system")
        # Role play asks for JSON only ({"reply", "goals_met", "step_out"}); answer in that shape.
        if '"goals_met"' in system:
            return json.dumps({"reply": text, "goals_met": [], "step_out": False})
        # The Feynman grader (services/feynman.py) asks for its rubric as JSON only.
        if '"covered"' in system and '"misconceptions"' in system:
            return json.dumps(
                {
                    "covered": [0],
                    "misconceptions": [],
                    "clarity": 50,
                    "follow_ups": ["[fake] Can you explain the next key point?"],
                }
            )
        return text

    async def complete(
        self,
        messages: Sequence[ChatMessage],
        *,
        tier: Tier,
        tools: Sequence[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> LLMResult:
        self.calls.append((tier, list(messages)))
        text = self._next(messages)
        return LLMResult(
            text=text, model=f"fake-{tier}", tokens_in=len(messages), tokens_out=len(text.split())
        )

    async def stream(
        self,
        messages: Sequence[ChatMessage],
        *,
        tier: Tier,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> AsyncIterator[LLMChunk]:
        self.calls.append((tier, list(messages)))
        words = self._next(messages).split(" ")
        for i, word in enumerate(words):
            yield LLMChunk(
                delta=word + (" " if i < len(words) - 1 else ""), done=i == len(words) - 1
            )


class FakeImageProvider:
    name = "fake"

    def __init__(self) -> None:
        self.prompts: list[str] = []

    async def generate(
        self,
        prompt: str,
        *,
        size: str = "1K",
        ratio: str = "1:1",
        seed: int | None = None,
        reference_images: Sequence[str] | None = None,
        response_format: Literal["url", "b64_json"] = "url",
    ) -> ImageResult:
        self.prompts.append(prompt)
        digest = hashlib.sha256(f"{prompt}|{size}|{ratio}|{seed}".encode()).hexdigest()[:16]
        # The fake:// URL marks it; the bytes are what media.image_bytes reads.
        return ImageResult(
            images=[GeneratedImage(url=f"fake://image/{digest}", b64_json=FAKE_PNG_B64)],
            model="fake-image",
        )


class FakeTTSProvider:
    name = "fake"

    async def tts(self, text: str, *, voice: str | None, locale: str) -> AudioResult:
        return AudioResult(audio=SILENT_MP3, mime="audio/mpeg", model="fake-tts")


class FakeSTTProvider:
    name = "fake"

    def __init__(self, text: str = "[fake transcript]") -> None:
        self._text = text

    async def stt(self, audio: bytes, *, mime: str, locale: str) -> Transcript:
        return Transcript(text=self._text, model="fake-stt", confidence=1.0)


class FakeRealtimeVoiceProvider:
    name = "fake"

    def __init__(self) -> None:
        self.contexts: list[VoiceContext] = []

    async def create_session(self, context: VoiceContext) -> VoiceSession:
        self.contexts.append(context)
        return VoiceSession(
            token="fake-voice-token",  # noqa: S106 - a fake's marker value
            expires_at=datetime.now(UTC) + timedelta(seconds=context.ttl_s or 600),
            model="fake-voice",
            provider=self.name,
        )
