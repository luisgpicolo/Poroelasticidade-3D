# -*- coding: utf-8 -*-
"""Baixa do MLflow (http://localhost:5000) o historico de metricas por
epoca/step dos treinos usados nas figuras de ML dos TCCs e grava JSON em
tcc-assets/renders/_data/mlflow_histories.json.

Runs:
  * FNO final  0934a06ae1dd4f8a809cba3effd504fb  (train_loss, val_loss, lr)
  * PINN final dd0d212d798140cfb930f984ab0ba376  (loss_data_train,
    loss_pde_train, val_mse)
"""
from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import requests

BASE = "http://localhost:5000/api/2.0/mlflow"
OUT = Path(__file__).resolve().parent.parent / "tcc-assets" / "renders" / "_data"
OUT.mkdir(parents=True, exist_ok=True)

RUNS = {
    "fno_final": {
        "run_id": "0934a06ae1dd4f8a809cba3effd504fb",
        "metrics": ["train_loss", "val_loss", "lr"],
    },
    "pinn_final": {
        "run_id": "dd0d212d798140cfb930f984ab0ba376",
        "metrics": ["loss_data_train", "loss_pde_train", "val_mse"],
    },
}


def history(run_id: str, key: str) -> list[dict]:
    items, token = [], None
    while True:
        params = {"run_id": run_id, "metric_key": key,
                  "max_results": 25000}
        if token:
            params["page_token"] = token
        r = requests.get(f"{BASE}/metrics/get-history", params=params,
                         timeout=30)
        r.raise_for_status()
        d = r.json()
        items += d.get("metrics", [])
        token = d.get("next_page_token")
        if not token:
            break
    return [{"step": int(m.get("step", 0)), "value": float(m["value"]),
             "timestamp": int(m.get("timestamp", 0))} for m in items]


def run_info(run_id: str) -> dict:
    r = requests.get(f"{BASE}/runs/get", params={"run_id": run_id},
                     timeout=30)
    r.raise_for_status()
    d = r.json()["run"]
    return {"run_name": d["info"].get("run_name"),
            "status": d["info"]["status"],
            "params": {p["key"]: p["value"]
                       for p in d["data"].get("params", [])}}


def main() -> None:
    result = {"fetched_at": datetime.now(UTC).isoformat(),
              "tracking_uri": "http://localhost:5000", "runs": {}}
    for label, spec in RUNS.items():
        rid = spec["run_id"]
        info = run_info(rid)
        hist = {k: history(rid, k) for k in spec["metrics"]}
        result["runs"][label] = {"run_id": rid, **info, "history": hist}
        for k, v in hist.items():
            print(f"{label}.{k}: {len(v)} points "
                  f"(steps {v[0]['step']}..{v[-1]['step']})" if v else
                  f"{label}.{k}: EMPTY")
    out = OUT / "mlflow_histories.json"
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=1, ensure_ascii=False)
    print("OK ->", out)


if __name__ == "__main__":
    main()
