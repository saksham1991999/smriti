import pytest

from smriti_api.core.config import Settings


@pytest.mark.parametrize(
    ("app_env", "value", "expected"),
    [
        ("local", "", True),
        ("staging", "", False),
        ("staging", "true", True),
        ("local", "false", False),
    ],
)
def test_draft_blueprints_flag_follows_the_environment(
    monkeypatch: pytest.MonkeyPatch, app_env: str, value: str, expected: bool
) -> None:
    # A blank value is the copied-template case: it must fall back to the environment default.
    monkeypatch.setenv("APP_ENV", app_env)
    monkeypatch.setenv("ALLOW_DRAFT_BLUEPRINTS", value)
    monkeypatch.setenv("LOG_HASH_SALT", "test-salt")
    assert Settings(_env_file=None).allow_draft_blueprints is expected
