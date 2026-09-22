"""Guards for the repository tooling: compose profiles, Makefile and .env.example.

These files broke silently in the past — `make dev-core` refused to start with
"backend depends on undefined service otel-collector", `make seed` pointed at a
module that does not exist, `make lint` ran a different mypy target than CI and
.env.example advertised variables nothing reads.

The checks are skipped when the repository root is not available (the backend
image mounts only backend/).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

yaml = pytest.importorskip("yaml")

REPO_ROOT = Path(__file__).resolve().parents[3]

pytestmark = pytest.mark.skipif(
    not (REPO_ROOT / "docker-compose.yml").is_file(),
    reason="repository root is not mounted (backend-only context)",
)

CORE_SERVICES = {"postgres", "redis", "minio", "backend", "worker", "frontend"}


def _compose() -> dict:
    with (REPO_ROOT / "docker-compose.yml").open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def _depends_on(service: dict) -> list[str]:
    depends = service.get("depends_on") or []
    if isinstance(depends, dict):
        return list(depends)
    return list(depends)


class TestComposeProfiles:
    def test_default_up_starts_only_the_core_services(self) -> None:
        services = _compose()["services"]
        without_profile = {
            name for name, spec in services.items() if not spec.get("profiles")
        }
        assert without_profile == CORE_SERVICES

    def test_no_profileless_service_depends_on_a_profiled_one(self) -> None:
        """Compose rejects the whole project when this invariant is broken."""
        services = _compose()["services"]
        offenders = [
            f"{name} -> {dependency}"
            for name, spec in services.items()
            if not spec.get("profiles")
            for dependency in _depends_on(spec)
            if services.get(dependency, {}).get("profiles")
        ]
        assert offenders == []

    def test_every_dependency_names_a_declared_service(self) -> None:
        services = _compose()["services"]
        missing = [
            f"{name} -> {dependency}"
            for name, spec in services.items()
            for dependency in _depends_on(spec)
            if dependency not in services
        ]
        assert missing == []

    def test_ngrok_is_not_part_of_the_full_profile(self) -> None:
        """Without NGROK_AUTHTOKEN the sidecar exits(1) with ERR_NGROK_4018."""
        profiles = _compose()["services"]["ngrok"]["profiles"]
        assert profiles == ["tunnel"]

    def test_dagster_daemon_gets_a_workspace_target(self) -> None:
        """`dagster-daemon run` alone exits(2): the image has no pyproject.toml."""
        command = _compose()["services"]["dagster-daemon"]["command"]
        assert "-m src.analytics.pipeline.definitions" in command

    def test_celery_broker_is_pinned_for_backend_and_worker(self) -> None:
        """`env_file: .env` injects the developer's CELERY_BROKER_URL.

        Celery reads that variable and it wins over the broker the code passes,
        so a stale `redis://localhost:6379/1` in someone's .env made every
        `POST /api/v1/solver/run` answer 503 "FEM worker unavailable". Both the
        API and the worker must pin it, to the same URL as REDIS_URL.
        """
        services = _compose()["services"]
        for name in ("backend", "worker"):
            environment = services[name]["environment"]
            assert environment["CELERY_BROKER_URL"] == environment["REDIS_URL"], name
            assert environment["CELERY_RESULT_BACKEND"] == environment["REDIS_URL"], name

    def test_otel_collector_image_is_pinned(self) -> None:
        """The collector config uses the component names of a specific version."""
        image = _compose()["services"]["otel-collector"]["image"]
        assert not image.endswith(":latest")


class TestMakefile:
    @staticmethod
    def _makefile() -> str:
        return (REPO_ROOT / "Makefile").read_text(encoding="utf-8")

    def test_seed_target_points_at_an_existing_script(self) -> None:
        recipe = self._makefile()
        match = re.search(r"^seed:.*\n\t(.+)$", recipe, re.MULTILINE)
        assert match is not None
        script = re.search(r"python (\S+\.py)", match.group(1))
        assert script is not None, match.group(1)
        assert (REPO_ROOT / "backend" / script.group(1)).is_file()

    def test_lint_runs_the_same_mypy_target_as_ci(self) -> None:
        workflow = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(
            encoding="utf-8"
        )
        assert "mypy src" in workflow
        assert "mypy src" in self._makefile()
        assert not re.search(r"mypy \.\s*$", self._makefile(), re.MULTILINE)

    def test_test_target_is_not_interactive(self) -> None:
        """`npm test` is bare `vitest`, which never exits (watch mode)."""
        recipe = self._makefile()
        assert "npx vitest run" in recipe
        assert not re.search(r"^\tcd frontend && npm test$", recipe, re.MULTILINE)

    def test_dev_targets_rebuild_images(self) -> None:
        """Images do not follow the working tree; `up -d` alone runs stale code."""
        recipe = self._makefile()
        match = re.search(r"^dev:.*\n\t(.+)$", recipe, re.MULTILINE)
        assert match is not None
        assert "--build" in match.group(1)
        assert re.search(r"^rebuild:", recipe, re.MULTILINE)


class TestEnvExample:
    @staticmethod
    def _variables() -> dict[str, str]:
        text = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        return {
            line.split("=", 1)[0].strip(): line.split("=", 1)[1].strip()
            for line in text.splitlines()
            if "=" in line and not line.lstrip().startswith("#")
        }

    def test_declares_only_variables_the_backend_reads(self) -> None:
        variables = self._variables()
        # Nothing in backend/src reads SECRET_KEY (AUTH_SECRET_KEY is the name
        # AuthSettings binds).
        assert "SECRET_KEY" not in variables

    def test_does_not_advertise_a_broker_that_disagrees_with_redis_url(self) -> None:
        """Celery honours CELERY_BROKER_URL over the broker passed in code.

        A sample file offering a different URL is how a developer ends up with
        the API publishing to one broker and the worker consuming from another.
        """
        variables = self._variables()
        broker = variables.get("CELERY_BROKER_URL")
        assert broker in (None, variables["REDIS_URL"]), broker

    def test_declares_the_names_the_settings_classes_bind(self) -> None:
        variables = self._variables()
        # AuthSettings(env_prefix="AUTH_"), OTelSettings(env_prefix="OTEL_")
        assert "AUTH_SECRET_KEY" in variables
        assert "OTEL_EXPORTER_ENDPOINT" in variables

    def test_pins_keycloak_off_by_default(self) -> None:
        """KeycloakSettings.enabled defaults to True — every request would 401."""
        assert self._variables().get("KEYCLOAK_ENABLED") == "false"


class TestBackendDockerfile:
    def test_has_a_test_stage_before_the_runtime_stage(self) -> None:
        """`docker build ./backend` must keep producing the slim runtime image."""
        stages = re.findall(
            r"^FROM .+ AS (\w+)$",
            (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8"),
            re.MULTILINE,
        )
        assert "test" in stages
        assert stages[-1] == "runtime"
        assert stages.index("test") < stages.index("runtime")
