#!/usr/bin/env python3
"""Dump an index of every MLflow experiment/run as TCC tracking evidence.

Queries the real MLflow tracking server (docker compose service ``mlflow``)
and writes a plain-text index -- experiments, run_ids, key metrics and params
-- to ``resultados/ml/mlops/evidencia-mlflow.txt``.

Usage (inside a container on the compose network, repo mounted at /repo):

    docker run --rm -v /mnt/d/Projetos/Poroelasticidade-3D:/repo -w /repo \
        --network poroelasticidade-3d_poroelastic-net \
        -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
        poro3d-train python scripts/mlflow_evidence.py
"""

from __future__ import annotations

import datetime
import os
from pathlib import Path

from mlflow.tracking import MlflowClient

URI = os.environ.get("MLFLOW_TRACKING_URI", "http://mlflow:5000")
OUT = Path(__file__).resolve().parents[1] / "resultados" / "ml" / "mlops" / "evidencia-mlflow.txt"

# Metric-name fragments listed first when a run has too many metrics to print.
PRIORITY = (
    "r2", "rel_l2", "mae", "rmse", "val", "best",
    "speedup", "t_infer", "per_sample", "fidelity",
)


def main() -> int:
    client = MlflowClient(URI)
    lines: list[str] = []
    lines.append("EVIDENCIA DE RASTREAMENTO MLFLOW -- Fase 2 (dataset FEM real)")
    lines.append(f"Tracking URI : {URI} (docker compose, poroelasticidade-3d-mlflow-1)")
    lines.append(f"Gerado em    : {datetime.datetime.now(datetime.UTC).isoformat()}")
    lines.append("Gerado por   : scripts/mlflow_evidence.py (consulta real via MlflowClient)")
    lines.append("=" * 100)

    exps = sorted(client.search_experiments(), key=lambda e: e.name)
    total_runs = 0
    for e in exps:
        runs = client.search_runs(
            [e.experiment_id], max_results=2000, order_by=["attributes.start_time ASC"]
        )
        total_runs += len(runs)
        lines.append("")
        lines.append(f"EXPERIMENTO: {e.name}  (id={e.experiment_id}, {len(runs)} runs)")
        lines.append("-" * 100)
        for r in runs:
            info = r.info
            start = datetime.datetime.fromtimestamp(
                (info.start_time or 0) / 1000, tz=datetime.UTC
            ).isoformat()
            lines.append(
                f"  run_id={info.run_id}  name={info.run_name!r}"
                f"  status={info.status}  start={start}"
            )
            metrics = r.data.metrics
            if metrics:
                keys = sorted(metrics)
                suffix = ""
                if len(keys) > 12:
                    pri = [k for k in keys if any(p in k.lower() for p in PRIORITY)]
                    keys = (pri or keys)[:12]
                    suffix = f"  (+{len(metrics) - len(keys)} metricas omitidas)"
                kv = ", ".join(f"{k}={metrics[k]:.6g}" for k in keys)
                lines.append(f"    metricas: {kv}{suffix}")
            params = r.data.params
            if params:
                pk = sorted(params)[:8]
                extra = f"  (+{len(params) - len(pk)} params omitidos)" if len(params) > 8 else ""
                lines.append(
                    "    params  : " + ", ".join(f"{k}={params[k]}" for k in pk) + extra
                )

    lines.append("")
    lines.append("=" * 100)
    lines.append(
        f"TOTAL: {len(exps)} experimentos, {total_runs} runs registradas no servidor MLflow."
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"escrito: {OUT} ({len(lines)} linhas, {len(exps)} experimentos, {total_runs} runs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
