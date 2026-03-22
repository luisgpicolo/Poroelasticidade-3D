"""
Lightweight MLOps Experiment Tracker

Logs experiments, parameters, metrics, and artifacts in a structured JSON format.
Compatible with MLflow concepts but runs without a server.

Each experiment is logged to results/experiments/{experiment_id}.json
An index is maintained at results/experiments/index.json
"""

import json
import os
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

# ── Paths ────────────────────────────────────────────────────────────────────

RESULTS_DIR = Path(__file__).parent / "results"
EXPERIMENTS_DIR = RESULTS_DIR / "experiments"
INDEX_FILE = EXPERIMENTS_DIR / "index.json"

VALID_TAGS = {"simulation", "surrogate_training", "sensitivity", "optimization"}


# ── Helpers ──────────────────────────────────────────────────────────────────


def _ensure_dirs() -> None:
    """Create experiment directories if they don't exist."""
    EXPERIMENTS_DIR.mkdir(parents=True, exist_ok=True)


def _load_index() -> List[Dict[str, Any]]:
    """Load the experiment index (or create an empty one)."""
    _ensure_dirs()
    if INDEX_FILE.exists():
        try:
            return json.loads(INDEX_FILE.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return []
    return []


def _save_index(index: List[Dict[str, Any]]) -> None:
    """Persist the experiment index."""
    _ensure_dirs()
    INDEX_FILE.write_text(
        json.dumps(index, indent=2, ensure_ascii=False, default=str),
        encoding="utf-8",
    )


def _generate_id() -> str:
    """Create a unique experiment ID with timestamp prefix."""
    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    short_uuid = uuid.uuid4().hex[:8]
    return f"exp-{ts}-{short_uuid}"


# ── Public API ───────────────────────────────────────────────────────────────


def log_experiment(
    name: str,
    params: Optional[Dict[str, Any]] = None,
    metrics: Optional[Dict[str, Any]] = None,
    artifacts: Optional[List[str]] = None,
    tags: Optional[List[str]] = None,
    duration_s: Optional[float] = None,
    status: str = "completed",
) -> Dict[str, Any]:
    """
    Log a single experiment run.

    Parameters
    ----------
    name : str
        Human-readable experiment name.
    params : dict, optional
        Hyperparameters / configuration used.
    metrics : dict, optional
        Result metrics (R², MAE, speedup, etc.).
    artifacts : list[str], optional
        Paths to artifact files produced by the run.
    tags : list[str], optional
        Category tags (simulation, surrogate_training, sensitivity, optimization).
    duration_s : float, optional
        Wall-clock duration in seconds.
    status : str
        One of 'completed', 'failed', 'running'.

    Returns
    -------
    dict  –  The full experiment record that was persisted.
    """
    _ensure_dirs()

    experiment_id = _generate_id()
    now_iso = datetime.now(timezone.utc).isoformat()

    record: Dict[str, Any] = {
        "id": experiment_id,
        "name": name,
        "tags": [t for t in (tags or []) if t in VALID_TAGS] or ["simulation"],
        "params": params or {},
        "metrics": metrics or {},
        "artifacts": artifacts or [],
        "duration_s": duration_s,
        "status": status,
        "created_at": now_iso,
        "updated_at": now_iso,
    }

    # Persist individual experiment file
    exp_file = EXPERIMENTS_DIR / f"{experiment_id}.json"
    exp_file.write_text(
        json.dumps(record, indent=2, ensure_ascii=False, default=str),
        encoding="utf-8",
    )

    # Update index
    index = _load_index()
    index_entry = {
        "id": experiment_id,
        "name": name,
        "tags": record["tags"],
        "status": status,
        "key_metric": _pick_key_metric(record["metrics"]),
        "duration_s": duration_s,
        "created_at": now_iso,
    }
    index.append(index_entry)
    _save_index(index)

    return record


def list_experiments() -> List[Dict[str, Any]]:
    """Return all experiments from the index, newest first."""
    index = _load_index()
    return sorted(index, key=lambda e: e.get("created_at", ""), reverse=True)


def get_experiment(experiment_id: str) -> Optional[Dict[str, Any]]:
    """Load the full record for a single experiment."""
    exp_file = EXPERIMENTS_DIR / f"{experiment_id}.json"
    if not exp_file.exists():
        return None
    try:
        return json.loads(exp_file.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def compare_experiments(ids: List[str]) -> Dict[str, Any]:
    """
    Compare metrics across multiple experiments.

    Returns a dict with:
      - experiments: list of {id, name, tags, metrics}
      - metric_names: union of all metric keys
      - comparison_table: list of {metric, values: {id: value, ...}}
    """
    experiments = []
    all_metric_keys: set = set()

    for eid in ids:
        exp = get_experiment(eid)
        if exp is None:
            continue
        experiments.append(
            {
                "id": exp["id"],
                "name": exp["name"],
                "tags": exp["tags"],
                "metrics": exp.get("metrics", {}),
                "params": exp.get("params", {}),
            }
        )
        all_metric_keys.update(exp.get("metrics", {}).keys())

    metric_names = sorted(all_metric_keys)

    comparison_table = []
    for m in metric_names:
        row: Dict[str, Any] = {"metric": m, "values": {}}
        for exp in experiments:
            row["values"][exp["id"]] = exp["metrics"].get(m)
        comparison_table.append(row)

    return {
        "experiments": experiments,
        "metric_names": metric_names,
        "comparison_table": comparison_table,
    }


def get_summary() -> Dict[str, Any]:
    """
    Return summary statistics across all experiments.

    - total_experiments
    - total_compute_time_s
    - best_r2  (highest R² across surrogates)
    - best_optimization  (best objective value)
    - by_type: count per tag
    """
    index = _load_index()

    total = len(index)
    total_time = sum(e.get("duration_s") or 0 for e in index)

    by_type: Dict[str, int] = {}
    best_r2: Optional[float] = None
    best_opt: Optional[float] = None

    for entry in index:
        for tag in entry.get("tags", []):
            by_type[tag] = by_type.get(tag, 0) + 1

        km = entry.get("key_metric") or {}
        if isinstance(km, dict):
            r2_val = km.get("r2")
            if r2_val is not None:
                if best_r2 is None or r2_val > best_r2:
                    best_r2 = r2_val
            obj_val = km.get("objective")
            if obj_val is not None:
                if best_opt is None or obj_val < best_opt:
                    best_opt = obj_val

    return {
        "total_experiments": total,
        "total_compute_time_s": round(total_time, 2),
        "best_r2": best_r2,
        "best_optimization": best_opt,
        "by_type": by_type,
    }


# ── Internal helpers ─────────────────────────────────────────────────────────


def _pick_key_metric(metrics: Dict[str, Any]) -> Dict[str, Any]:
    """Extract the most representative metric for the index table."""
    key: Dict[str, Any] = {}
    for k in ("r2", "R2", "r_squared", "r2_score"):
        if k in metrics:
            key["r2"] = metrics[k]
            break
    for k in ("mae", "MAE", "mean_absolute_error"):
        if k in metrics:
            key["mae"] = metrics[k]
            break
    for k in ("speedup", "Speedup"):
        if k in metrics:
            key["speedup"] = metrics[k]
            break
    for k in ("objective", "best_objective", "obj"):
        if k in metrics:
            key["objective"] = metrics[k]
            break
    # Fallback: return the first numeric metric
    if not key:
        for k, v in metrics.items():
            if isinstance(v, (int, float)):
                key[k] = v
                break
    return key


# ── CLI entry point ──────────────────────────────────────────────────────────

if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python experiment_tracker.py [list|summary|get <id>|compare <id1> <id2> ...]")
        sys.exit(0)

    cmd = sys.argv[1]

    if cmd == "list":
        exps = list_experiments()
        print(json.dumps(exps, indent=2, default=str))

    elif cmd == "summary":
        s = get_summary()
        print(json.dumps(s, indent=2, default=str))

    elif cmd == "get" and len(sys.argv) >= 3:
        exp = get_experiment(sys.argv[2])
        if exp:
            print(json.dumps(exp, indent=2, default=str))
        else:
            print(f"Experiment {sys.argv[2]} not found.")

    elif cmd == "compare" and len(sys.argv) >= 4:
        result = compare_experiments(sys.argv[2:])
        print(json.dumps(result, indent=2, default=str))

    else:
        print("Unknown command.")
        sys.exit(1)
