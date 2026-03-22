"""
Page 3 -- Sensitivity Analysis
================================
Tornado chart (Sobol S1), heatmap (Sobol ST), Morris screening,
parameter interaction matrix, and confidence intervals.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import streamlit as st

st.set_page_config(page_title="Sensitivity Analysis", layout="wide")
st.title("Sensitivity Analysis")

# ---------------------------------------------------------------------------
# Demo sensitivity data
# ---------------------------------------------------------------------------
PARAMETERS = [
    "Young's Modulus (E)",
    "Poisson's Ratio (nu)",
    "Permeability (k)",
    "Biot Coefficient (alpha)",
    "Porosity (phi)",
    "Fluid Viscosity (mu_f)",
    "Biot Modulus (M)",
]
OUTPUT_FIELDS = ["pressure", "displacement", "von_mises"]


@st.cache_data
def _generate_sensitivity() -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(7)

    # Sobol indices per output field
    sobol_rows: list[dict] = []
    for field in OUTPUT_FIELDS:
        raw_s1 = rng.dirichlet(np.ones(len(PARAMETERS)) * 2)
        raw_st = raw_s1 + rng.uniform(0.02, 0.15, len(PARAMETERS))
        raw_st = np.clip(raw_st, 0, 1)
        ci = rng.uniform(0.01, 0.06, len(PARAMETERS))
        for i, p in enumerate(PARAMETERS):
            sobol_rows.append(
                {
                    "parameter": p,
                    "output_field": field,
                    "S1": round(float(raw_s1[i]), 4),
                    "ST": round(float(raw_st[i]), 4),
                    "CI_low": round(float(raw_s1[i] - ci[i]), 4),
                    "CI_high": round(float(raw_s1[i] + ci[i]), 4),
                }
            )
    sobol_df = pd.DataFrame(sobol_rows)

    # Morris screening: mu_star and sigma
    morris_rows: list[dict] = []
    for field in OUTPUT_FIELDS:
        for p in PARAMETERS:
            mu_star = float(rng.uniform(0.05, 1.5))
            sigma = float(rng.uniform(0.02, mu_star * 0.9))
            morris_rows.append(
                {
                    "parameter": p,
                    "output_field": field,
                    "mu_star": round(mu_star, 4),
                    "sigma": round(sigma, 4),
                }
            )
    morris_df = pd.DataFrame(morris_rows)

    # Interaction matrix (second-order Sobol indices)
    n_p = len(PARAMETERS)
    interaction = np.zeros((n_p, n_p))
    for i in range(n_p):
        for j in range(i + 1, n_p):
            val = float(rng.uniform(0.0, 0.08))
            interaction[i, j] = val
            interaction[j, i] = val
    interaction_df = pd.DataFrame(interaction, index=PARAMETERS, columns=PARAMETERS)

    return {"sobol": sobol_df, "morris": morris_df, "interaction": interaction_df}


data = _generate_sensitivity()

# ---------------------------------------------------------------------------
# Sidebar -- output field selector
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Settings")
    selected_field = st.selectbox("Output Field", OUTPUT_FIELDS, index=0)

sobol = data["sobol"][data["sobol"]["output_field"] == selected_field].copy()
morris = data["morris"][data["morris"]["output_field"] == selected_field].copy()

# ---------------------------------------------------------------------------
# Top row: Tornado chart (S1) + Heatmap (ST)
# ---------------------------------------------------------------------------
col_tornado, col_heat = st.columns(2)

with col_tornado:
    st.subheader("First-Order Sobol Indices (Tornado)")
    sobol_sorted = sobol.sort_values("S1", ascending=True)
    fig_tornado = go.Figure()
    fig_tornado.add_trace(
        go.Bar(
            y=sobol_sorted["parameter"],
            x=sobol_sorted["S1"],
            orientation="h",
            marker_color="#00d4aa",
            error_x=dict(
                type="data",
                symmetric=False,
                array=(sobol_sorted["CI_high"] - sobol_sorted["S1"]).tolist(),
                arrayminus=(sobol_sorted["S1"] - sobol_sorted["CI_low"]).tolist(),
                color="#ffffff",
                thickness=1.5,
            ),
            text=sobol_sorted["S1"].apply(lambda v: f"{v:.3f}"),
            textposition="outside",
        )
    )
    fig_tornado.update_layout(
        template="plotly_dark",
        xaxis_title="S1",
        yaxis_title="",
        margin=dict(t=10, b=40, l=180, r=60),
        height=420,
    )
    st.plotly_chart(fig_tornado, use_container_width=True)

with col_heat:
    st.subheader("Total-Order Sobol Indices (Heatmap)")
    # Build matrix: rows = parameters, cols = output fields
    sobol_all = data["sobol"].copy()
    pivot = sobol_all.pivot(index="parameter", columns="output_field", values="ST")
    pivot = pivot.reindex(PARAMETERS)
    fig_heat = px.imshow(
        pivot.values,
        x=pivot.columns.tolist(),
        y=pivot.index.tolist(),
        color_continuous_scale="Plasma",
        labels=dict(color="ST"),
        text_auto=".3f",
        aspect="auto",
    )
    fig_heat.update_layout(
        template="plotly_dark",
        margin=dict(t=10, b=40, l=180, r=20),
        height=420,
    )
    st.plotly_chart(fig_heat, use_container_width=True)

# ---------------------------------------------------------------------------
# Middle row: Morris screening + Confidence intervals
# ---------------------------------------------------------------------------
col_morris, col_ci = st.columns(2)

with col_morris:
    st.subheader("Morris Screening")
    fig_morris = px.scatter(
        morris,
        x="mu_star",
        y="sigma",
        text="parameter",
        size=morris["mu_star"].abs() * 20 + 5,
        color="mu_star",
        color_continuous_scale="Viridis",
        labels={"mu_star": "mu* (mean absolute EE)", "sigma": "sigma (std of EE)"},
    )
    # Add y = mu* line (indicates non-linear / interaction effects)
    max_val = max(morris["mu_star"].max(), morris["sigma"].max()) * 1.1
    fig_morris.add_trace(
        go.Scatter(
            x=[0, max_val],
            y=[0, max_val],
            mode="lines",
            line=dict(dash="dash", color="rgba(255,255,255,0.3)"),
            showlegend=False,
        )
    )
    fig_morris.update_traces(textposition="top center", selector=dict(mode="markers+text"))
    fig_morris.update_layout(
        template="plotly_dark",
        height=420,
        margin=dict(t=10, b=50, l=60, r=20),
    )
    st.plotly_chart(fig_morris, use_container_width=True)

with col_ci:
    st.subheader("Sobol S1 Confidence Intervals")
    sobol_sorted2 = sobol.sort_values("S1", ascending=False)
    fig_ci = go.Figure()
    fig_ci.add_trace(
        go.Scatter(
            x=sobol_sorted2["parameter"],
            y=sobol_sorted2["S1"],
            mode="markers",
            marker=dict(size=10, color="#00d4aa"),
            error_y=dict(
                type="data",
                symmetric=False,
                array=(sobol_sorted2["CI_high"] - sobol_sorted2["S1"]).tolist(),
                arrayminus=(sobol_sorted2["S1"] - sobol_sorted2["CI_low"]).tolist(),
                color="#ffcc00",
                thickness=2,
            ),
            name="S1 +/- 95% CI",
        )
    )
    fig_ci.update_layout(
        template="plotly_dark",
        yaxis_title="First-Order Index (S1)",
        xaxis_title="",
        height=420,
        margin=dict(t=10, b=100, l=60, r=20),
        xaxis_tickangle=-35,
    )
    st.plotly_chart(fig_ci, use_container_width=True)

# ---------------------------------------------------------------------------
# Bottom: Parameter interaction matrix
# ---------------------------------------------------------------------------
st.subheader("Parameter Interaction Matrix (Second-Order Sobol)")
interaction = data["interaction"]
fig_inter = px.imshow(
    interaction.values,
    x=[p[:12] for p in interaction.columns],
    y=[p[:12] for p in interaction.index],
    color_continuous_scale="YlOrRd",
    text_auto=".3f",
    labels=dict(color="S2"),
    aspect="equal",
)
fig_inter.update_layout(
    template="plotly_dark",
    height=520,
    margin=dict(t=10, b=60, l=140, r=20),
)
st.plotly_chart(fig_inter, use_container_width=True)
