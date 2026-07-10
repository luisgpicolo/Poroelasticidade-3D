#!/usr/bin/env python3
"""SHAP + LIME explainability for the FEM-trained surrogate models (task D3).

Explains the FINAL scalar surrogates trained on the FEniCSx dataset
(``data/training/fem/training_data.h5``, 500 samples, split 70/15/15 from
``metadata.json``, seed 42):

    rf   Floresta Aleatoria   data/models/fem/rf_scalars.joblib
    gp   Processo Gaussiano   data/models/fem/gp_scalars.joblib
    mlp  Rede Neural MLP      data/models/fem/mlp_scalars.joblib

plus the *scalar wrapper over field surrogates* (the exact wrapper designed
for the FNO): the field bundles predict the full (50, 33) space-time field,
and the wrapper reduces it to scalars that match the dataset target
definitions exactly --

    settlement_field    = max |uz|  over the (t, z) grid  [m]
    max_pressure_field  = max p     over the (t, z) grid  [Pa]

The wrapper runs on gp_fields / rf_fields today and automatically picks up
``data/models/fem/fno_fem.pt`` (final FNO2d checkpoint of
data/training/train_fno.py) when that training finishes -- no code change
needed, just re-run this script.

Conventions (documented design decisions)
-----------------------------------------
* SHAP/LIME inputs are the TRANSFORMED features actually used by the
  models: [log10(k), log10(E), alpha, phi, nu] (order of the bundles'
  ``feature_names``).  LHS sampling was uniform in this space, so the
  background distribution is representative.
* SHAP/LIME outputs are in log10(target) space -- the native training space
  of every scalar surrogate (``target_transform: log10``).  A SHAP value of
  +0.5 therefore means "+0.5 orders of magnitude on the target".  Targets
  span up to ~4 decades (t90: 0.19 s ... 1167 s), so log space is the only
  scale on which mean |SHAP| is not dominated by a handful of samples.
  For the field wrapper (FNO-style) the output is log10 of the reduced
  scalar, computed from the reconstructed physical field.
* KernelSHAP: background = 100 training samples (seed 42), explaining all
  75 test samples; with 5 features the 2^5 coalitions are enumerated
  exactly (nsamples='auto').  Additivity is checked and reported.
* LIME: lime_tabular in regression mode on 5 representative test instances
  (min/max permeability, min/max Young modulus, median settlement),
  num_samples=5000, seed 42; the local ridge R2 (``explanation.score``)
  is reported per instance.  ``discretize_continuous=False`` (measured
  design decision): with the default quartile discretisation the local
  ridge reaches R2 ~ 0.08-0.59 on these smooth log-space responses, while
  the continuous local-linear fit reaches R2 > 0.98 -- the weights are
  then true local gradients (decades of target per unit feature).

Everything is logged to MLflow (experiment ``xai_fem``, run ``xai``); on
tracking failure the script falls back to ``file:`` local tracking and
records the problem in the summary JSON.

Usage (inside the poro3d-train container):
    python resultados/ml/xai/run_xai_fem.py
"""

from __future__ import annotations

import argparse
import json
import time
import warnings
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

SEED = 42
REPO_ROOT = Path(__file__).resolve().parents[3]

FEATURE_ORDER = ["permeability", "young_modulus", "biot_coefficient",
                 "porosity", "poisson_ratio"]
LOG10_FEATURES = ("permeability", "young_modulus")
SCALAR_TARGETS = ("settlement", "max_pressure", "t90")
SCALAR_DATASETS = {"settlement": "targets_settlement",
                   "max_pressure": "targets_max_pressure",
                   "t90": "targets_t90"}

# pt-BR labels (TCC figures)
FEATURE_LABELS_PT = [r"$\log_{10}\,k$ [m$^2$]",
                     r"$\log_{10}\,E$ [Pa]",
                     r"$\alpha$ [-]",
                     r"$\phi$ [-]",
                     r"$\nu$ [-]"]
FEATURE_NAMES_ASCII = ["log10(k)", "log10(E)", "alpha", "phi", "nu"]
TARGET_LABELS_PT = {"settlement": r"Recalque máximo $|u_z|$",
                    "max_pressure": "Pressão de poro máxima",
                    "t90": r"Tempo de consolidação $t_{90}$",
                    "settlement_field": r"Recalque máximo $|u_z|$ "
                                        "(wrapper de campo)",
                    "max_pressure_field": "Pressão de poro máxima "
                                          "(wrapper de campo)"}
MODEL_LABELS_PT = {"rf": "Floresta Aleatória",
                   "gp": "Processo Gaussiano",
                   "mlp": "Rede Neural MLP",
                   "gp_fields": "Processo Gaussiano (campos)",
                   "rf_fields": "Floresta Aleatória (campos)",
                   "fno": "FNO (campos)"}
FIELD_REDUCTIONS = {
    "settlement_field": "max |uz| sobre a grade (t, z) [m]",
    "max_pressure_field": "max p sobre a grade (t, z) [Pa]",
}


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------
def load_data(data_dir: Path) -> dict:
    """Parameters (serving order), log-transformed features, targets, split."""
    import h5py

    with h5py.File(data_dir / "training_data.h5", "r") as f:
        param_names = [str(n) for n in np.asarray(f.attrs["param_names"])]
        params = f["parameters"][:]
        y = np.column_stack([f[SCALAR_DATASETS[t]][:].astype(np.float64)
                             for t in SCALAR_TARGETS])
    with open(data_dir / "metadata.json") as fh:
        meta = json.load(fh)
    splits = {k: np.asarray(v, dtype=int) for k, v in meta["splits"].items()}

    col = [param_names.index(n) for n in FEATURE_ORDER]
    x_raw = params[:, col]
    x_log = x_raw.copy()
    for name in LOG10_FEATURES:
        j = FEATURE_ORDER.index(name)
        x_log[:, j] = np.log10(x_log[:, j])

    if not (np.all(np.isfinite(x_log)) and np.all(np.isfinite(y))):
        raise ValueError("Non-finite features/targets in the FEM dataset")
    return {"x_raw": x_raw, "x_log": x_log, "y": y, "y_log": np.log10(y),
            "splits": splits}


# ---------------------------------------------------------------------------
# Model wrappers: f(X_log) -> log10 predictions, shape (n, n_outputs)
# ---------------------------------------------------------------------------
class ScalarBundleWrapper:
    """Scalar surrogate bundle (rf/gp/mlp_scalars.joblib) as f: R^5 -> R^3."""

    def __init__(self, bundle_path: Path) -> None:
        self.bundle = joblib.load(bundle_path)
        self.model_type = self.bundle["model_type"]
        self.scaler_x = self.bundle["scaler_X"]
        self.output_names = list(self.bundle["target_names"])
        if list(self.bundle["feature_names"]) != FEATURE_ORDER:
            raise ValueError(f"Unexpected feature order in {bundle_path}")

    def predict_log10(self, x_log: np.ndarray) -> np.ndarray:
        xs = self.scaler_x.transform(np.atleast_2d(x_log))
        m = self.bundle["models"]
        if self.model_type == "gp":
            return np.column_stack([m[t].predict(xs)
                                    for t in self.output_names])
        if self.model_type == "mlp":
            return self.bundle["scaler_Y"].inverse_transform(
                m["mlp"].predict(xs))
        return m["rf"].predict(xs)


class FieldBundleWrapper:
    """Field surrogate bundle reduced to scalars (the FNO-style wrapper).

    Predicts the PCA coefficients, reconstructs the (50, 33) fields in
    physical units and reduces them exactly like the dataset targets:
    settlement_field = max |uz|, max_pressure_field = max p.
    Output is log10 of the reduced scalar.
    """

    output_names = list(FIELD_REDUCTIONS)

    def __init__(self, bundle_path: Path) -> None:
        self.bundle = joblib.load(bundle_path)
        self.scaler_x = self.bundle["scaler_X"]
        self.shape = tuple(self.bundle["field_shape"])

    def _field(self, xs: np.ndarray, var: str) -> np.ndarray:
        coef = (self.bundle["models"][var].predict(xs)
                * self.bundle["coef_scale"][var])
        return self.bundle["pca"][var].inverse_transform(coef)

    def predict_log10(self, x_log: np.ndarray) -> np.ndarray:
        xs = self.scaler_x.transform(np.atleast_2d(x_log))
        uz = self._field(xs, "displacement")
        p = self._field(xs, "pressure")
        settle = np.abs(uz).max(axis=1)
        pmax = p.max(axis=1)
        eps = 1e-30
        return np.column_stack([np.log10(np.maximum(settle, eps)),
                                np.log10(np.maximum(pmax, eps))])


class FNOWrapper:
    """Final FNO2d checkpoint reduced to scalars (same reductions).

    Loads data/models/fem/fno_fem.pt (train_fno.py), rebuilds the (t, z)
    input grid from the parameters using the stored scalers and reduces the
    de-normalized predicted fields to max |uz| / max p.
    """

    output_names = list(FIELD_REDUCTIONS)

    def __init__(self, ckpt_path: Path) -> None:
        import sys

        import torch

        sys.path.insert(0, str(REPO_ROOT / "backend" / "solver"))
        from fno_model import FNO2d, FNO2dMCDropout

        ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        cls = FNO2dMCDropout if ckpt.get("mc_dropout") else FNO2d
        self.model = cls(**ckpt["config"])
        self.model.load_state_dict(ckpt["model_state_dict"])
        self.model.eval()
        self.scalers = ckpt["scalers"]
        self.torch = torch

        import h5py

        with h5py.File(REPO_ROOT / "data/training/fem/training_data.h5",
                       "r") as f:
            self.t_norm = f["t_normalized"][:].astype(np.float32)
            self.z = f["z_coords"][:].astype(np.float32)

    def _normalise(self, x_log: np.ndarray) -> np.ndarray:
        sc = self.scalers
        out = np.zeros_like(x_log, dtype=np.float64)
        for j, name in enumerate(sc["param_names"]):
            lo, hi = sc["param_bounds"][name]
            col = x_log[:, FEATURE_ORDER.index(name)]
            if name in sc["log_scale_params"]:
                lo, hi = np.log10(lo), np.log10(hi)
            out[:, j] = (col - lo) / (hi - lo)
        return out.astype(np.float32)

    def predict_log10(self, x_log: np.ndarray) -> np.ndarray:
        torch = self.torch
        x_log = np.atleast_2d(x_log)
        n_t = self.scalers["grid"]["n_t"]
        n_z = self.scalers["grid"]["n_z"]
        t_norm, z = self.t_norm, self.z
        pn = self._normalise(x_log)
        x = np.empty((len(x_log), n_t, n_z, 7), dtype=np.float32)
        x[..., :5] = pn[:, None, None, :]
        x[..., 5] = np.tile(t_norm[:, None], (1, n_z))[None]
        x[..., 6] = np.tile(z[None, :], (n_t, 1))[None]
        preds = []
        mean = np.asarray(self.scalers["field_mean"], dtype=np.float64)
        std = np.asarray(self.scalers["field_std"], dtype=np.float64)
        with torch.no_grad():
            for i in range(0, len(x), 64):
                out = self.model(torch.from_numpy(x[i:i + 64])).numpy()
                preds.append(out)
        fields = np.concatenate(preds, axis=0) * std + mean  # (n, t, z, 3)
        order = self.scalers["field_order"]
        uz = fields[..., order.index("displacement")]
        p = fields[..., order.index("pressure")]
        eps = 1e-30
        settle = np.abs(uz).reshape(len(x_log), -1).max(axis=1)
        pmax = p.reshape(len(x_log), -1).max(axis=1)
        return np.column_stack([np.log10(np.maximum(settle, eps)),
                                np.log10(np.maximum(pmax, eps))])


# ---------------------------------------------------------------------------
# Metrics helper
# ---------------------------------------------------------------------------
def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    from sklearn.metrics import mean_absolute_error, r2_score

    yt, yp = np.ravel(y_true), np.ravel(y_pred)
    return {"r2": float(r2_score(yt, yp)),
            "rel_l2": float(np.linalg.norm(yp - yt) / np.linalg.norm(yt)),
            "mae": float(mean_absolute_error(yt, yp)),
            "rmse": float(np.sqrt(np.mean((yp - yt) ** 2)))}


# ---------------------------------------------------------------------------
# SHAP
# ---------------------------------------------------------------------------
def run_shap(wrappers: dict, data: dict, out_dir: Path,
             n_background: int) -> tuple[dict, dict]:
    import shap

    tr, te = data["splits"]["train"], data["splits"]["test"]
    rng = np.random.RandomState(SEED)
    bg_idx = rng.choice(len(tr), size=min(n_background, len(tr)),
                        replace=False)
    background = data["x_log"][tr][bg_idx]
    x_test = data["x_log"][te]

    npz_payload = {"X_test_log": x_test, "background": background,
                   "test_indices": te, "background_train_rows": bg_idx,
                   "feature_names": np.array(FEATURE_NAMES_ASCII)}
    summary: dict = {}

    for mname, wrapper in wrappers.items():
        for j, oname in enumerate(wrapper.output_names):
            def f(x, _w=wrapper, _j=j):
                return _w.predict_log10(x)[:, _j]

            np.random.seed(SEED)
            t0 = time.perf_counter()
            explainer = shap.KernelExplainer(f, background)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                sv = explainer.shap_values(
                    x_test, nsamples="auto", l1_reg="num_features(5)",
                    silent=True)
            elapsed = time.perf_counter() - t0
            sv = np.asarray(sv)
            base = float(np.ravel(explainer.expected_value)[0])
            fx = f(x_test)
            additivity = float(np.abs(sv.sum(axis=1) + base - fx).max())

            key = f"{mname}__{oname}"
            npz_payload[key] = sv
            npz_payload[f"base__{key}"] = np.array([base])
            mean_abs = np.abs(sv).mean(axis=0)
            order = np.argsort(mean_abs)[::-1]
            summary[key] = {
                "model": mname, "output": oname,
                "output_space": "log10(target)",
                "mean_abs_shap": {FEATURE_NAMES_ASCII[i]: float(mean_abs[i])
                                  for i in range(len(FEATURE_ORDER))},
                "ranking": [FEATURE_NAMES_ASCII[i] for i in order],
                "base_value_log10": base,
                "additivity_max_abs_err": additivity,
                "n_explained": int(len(x_test)),
                "runtime_s": round(elapsed, 2),
            }
            print(f"[shap] {key}: ranking={summary[key]['ranking']} "
                  f"additivity_err={additivity:.2e} ({elapsed:.1f}s)",
                  flush=True)

            # Beeswarm (padrao TCC, pt-BR)
            plt.figure()
            try:
                shap.summary_plot(sv, x_test,
                                  feature_names=FEATURE_LABELS_PT,
                                  show=False,
                                  color_bar_label="Valor da variável")
            except TypeError:  # older shap without color_bar_label
                shap.summary_plot(sv, x_test,
                                  feature_names=FEATURE_LABELS_PT,
                                  show=False)
            ax = plt.gca()
            ax.set_xlabel(r"Valor SHAP — impacto em $\log_{10}$ do alvo")
            label = TARGET_LABELS_PT.get(
                oname, FIELD_REDUCTIONS.get(oname, oname))
            plt.title(f"{MODEL_LABELS_PT.get(mname, mname)} — {label}",
                      fontsize=11)
            plt.tight_layout()
            plt.savefig(out_dir / f"shap_summary_{mname}_{oname}.png",
                        dpi=200)
            plt.close("all")

    np.savez_compressed(out_dir / "shap_valores.npz", **npz_payload)
    return summary, npz_payload


def plot_global_importance(summary: dict, out_dir: Path,
                           models: list[str]) -> None:
    """Grouped mean |SHAP| bars per scalar target (models side by side)."""
    short_labels = [r"$\log_{10} k$", r"$\log_{10} E$", r"$\alpha$",
                    r"$\phi$", r"$\nu$"]
    fig, axes = plt.subplots(1, len(SCALAR_TARGETS),
                             figsize=(4.2 * len(SCALAR_TARGETS), 3.6),
                             sharey=False)
    width = 0.8 / len(models)
    xs = np.arange(len(FEATURE_ORDER))
    for ax, target in zip(axes, SCALAR_TARGETS):
        for mi, mname in enumerate(models):
            vals = [summary[f"{mname}__{target}"]["mean_abs_shap"][f]
                    for f in FEATURE_NAMES_ASCII]
            ax.bar(xs + mi * width, vals, width,
                   label=MODEL_LABELS_PT.get(mname, mname))
        ax.set_xticks(xs + width * (len(models) - 1) / 2)
        ax.set_xticklabels(short_labels, fontsize=10)
        ax.set_title(TARGET_LABELS_PT[target], fontsize=10)
        ax.set_ylabel(r"média $|$SHAP$|$ (décadas do alvo)", fontsize=9)
        ax.grid(axis="y", alpha=0.3)
    axes[-1].legend(fontsize=8)
    fig.suptitle("Importância global SHAP por alvo escalar "
                 "(espaço $\\log_{10}$)", fontsize=12)
    fig.tight_layout()
    fig.savefig(out_dir / "shap_importancia_global.png", dpi=200)
    plt.close(fig)


# ---------------------------------------------------------------------------
# LIME
# ---------------------------------------------------------------------------
def pick_instances(data: dict) -> dict:
    """5 representative test instances (test-relative indices), dedup."""
    te = data["splits"]["test"]
    x = data["x_log"][te]
    y = data["y"][te]
    rules = [
        ("k_min (baixa permeabilidade)", np.argsort(x[:, 0])),
        ("k_max (alta permeabilidade)", np.argsort(x[:, 0])[::-1]),
        ("E_min (solo mole)", np.argsort(x[:, 1])),
        ("E_max (solo rígido)", np.argsort(x[:, 1])[::-1]),
        ("recalque mediano (caso típico)",
         np.argsort(np.abs(y[:, 0] - np.median(y[:, 0])))),
    ]
    chosen: dict = {}
    used: set = set()
    for name, order in rules:
        for i in order:
            if int(i) not in used:
                chosen[name] = int(i)
                used.add(int(i))
                break
    return chosen


def run_lime(wrappers: dict, data: dict, out_dir: Path,
             lime_models: list[str]) -> dict:
    from lime.lime_tabular import LimeTabularExplainer

    tr, te = data["splits"]["train"], data["splits"]["test"]
    x_train, x_test = data["x_log"][tr], data["x_log"][te]
    instances = pick_instances(data)

    results: dict = {"config": {
        "mode": "regression", "num_samples": 5000, "num_features": 5,
        "seed": SEED, "feature_space": FEATURE_NAMES_ASCII,
        "output_space": "log10(target)",
        "discretize_continuous": False,
        "discretize_note": "decisão medida: com discretização por quartis "
                           "(padrão) o R2 local fica em 0,08-0,59; com o "
                           "ajuste linear contínuo fica > 0,98 e os pesos "
                           "são gradientes locais (décadas do alvo por "
                           "unidade da variável)",
        "local_r2": "explanation.score = R2 do modelo linear local (ridge) "
                    "no vizinho perturbado",
    }, "instances": {}, "explanations": {}}

    for label, i in instances.items():
        results["instances"][label] = {
            "test_row": i, "dataset_index": int(te[i]),
            "features_log": {FEATURE_NAMES_ASCII[j]: float(x_test[i, j])
                             for j in range(5)},
            "targets_true": {t: float(data["y"][te][i, j])
                             for j, t in enumerate(SCALAR_TARGETS)},
        }

    for mname in lime_models:
        wrapper = wrappers[mname]
        for j, target in enumerate(SCALAR_TARGETS):
            def f(x, _w=wrapper, _j=j):
                return _w.predict_log10(x)[:, _j]

            explainer = LimeTabularExplainer(
                x_train, feature_names=FEATURE_NAMES_ASCII,
                mode="regression", random_state=SEED,
                discretize_continuous=False)
            fig, axes = plt.subplots(1, 5, figsize=(19, 3.4))
            for ax, (label, i) in zip(axes, instances.items()):
                exp = explainer.explain_instance(
                    x_test[i], f, num_features=5, num_samples=5000)
                pairs = exp.as_list()
                key = f"{mname}__{target}"
                results["explanations"].setdefault(key, {})[label] = {
                    "weights": pairs,
                    "intercept": float(next(iter(exp.intercept.values()))),
                    "local_pred_log10": float(np.ravel(exp.local_pred)[0]),
                    "model_pred_log10": float(f(x_test[i:i + 1])[0]),
                    "true_log10": float(data["y_log"][te][i, j]),
                    "local_r2_score": float(exp.score),
                }
                names = [p[0] for p in pairs][::-1]
                vals = [p[1] for p in pairs][::-1]
                colors = ["#2166ac" if v >= 0 else "#b2182b" for v in vals]
                ax.barh(range(len(vals)), vals, color=colors)
                ax.set_yticks(range(len(vals)))
                ax.set_yticklabels(names, fontsize=7)
                ax.set_title(f"{label}\nR² local = {exp.score:.3f}",
                             fontsize=8)
                ax.grid(axis="x", alpha=0.3)
                ax.axvline(0.0, color="k", lw=0.8)
            fig.suptitle(
                f"LIME — {MODEL_LABELS_PT.get(mname, mname)} — "
                f"{TARGET_LABELS_PT[target]} (pesos em $\\log_{{10}}$ do "
                "alvo)", fontsize=11)
            fig.tight_layout()
            fig.savefig(out_dir / f"lime_{mname}_{target}.png", dpi=200)
            plt.close(fig)
            scores = [v["local_r2_score"]
                      for v in results["explanations"][key].values()]
            print(f"[lime] {key}: R2 local médio = {np.mean(scores):.3f} "
                  f"(min {np.min(scores):.3f})", flush=True)
    return results


# ---------------------------------------------------------------------------
# MLflow
# ---------------------------------------------------------------------------
def _metric_key(name: str) -> str:
    """MLflow-safe metric name (alnum, _, -, ., space, / only)."""
    import re

    return re.sub(r"[^A-Za-z0-9_.\-/ ]", "_", name)


def log_mlflow(out_dir: Path, resume: dict, shap_summary: dict,
               lime_results: dict, fidelity: dict,
               tracking_uri: str) -> dict:
    """Log params/metrics/artifacts to a run named 'xai'.

    ``resume`` is completed with the run info and dumped to
    ``xai_resumo.json`` BEFORE ``log_artifacts`` so the logged copy
    already carries its own run_id.
    """
    info = {"enabled": True, "tracking_uri": tracking_uri,
            "fallback_used": False, "error": None,
            "experiment": "xai_fem", "run_id": None}

    def _dump_resume() -> None:
        resume["mlflow"] = info
        with open(out_dir / "xai_resumo.json", "w", encoding="utf-8") as fh:
            json.dump(resume, fh, indent=2, ensure_ascii=False)

    try:
        import mlflow

        try:
            mlflow.set_tracking_uri(tracking_uri)
            mlflow.set_experiment("xai_fem")
        except Exception as exc:  # noqa: BLE001 - fallback by design
            info["fallback_used"] = True
            info["error"] = f"remote tracking failed: {exc}"
            local = out_dir / "mlruns"
            mlflow.set_tracking_uri(f"file:{local}")
            mlflow.set_experiment("xai_fem")
            info["tracking_uri"] = f"file:{local}"
        with mlflow.start_run(run_name="xai") as run:
            info["run_id"] = run.info.run_id
            _dump_resume()
            mlflow.log_params({
                "seed": SEED, "shap_method": "KernelSHAP (exact, 5 feat.)",
                "shap_background": 100, "shap_explained": 75,
                "lime_num_samples": 5000, "lime_instances": 5,
                "output_space": "log10(target)",
                "models": ",".join(sorted({v["model"]
                                           for v in shap_summary.values()})),
            })
            for key, blk in shap_summary.items():
                for feat, val in blk["mean_abs_shap"].items():
                    mlflow.log_metric(_metric_key(f"shap_{key}_{feat}"),
                                      val)
                mlflow.log_metric(_metric_key(f"shap_{key}_additivity_err"),
                                  blk["additivity_max_abs_err"])
            for key, insts in lime_results["explanations"].items():
                scores = [v["local_r2_score"] for v in insts.values()]
                mlflow.log_metric(_metric_key(f"lime_{key}_r2_local_mean"),
                                  float(np.mean(scores)))
            for key, blk in fidelity.items():
                mlflow.log_metric(_metric_key(f"fidelity_{key}_r2_log10"),
                                  blk["r2"])
            mlflow.log_artifacts(str(out_dir), artifact_path="xai")
    except Exception as exc:  # noqa: BLE001 - report, never crash the run
        info["enabled"] = False
        info["error"] = str(exc)
        print(f"[mlflow] logging failed: {exc}", flush=True)
    _dump_resume()
    return info


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path,
                        default=REPO_ROOT / "data/training/fem")
    parser.add_argument("--models-dir", type=Path,
                        default=REPO_ROOT / "data/models/fem")
    parser.add_argument("--out-dir", type=Path,
                        default=REPO_ROOT / "resultados/ml/xai")
    parser.add_argument("--background", type=int, default=100)
    parser.add_argument("--tracking-uri", default="http://mlflow:5000")
    parser.add_argument("--relog-mlflow-only", action="store_true",
                        help="re-log the existing out-dir JSONs to MLflow "
                             "without recomputing SHAP/LIME")
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    np.random.seed(SEED)

    if args.relog_mlflow_only:
        with open(args.out_dir / "xai_resumo.json", encoding="utf-8") as fh:
            resume = json.load(fh)
        with open(args.out_dir / "lime_resultados.json",
                  encoding="utf-8") as fh:
            lime_results = json.load(fh)
        log_mlflow(args.out_dir, resume, resume["shap"]["results"],
                   lime_results, resume["wrapper_fidelity_test_log10"],
                   args.tracking_uri)
        print("[done] MLflow re-log finished", flush=True)
        return

    plt.rcParams.update({"font.family": "DejaVu Sans",
                         "axes.unicode_minus": False})

    data = load_data(args.data_dir)
    te = data["splits"]["test"]

    wrappers: dict = {}
    for mname in ("rf", "gp", "mlp"):
        path = args.models_dir / f"{mname}_scalars.joblib"
        if path.exists():
            wrappers[mname] = ScalarBundleWrapper(path)
    for mname in ("gp", "rf"):
        path = args.models_dir / f"{mname}_fields.joblib"
        if path.exists():
            wrappers[f"{mname}_fields"] = FieldBundleWrapper(path)
    fno_ckpt = args.models_dir / "fno_fem.pt"
    fno_available = fno_ckpt.exists()
    if fno_available:
        wrappers["fno"] = FNOWrapper(fno_ckpt)
        print("[setup] FNO checkpoint found -- included", flush=True)
    else:
        print("[setup] fno_fem.pt not found (training in progress) -- "
              "re-run this script when it lands", flush=True)

    # Fidelity of every wrapper on the test split (log10 space, real run)
    fidelity: dict = {}
    for mname, wrapper in wrappers.items():
        t0 = time.perf_counter()
        pred = wrapper.predict_log10(data["x_log"][te])
        dt_ms = (time.perf_counter() - t0) / len(te) * 1e3
        if isinstance(wrapper, ScalarBundleWrapper):
            truth = data["y_log"][te]
        else:  # field wrapper: reductions match settlement / max_pressure
            truth = data["y_log"][te][:, [0, 1]]
        for j, oname in enumerate(wrapper.output_names):
            fidelity[f"{mname}__{oname}"] = {
                **regression_metrics(truth[:, j], pred[:, j]),
                "space": "log10(target)",
                "batch_ms_per_sample": dt_ms}
        print(f"[fidelity] {mname}: "
              + ", ".join(f"{o} R2={fidelity[f'{mname}__{o}']['r2']:.4f}"
                          for o in wrapper.output_names), flush=True)

    shap_summary, _ = run_shap(wrappers, data, args.out_dir, args.background)
    plot_global_importance(shap_summary, args.out_dir,
                           [m for m in ("rf", "gp", "mlp") if m in wrappers])
    lime_models = [m for m in ("rf", "gp") if m in wrappers]
    lime_results = run_lime(wrappers, data, args.out_dir, lime_models)
    with open(args.out_dir / "lime_resultados.json", "w",
              encoding="utf-8") as fh:
        json.dump(lime_results, fh, indent=2, ensure_ascii=False)

    resume = {
        "task": "D3 XAI (SHAP + LIME) -- FEM surrogates",
        "seed": SEED,
        "dataset": str(args.data_dir / "training_data.h5"),
        "split": "metadata.json 70/15/15 (350/75/75, seed 42)",
        "feature_space": FEATURE_NAMES_ASCII,
        "output_space": "log10(target) -- native training space of all "
                        "scalar surrogates; SHAP value = decades of impact",
        "shap": {"method": "KernelSHAP (exact enumeration, 5 features)",
                 "background": int(args.background),
                 "explained": int(len(te)),
                 "results": shap_summary},
        "field_wrapper": {
            "description": "scalar wrapper over field surrogates (designed "
                           "for the FNO): settlement_field = max |uz|, "
                           "max_pressure_field = max p over the (t, z) grid",
            "fno_included": fno_available,
            "fno_note": None if fno_available else (
                "data/models/fem/fno_fem.pt not yet available (FNO HPO "
                "running); wrapper validated on gp_fields/rf_fields -- "
                "re-run resultados/ml/xai/run_xai_fem.py after the FNO "
                "training finishes"),
        },
        "wrapper_fidelity_test_log10": fidelity,
        "mlflow": None,  # filled by log_mlflow before dumping the JSON
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }
    log_mlflow(args.out_dir, resume, shap_summary, lime_results,
               fidelity, args.tracking_uri)
    print(f"[done] outputs in {args.out_dir}", flush=True)


if __name__ == "__main__":
    main()
