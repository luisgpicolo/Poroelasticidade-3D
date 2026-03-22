"""
Page 5 -- Surrogate Models
============================
ML model comparison table, predicted-vs-actual scatter,
residual analysis, feature importance, and error distribution.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import streamlit as st

st.set_page_config(page_title="Surrogate Models", layout="wide")
st.title("Surrogate Models")

# ---------------------------------------------------------------------------
# Demo data
# ---------------------------------------------------------------------------
MODEL_TYPES = ["FNO", "PINN", "DeepONet", "POD-GP"]
FEATURES = [
    "Young's Modulus",
    "Poisson's Ratio",
    "Permeability",
    "Biot Coefficient",
    "Porosity",
    "Fluid Viscosity",
    "Biot Modulus",
]


@st.cache_data
def _generate_surrogate_data() -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(21)

    # Model comparison metrics
    metrics_rows: list[dict] = []
    for mt in MODEL_TYPES:
        r2 = rng.uniform(0.92, 0.999)
        mse = 10 ** rng.uniform(-8, -4)
        train_time = rng.uniform(30, 3600)
        infer_time = rng.uniform(0.5, 50)
        metrics_rows.append(
            {
                "Model": mt,
                "R2": round(float(r2), 5),
                "MSE": float(f"{mse:.2e}"),
                "RMSE": float(f"{mse**0.5:.2e}"),
                "MAE": float(f"{mse**0.5 * rng.uniform(0.6, 0.9):.2e}"),
                "Training Time (s)": round(float(train_time), 1),
                "Inference Time (ms)": round(float(infer_time), 2),
            }
        )
    metrics_df = pd.DataFrame(metrics_rows)

    # Predictions per model: actual vs predicted
    pred_rows: list[dict] = []
    n_pts = 200
    for mt in MODEL_TYPES:
        actual = rng.uniform(1e6, 20e6, n_pts)
        noise_scale = actual.mean() * rng.uniform(0.005, 0.05)
        predicted = actual + rng.normal(0, noise_scale, n_pts)
        for i in range(n_pts):
            pred_rows.append(
                {
                    "model": mt,
                    "actual": float(actual[i]),
                    "predicted": float(predicted[i]),
                    "residual": float(predicted[i] - actual[i]),
                }
            )
    pred_df = pd.DataFrame(pred_rows)

    # Feature importance (permutation-based proxy)
    importance_rows: list[dict] = []
    for mt in MODEL_TYPES:
        raw = rng.dirichlet(np.ones(len(FEATURES)) * 1.5)
        for i, feat in enumerate(FEATURES):
            importance_rows.append(
                {
                    "model": mt,
                    "feature": feat,
                    "importance": round(float(raw[i]), 4),
                }
            )
    importance_df = pd.DataFrame(importance_rows)

    return {"metrics": metrics_df, "predictions": pred_df, "importance": importance_df}


data = _generate_surrogate_data()

# ---------------------------------------------------------------------------
# Sidebar
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Settings")
    sel_models = st.multiselect("Models", MODEL_TYPES, default=MODEL_TYPES)

# ---------------------------------------------------------------------------
# Model comparison table
# ---------------------------------------------------------------------------
st.subheader("Model Comparison")
metrics = data["metrics"]
metrics_filtered = metrics[metrics["Model"].isin(sel_models)]
st.dataframe(
    metrics_filtered.style.highlight_max(
        subset=["R2"], color="#00d4aa33"
    ).highlight_min(
        subset=["MSE", "RMSE", "MAE", "Inference Time (ms)"], color="#00d4aa33"
    ),
    use_container_width=True,
    hide_index=True,
)

# ---------------------------------------------------------------------------
# Predicted vs Actual scatter
# ---------------------------------------------------------------------------
st.subheader("Predicted vs Actual")
pred = data["predictions"]
pred_filtered = pred[pred["model"].isin(sel_models)]

n_models = len(sel_models)
fig_pva = make_subplots(
    rows=1,
    cols=n_models,
    subplot_titles=sel_models,
    horizontal_spacing=0.05,
)

for idx, mt in enumerate(sel_models):
    mp = pred_filtered[pred_filtered["model"] == mt]
    vmin = min(mp["actual"].min(), mp["predicted"].min())
    vmax = max(mp["actual"].max(), mp["predicted"].max())
    fig_pva.add_trace(
        go.Scatter(
            x=mp["actual"],
            y=mp["predicted"],
            mode="markers",
            marker=dict(size=4, opacity=0.6, color="#00d4aa"),
            name=mt,
            showlegend=False,
        ),
        row=1,
        col=idx + 1,
    )
    # Perfect-prediction line
    fig_pva.add_trace(
        go.Scatter(
            x=[vmin, vmax],
            y=[vmin, vmax],
            mode="lines",
            line=dict(dash="dash", color="rgba(255,255,255,0.4)"),
            showlegend=False,
        ),
        row=1,
        col=idx + 1,
    )
    fig_pva.update_xaxes(title_text="Actual", row=1, col=idx + 1)
    fig_pva.update_yaxes(title_text="Predicted" if idx == 0 else "", row=1, col=idx + 1)

fig_pva.update_layout(
    template="plotly_dark",
    height=420,
    margin=dict(t=40, b=50, l=60, r=20),
)
st.plotly_chart(fig_pva, use_container_width=True)

# ---------------------------------------------------------------------------
# Residual analysis
# ---------------------------------------------------------------------------
st.subheader("Residual Analysis")
col_res_hist, col_res_qq = st.columns(2)

with col_res_hist:
    fig_res = px.histogram(
        pred_filtered,
        x="residual",
        color="model",
        nbins=40,
        barmode="overlay",
        opacity=0.65,
        labels={"residual": "Residual (Predicted - Actual)"},
        color_discrete_sequence=px.colors.qualitative.Set1,
    )
    fig_res.update_layout(
        template="plotly_dark",
        height=400,
        margin=dict(t=10, b=50, l=60, r=20),
        title="Residual Distribution",
    )
    st.plotly_chart(fig_res, use_container_width=True)

with col_res_qq:
    # Residual vs Predicted (homoscedasticity check)
    fig_rv = px.scatter(
        pred_filtered,
        x="predicted",
        y="residual",
        color="model",
        opacity=0.5,
        labels={"predicted": "Predicted Value", "residual": "Residual"},
        color_discrete_sequence=px.colors.qualitative.Set1,
    )
    fig_rv.add_hline(y=0, line_dash="dash", line_color="rgba(255,255,255,0.4)")
    fig_rv.update_layout(
        template="plotly_dark",
        height=400,
        margin=dict(t=10, b=50, l=60, r=20),
        title="Residuals vs Predicted",
    )
    st.plotly_chart(fig_rv, use_container_width=True)

# ---------------------------------------------------------------------------
# Feature importance
# ---------------------------------------------------------------------------
st.subheader("Feature Importance")
imp = data["importance"]
imp_filtered = imp[imp["model"].isin(sel_models)]

fig_imp = px.bar(
    imp_filtered,
    x="importance",
    y="feature",
    color="model",
    barmode="group",
    orientation="h",
    labels={"importance": "Relative Importance", "feature": ""},
    color_discrete_sequence=px.colors.qualitative.Set1,
)
fig_imp.update_layout(
    template="plotly_dark",
    height=400,
    margin=dict(t=10, b=50, l=160, r=20),
    legend=dict(orientation="h", y=-0.15),
    yaxis=dict(categoryorder="total ascending"),
)
st.plotly_chart(fig_imp, use_container_width=True)

# ---------------------------------------------------------------------------
# Error distribution per model (box + violin)
# ---------------------------------------------------------------------------
st.subheader("Model Error Distribution")
pred_filtered["abs_error"] = pred_filtered["residual"].abs()
pred_filtered["pct_error"] = (
    pred_filtered["residual"].abs() / pred_filtered["actual"].abs() * 100
)

col_box, col_vio = st.columns(2)
with col_box:
    fig_box = px.box(
        pred_filtered,
        x="model",
        y="abs_error",
        color="model",
        labels={"abs_error": "Absolute Error", "model": ""},
        color_discrete_sequence=px.colors.qualitative.Set1,
    )
    fig_box.update_layout(
        template="plotly_dark",
        showlegend=False,
        height=380,
        margin=dict(t=30, b=40, l=60, r=10),
        title="Absolute Error",
    )
    st.plotly_chart(fig_box, use_container_width=True)

with col_vio:
    fig_vio = px.violin(
        pred_filtered,
        x="model",
        y="pct_error",
        color="model",
        box=True,
        points="outliers",
        labels={"pct_error": "Percentage Error (%)", "model": ""},
        color_discrete_sequence=px.colors.qualitative.Set1,
    )
    fig_vio.update_layout(
        template="plotly_dark",
        showlegend=False,
        height=380,
        margin=dict(t=30, b=40, l=60, r=10),
        title="Percentage Error",
    )
    st.plotly_chart(fig_vio, use_container_width=True)
