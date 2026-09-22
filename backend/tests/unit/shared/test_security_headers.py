"""Security headers: strict everywhere, workable on the documentation pages."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi")

from src.shared.security_headers import (  # noqa: E402
    DOCS_CDN_ORIGINS,
    DOCS_PATHS,
    SECURITY_CSP,
    csp_for_path,
)


class TestContentSecurityPolicy:
    def test_api_paths_keep_the_strict_policy(self) -> None:
        policy = csp_for_path("/api/v1/simulations/")
        assert policy == SECURITY_CSP
        assert "script-src 'self';" in policy
        assert DOCS_CDN_ORIGINS not in policy

    @pytest.mark.parametrize("path", sorted(DOCS_PATHS))
    def test_documentation_pages_may_load_their_bundle(self, path: str) -> None:
        """Regression: /api/docs and /api/redoc rendered blank under the strict CSP."""
        policy = csp_for_path(path)
        script_src = _directive(policy, "script-src")
        assert DOCS_CDN_ORIGINS in script_src
        assert "'unsafe-inline'" in script_src
        assert "blob:" in _directive(policy, "worker-src")

    def test_documentation_policy_still_blocks_framing_and_foreign_forms(self) -> None:
        policy = csp_for_path("/api/docs")
        assert "frame-ancestors 'none'" in policy
        assert "form-action 'self'" in policy
        assert _directive(policy, "connect-src") == "'self'"


def _directive(policy: str, name: str) -> str:
    for part in policy.split(";"):
        part = part.strip()
        if part.startswith(f"{name} "):
            return part[len(name) + 1:]
    raise AssertionError(f"directive {name!r} missing from policy: {policy}")


class TestDocumentationRoutes:
    def test_openapi_schema_is_served(self) -> None:
        from fastapi.testclient import TestClient

        from src.api.main import create_app

        with TestClient(create_app()) as client:
            response = client.get("/api/openapi.json")
            assert response.status_code == 200
            assert response.json()["info"]["title"]

    def test_docs_html_references_only_the_allowed_cdn(self) -> None:
        """The custom handlers must not be shadowed by FastAPI's built-ins."""
        from fastapi.testclient import TestClient

        from src.api.main import create_app

        with TestClient(create_app()) as client:
            for path in ("/api/docs", "/api/redoc"):
                response = client.get(path)
                assert response.status_code == 200, path
                body = response.text
                assert DOCS_CDN_ORIGINS in body, path
                assert "unpkg.com" not in body, path
                assert "fonts.googleapis.com" not in body, path
                assert DOCS_CDN_ORIGINS in response.headers["content-security-policy"]
