"""Rate-limiter path policy: probes are exempt, polling has its own budget."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi")

from src.shared.rate_limiter import (  # noqa: E402
    RATE_LIMIT_DEFAULT_PER_MINUTE,
    RATE_LIMIT_POLLING_PER_MINUTE,
    _match_endpoint_limit,
    _match_polling_limit,
    is_exempt,
)


class TestExemptPaths:
    @pytest.mark.parametrize(
        "path",
        [
            "/api/v1/health",
            "/api/v1/health/",
            "/api/v1/ready",
            "/metrics",
            "/api/docs",
            "/api/redoc",
            "/api/openapi.json",
        ],
    )
    def test_probes_and_docs_are_exempt(self, path: str) -> None:
        """Regression: the exemption listed /health, a path the app never served."""
        assert is_exempt(path)

    @pytest.mark.parametrize(
        "path",
        ["/api/v1/simulations/", "/api/v1/solver/run", "/api/v1/analytics/surrogates"],
    )
    def test_regular_endpoints_are_not_exempt(self, path: str) -> None:
        assert not is_exempt(path)

    @pytest.mark.parametrize(
        "path", ["/api/v1/health", "/api/v1/ready", "/api/docs", "/api/redoc"]
    )
    def test_exempt_paths_are_paths_the_app_actually_serves(self, path: str) -> None:
        from fastapi.testclient import TestClient

        from src.api.main import create_app

        assert is_exempt(path)
        with TestClient(create_app()) as client:
            assert client.get(path).status_code != 404, f"{path} is exempt but not served"


class TestPollingBudget:
    @pytest.mark.parametrize(
        "path",
        ["/api/v1/solver/status/fem-1", "/api/v1/solver/results/fem-1"],
    )
    def test_polling_endpoints_get_their_own_generous_limit(self, path: str) -> None:
        limit = _match_polling_limit("GET", path)
        assert limit == RATE_LIMIT_POLLING_PER_MINUTE
        assert limit > RATE_LIMIT_DEFAULT_PER_MINUTE

    def test_polling_limit_does_not_apply_to_writes(self) -> None:
        assert _match_polling_limit("POST", "/api/v1/solver/run") is None

    def test_heavy_endpoints_keep_their_stricter_limit(self) -> None:
        assert _match_endpoint_limit("POST", "/api/v1/simulations/") is not None
