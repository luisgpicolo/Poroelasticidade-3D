"""Integration tests for async Celery task execution.

NOTE: Requires a running Redis broker and Celery worker.
These tests are skipped if the celery app cannot be imported.
"""

from __future__ import annotations

import pytest

pytestmark = pytest.mark.integration


@pytest.mark.skip(reason="Celery worker infrastructure not yet wired for testing")
class TestCeleryTasks:
    """Test async task execution via Celery."""

    def test_simulation_task_can_be_sent(self):
        """Verify we can enqueue a simulation task without errors."""
        from backend.src.simulation.adapters.celery_tasks import run_simulation_task

        # Use .delay() to send the task — won't actually run without a worker
        result = run_simulation_task.delay("test-sim-id")
        assert result.id is not None

    def test_task_returns_result_on_success(self):
        """A completed task should return a result dict."""
        ...

    def test_task_handles_failure_gracefully(self):
        """A failed task should not crash the worker."""
        ...

    def test_task_reports_progress(self):
        """Task should update progress via Redis during execution."""
        ...
