"""``/v1/dev/auth/*``: mounted only when APP_ENV is local or test (see ``main.create_app``)."""

from __future__ import annotations

import hashlib
import json
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import text

from smriti_api.core.auth import AuthContext, JwtVerifier
from smriti_api.core.db import Database
from smriti_api.core.deps import OptionalUser, Services, rate_limited
from smriti_api.core.errors import ApiError
from smriti_api.schemas.api import DevGoogleRequest, DevRefreshRequest, DevSession
from smriti_api.services import dev_auth

router = APIRouter(
    prefix="/v1/dev/auth",
    tags=["dev-auth"],
    dependencies=[rate_limited("dev_auth", "rate_dev_auth_per_min", 60, by="ip")],
)


@router.post(
    "/anonymous", response_model=DevSession, summary="Dev stand-in for Supabase anonymous sign-in"
)
async def anonymous(services: Services) -> DevSession:
    return await dev_auth.sign_in_anonymously(services.db, services.verifier)


@router.post(
    "/google",
    response_model=DevSession,
    summary="Dev stand-in for Google sign-in, or linkIdentity on a guest with link=true",
    responses={
        409: {
            "description": "identity_already_exists: the Google account has another user (merge path)"
        }
    },
)
async def google(body: DevGoogleRequest, services: Services, guest: OptionalUser) -> DevSession:
    return await dev_auth.sign_in_with_google(services.db, services.verifier, body, guest)


async def _sign_in_with_apple(
    db: Database, verifier: JwtVerifier, body: DevGoogleRequest, guest: AuthContext | None
) -> DevSession:
    """Google's dev flow with an ``apple`` identity: sign in, or link to the guest on link=true.
    Refresh works unchanged, since it reads the provider from ``raw_app_meta_data``."""
    email = body.email.lower()
    sub = body.sub or hashlib.sha256(f"apple:{email}".encode()).hexdigest()[:21]
    name = body.name.strip()
    meta = {
        "iss": "https://appleid.apple.com",
        "sub": sub,
        "email": email,
        "email_verified": True,
        "name": name,
        "full_name": name,
        "given_name": name.split()[0],
        "provider_id": sub,
    }
    params = {"e": email, "m": json.dumps(meta), "a": '{"provider":"apple","providers":["apple"]}'}
    taken = ApiError(409, "identity_already_exists", "This Apple ID already has a Smriti account")
    async with db.admin_tx() as session:
        owner = (
            await session.execute(
                text(
                    "select user_id from auth.identities where provider = 'apple' and provider_id = :s"
                ),
                {"s": sub},
            )
        ).scalar_one_or_none()
        if body.link:
            if guest is None:
                raise ApiError(401, "unauthorized", "Linking needs the guest's Bearer token")
            if not guest.is_anonymous:
                raise ApiError(409, "not_a_guest", "This session is already signed in")
            if owner is not None and owner != guest.user_id:
                raise taken
            email_taken = (
                await session.execute(
                    text(
                        "select 1 from auth.users where email = :e and not is_anonymous and id <> :u"
                    ),
                    {"e": email, "u": guest.user_id},
                )
            ).first()
            if email_taken:
                raise taken
            user_id = guest.user_id
            await session.execute(
                text(
                    "update auth.users set is_anonymous = false, email = :e, raw_user_meta_data = cast(:m as jsonb),"
                    " raw_app_meta_data = cast(:a as jsonb), last_sign_in_at = now(), updated_at = now()"
                    " where id = :u"
                ),
                {**params, "u": user_id},
            )
        elif owner is not None:
            user_id = uuid.UUID(str(owner))
            await session.execute(
                text("update auth.users set last_sign_in_at = now() where id = :u"), {"u": user_id}
            )
        else:
            existing = (
                await session.execute(
                    text("select id from auth.users where email = :e and not is_anonymous"),
                    {"e": email},
                )
            ).scalar_one_or_none()
            if existing is None:
                existing = (
                    await session.execute(
                        text(
                            "insert into auth.users (email, is_anonymous, raw_user_meta_data,"
                            " raw_app_meta_data, last_sign_in_at)"
                            " values (:e, false, cast(:m as jsonb), cast(:a as jsonb), now()) returning id"
                        ),
                        params,
                    )
                ).scalar_one()
            user_id = uuid.UUID(str(existing))
        if owner is None:
            await session.execute(
                text(
                    "insert into auth.identities (user_id, provider, provider_id, identity_data)"
                    " values (:u, 'apple', :s, cast(:m as jsonb))"
                ),
                {"u": user_id, "s": sub, "m": params["m"]},
            )
    return dev_auth._session(
        verifier,
        user_id,
        is_anonymous=False,
        email=email,
        provider="apple",
        user_metadata=dev_auth._token_metadata(meta),
    )


# Not in the OpenAPI document, so packages/api-client needs no regeneration for a local-only route.
@router.post(
    "/apple",
    response_model=DevSession,
    include_in_schema=False,
    summary="Dev stand-in for Sign in with Apple, or linkIdentity on a guest with link=true",
)
async def apple(body: DevGoogleRequest, services: Services, guest: OptionalUser) -> DevSession:
    return await _sign_in_with_apple(services.db, services.verifier, body, guest)


@router.post(
    "/refresh",
    response_model=DevSession,
    summary="Dev stand-in for Supabase's refresh_token grant",
    responses={401: {"description": "invalid_grant or session_ended"}},
)
async def refresh(body: DevRefreshRequest, services: Services) -> DevSession:
    return await dev_auth.refresh(services.db, services.verifier, body.refresh_token)


class DevVerifyOtpRequest(BaseModel):
    token_hash: Annotated[str, Field(min_length=16, max_length=256)]
    type: Literal["email"] = "email"


@router.post(
    "/verify-otp",
    response_model=DevSession,
    summary="Dev stand-in for verifyOtp with a token hash (a managed child's session)",
    responses={401: {"description": "otp_expired: used, unknown or older than 5 minutes"}},
)
async def verify_otp(body: DevVerifyOtpRequest, services: Services) -> DevSession:
    return await dev_auth.verify_token_hash(
        services.db, services.verifier, services.auth_admin, body.token_hash
    )
