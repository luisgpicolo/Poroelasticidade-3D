"""
Page 4 -- Optimization Results
================================
Pareto front (2D / 3D), convergence history, decision-variable
distributions, algorithm comparison, and parallel-coordinates plot.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import streamlit as st

st.set_page_config(page_title="Optimization Results", layout="wide")
st.title("Optimization Results")

# ---------------------------------------------------------------------------
# Demo data
# ---------------------------------------------------------------------------
OBJECTIVES = ["max_displacement", "max_pressure", "total_cost"]
DECISION_VARS = ["E_GPa", "biot_coeff", "permeability_log10", "porosity", "mesh_refinement"]
ALGORITHMS = ["Optuna", "DEAP (NSGA-II)", "BoTorch"]


@st.cache_data
def _generate_optimization() -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(55)

    # Pareto points per algorithm
    pareto_rows: list[dict] = []
    convergence_rows: list[dict] = []

    for algo in ALGORITHMS:
        n_pts = rng.integers(40, 80)
        # Pareto front on a convex curve
        t = np.sort(rng.uniform(0, 1, n_pts))
        obj1 = 0.002 + 0.018 * t + rng.normal(0, 0.0005, n_pts)
        obj2 = 15e6 * (1 - t) ** 1.3 + rng.normal(0, 2e5, n_pts)
        obj3 = 1e5 + 9e5 * (0.5 * t + 0.5 * (1 - t) ** 0.7) + rng.normal(0, 1e4, n_pts)

        for i in range(n_pts):
            row: dict = {
                "algorithm": algo,
                "max_displacement": round(float(obj1[i]), 6),
                "max_pressure": round(float(obj2[i]), 2),
                "total_cost": round(float(obj3[i]), 2),
            }
            for dv in DECISION_VARS:
                row[dv] = round(float(rng.uniform(0, 1)), 4)
            pareto_rows.append(row)

        # Convergence: hypervolume vs generation
        n_gen = 200
        base_hv = rng.uniform(0.3, 0.5)
        for g in range(n_gen):
            frac = g / n_gen
            hv = base_hv + (1 - base_hv) * (1 - np.exp(-4 * frac)) + rng.normal(0, 0.005)
            convergence_rows.append(
                {"algorithm": algo, "generation": g, "hypervolume": round(float(hv), 5)}
            )

    return {
        "pareto": pd.DataFrame(pareto_rows),
        "convergence": pd.DataFrame(convergence_rows),
    }


data = _generate_optimization()
pareto = data["pareto"]
convergence = data["convergence"]

# ---------------------------------------------------------------------------
# Sidebar
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Settings")
    sel_algos = st.multiselect("Algorithms", ALGORITHMS, default=ALGORITHMS)
    plot_3d = st.checkbox("3D Pareto Front", value=True)

sub_pareto = pareto[pareto["algorithm"].isin(sel_algos)]
sub_conv = convergence[convergence["algorithm"].isin(sel_algos)]

# ---------------------------------------------------------------------------
# Pareto front (2D or 3D)
# ---------------------------------------------------------------------------
st.subheader("Pareto Front")
if plot_3d:
    fig_pareto = px.scatter_3d(
        sub_pareto,
        x="max_displacement",
        y="max_pressure",
        z="total_cost",
        color="algorithm",
        opacity=0.75,
        labels={
            "max_displacement": "Max Displacement (m)",
            "max_pressure": "Max Pressure (Pa)",
            "total_cost": "Total Cost",
        },
        color_discrete_sequence=px.colors.qualitative.Set1,
    )
    fig_pareto.update_layout(
        template="plotly_dark",
        height=600,
        margin=dict(t=10, b=10, l=10, r=10),
    )
else:
    col_obj_x = st.selectbox("X Objective", OBJECTIVES, index=0)
    col_obj_y = st.selectbox("Y Objective", OBJECTIVES, index=1)
    fig_pareto = px.scatter(
        sub_pareto,
        x=col_obj_x,
        y=col_obj_y,
        color="algorithm",
        opacity=0.7,
        color_discrete_sequence=px.colors.qualitative.Set1,
        labels={col_obj_x: col_obj_x, col_obj_y: col_obj_y},
    )
    fig_pareto.update_layout(
        template="plotly_dark",
        height=500,
        margin=dict(t=10, b=50, l=60, r=20),
    )
st.plotly_chart(fig_pareto, use_container_width=True)

# ---------------------------------------------------------------------------
# Convergence history
# ---------------------------------------------------------------------------
st.subheader("Convergence History (Hypervolume vs Generation)")
fig_conv = px.line(
    sub_conv,
    x="generation",
    y="hypervolume",
    color="algorithm",
    labels={"generation": "Generation / Iteration", "hypervolume": "Hypervolume Indicator"},
    color_discrete_sequence=px.colors.qualitative.Set1,
)
fig_conv.update_layout(
    template="plotly_dark",
    height=400,
    margin=dict(t=10, b=50, l=60, r=20),
)
st.plotly_chart(fig_conv, use_container_width=True)

# ---------------------------------------------------------------------------
# Decision-variable distributions on Pareto front
# ---------------------------------------------------------------------------
st.subheader("Decision Variable Distributions (Pareto Solutions)")
dv_cols = st.columns(len(DECISION_VARS))
for col_widget, dv in zip(dv_cols, DECISION_VARS):
    with col_widget:
        fig_dv = px.violin(
            sub_pareto,
            y=dv,
            x="algorithm",
            color="algorithm",
            box=True,
            points="all",
            color_discrete_sequence=px.colors.qualitative.Set1,
        )
        fig_dv.update_layout(
            template="plotly_dark",
            showlegend=False,
            height=320,
            margin=dict(t=30, b=40, l=40, r=10),
            title=dict(text=dv, font_size=12),
            xaxis_tickangle=-30,
        )
        st.plotly_chart(fig_dv, use_container_width=True)

# ---------------------------------------------------------------------------
# Algorithm comparison table
# ---------------------------------------------------------------------------
st.subheader("Algorithm Comparison")
comp_rows: list[dict] = []
for algo in sel_algos:
    ap = sub_pareto[sub_pareto["algorithm"] == algo]
    ac = sub_conv[sub_conv["algorithm"] == algo]
    comp_rows.append(
        {
            "Algorithm": algo,
            "Pareto Solutions": len(ap),
            "Final Hypervolume": round(float(ac["hypervolume"].iloc[-1]), 5) if len(ac) else None,
            "Avg Displacement (m)": round(float(ap["max_displacement"].mean()), 6),
            "Avg Pressure (Pa)": round(float(ap["max_pressure"].mean()), 2),
            "Avg Cost": round(float(ap["total_cost"].mean()), 2),
        }
    )
st.dataframe(pd.DataFrame(comp_rows), use_container_width=True, hide_index=True)

# ---------------------------------------------------------------------------
# Parallel coordinates
# ---------------------------------------------------------------------------
st.subheader("Parallel Coordinates (Pareto Solutions)")
dims = [
    dict(label=dv, values=sub_pareto[dv]) for dv in DECISION_VARS
] + [
    dict(label=obj, values=sub_pareto[obj]) for obj in OBJECTIVES
]
algo_map = {a: i for i, a in enumerate(sel_algos)}
color_vals = sub_pareto["algorithm"].map(algo_map)

fig_pc = go.Figure(
    data=go.Parcoords(
        line=dict(
            color=color_vals,
            colorscale="Viridis",
            showscale=True,
            cmin=0,
            cmax=max(len(sel_algos) - 1, 1),
        ),
        dimensions=dims,
    )
)
fig_pc.update_layout(
    template="plotly_dark",
    height=520,
    margin=dict(t=40, b=30, l=80, r=80),
)
st.plotly_chart(fig_pc, use_container_width=True)
