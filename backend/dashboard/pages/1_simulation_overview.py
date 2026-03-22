"""
Page 1 -- Simulation Overview
==============================
Filterable / sortable table of all simulations, status pie chart,
duration histogram, and recent-activity timeline.
"""

from __future__ import annotations

from datetime import datetime, timedelta

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

st.set_page_config(page_title="Simulation Overview", layout="wide")
st.title("Simulation Overview")

# ---------------------------------------------------------------------------
# Helper -- fetch or generate demo simulation data
# ---------------------------------------------------------------------------

@st.cache_data(ttl=60)
def _load_simulations() -> pd.DataFrame:
    """Try the backend API; fall back to realistic demo data."""
    api = st.session_state.get("api_base_url", "http://backend:8000")
    try:
        import requests

        resp = requests.get(f"{api}/api/v1/simulations", timeout=5)
        resp.raise_for_status()
        payload = resp.json()
        items = payload.get("items", payload) if isinstance(payload, dict) else payload
        return pd.DataFrame(items)
    except Exception:
        pass

    rng = np.random.default_rng(42)
    n = 80
    statuses = rng.choice(
        ["COMPLETED", "RUNNING", "FAILED", "PENDING", "CANCELLED"],
        size=n,
        p=[0.50, 0.18, 0.12, 0.12, 0.08],
    )
    element_types = rng.choice(["Tet4", "Tet10", "Hex8", "Hex27"], size=n)
    base_time = datetime.utcnow() - timedelta(days=30)
    created = [base_time + timedelta(hours=float(rng.uniform(0, 720))) for _ in range(n)]
    durations = rng.exponential(scale=1200, size=n).clip(60, 7200)
    durations[statuses == "RUNNING"] = np.nan

    return pd.DataFrame(
        {
            "id": [f"sim-{i:04d}" for i in range(n)],
            "name": [f"Reservoir-{et}-{i}" for i, et in enumerate(element_types)],
            "status": statuses,
            "element_type": element_types,
            "E_GPa": np.round(rng.uniform(5, 40, n), 2),
            "nu": np.round(rng.uniform(0.15, 0.45, n), 3),
            "permeability_mD": np.round(rng.lognormal(mean=3, sigma=1.5, size=n), 2),
            "biot_coeff": np.round(rng.uniform(0.6, 1.0, n), 3),
            "mesh_refinement": rng.integers(1, 6, n),
            "duration_s": np.round(durations, 1),
            "created_at": created,
        }
    )


df = _load_simulations()

# ---------------------------------------------------------------------------
# Sidebar filters
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Filters")
    sel_status = st.multiselect(
        "Status",
        options=sorted(df["status"].unique()),
        default=sorted(df["status"].unique()),
    )
    if "element_type" in df.columns:
        sel_elem = st.multiselect(
            "Element Type",
            options=sorted(df["element_type"].unique()),
            default=sorted(df["element_type"].unique()),
        )
    else:
        sel_elem = None

    e_range = st.slider(
        "Young's Modulus (GPa)",
        float(df["E_GPa"].min()),
        float(df["E_GPa"].max()),
        (float(df["E_GPa"].min()), float(df["E_GPa"].max())),
    ) if "E_GPa" in df.columns else None

mask = df["status"].isin(sel_status)
if sel_elem is not None and "element_type" in df.columns:
    mask &= df["element_type"].isin(sel_elem)
if e_range is not None and "E_GPa" in df.columns:
    mask &= df["E_GPa"].between(*e_range)
filtered = df[mask].copy()

# ---------------------------------------------------------------------------
# KPI row
# ---------------------------------------------------------------------------
k1, k2, k3, k4 = st.columns(4)
k1.metric("Total", len(filtered))
k2.metric("Completed", int((filtered["status"] == "COMPLETED").sum()))
k3.metric("Running", int((filtered["status"] == "RUNNING").sum()))
k4.metric("Failed", int((filtered["status"] == "FAILED").sum()))

# ---------------------------------------------------------------------------
# Charts -- top row
# ---------------------------------------------------------------------------
col_pie, col_hist = st.columns(2)

with col_pie:
    st.subheader("Status Distribution")
    status_counts = filtered["status"].value_counts().reset_index()
    status_counts.columns = ["status", "count"]
    color_map = {
        "COMPLETED": "#00d4aa",
        "RUNNING": "#ffcc00",
        "FAILED": "#ff4b4b",
        "PENDING": "#636efa",
        "CANCELLED": "#888888",
    }
    fig_pie = px.pie(
        status_counts,
        names="status",
        values="count",
        color="status",
        color_discrete_map=color_map,
        hole=0.4,
    )
    fig_pie.update_layout(
        template="plotly_dark",
        margin=dict(t=20, b=20, l=20, r=20),
        legend=dict(orientation="h", y=-0.1),
    )
    st.plotly_chart(fig_pie, use_container_width=True)

with col_hist:
    st.subheader("Duration Distribution")
    completed = filtered.dropna(subset=["duration_s"])
    if len(completed):
        fig_hist = px.histogram(
            completed,
            x="duration_s",
            nbins=25,
            color="element_type" if "element_type" in completed.columns else None,
            labels={"duration_s": "Duration (s)"},
            barmode="overlay",
            opacity=0.7,
        )
        fig_hist.update_layout(
            template="plotly_dark",
            xaxis_title="Duration (s)",
            yaxis_title="Count",
            margin=dict(t=20, b=40, l=40, r=20),
        )
        st.plotly_chart(fig_hist, use_container_width=True)
    else:
        st.info("No completed simulations to plot.")

# ---------------------------------------------------------------------------
# Recent-activity timeline
# ---------------------------------------------------------------------------
st.subheader("Recent Activity Timeline")
if "created_at" in filtered.columns and len(filtered):
    timeline = filtered.copy()
    timeline["created_at"] = pd.to_datetime(timeline["created_at"])
    timeline = timeline.sort_values("created_at", ascending=False).head(40)

    fig_timeline = px.scatter(
        timeline,
        x="created_at",
        y="name",
        color="status",
        color_discrete_map=color_map,
        size="duration_s" if "duration_s" in timeline.columns else None,
        size_max=14,
        hover_data=["element_type", "E_GPa", "duration_s"],
    )
    fig_timeline.update_layout(
        template="plotly_dark",
        xaxis_title="Created At",
        yaxis_title="",
        height=max(400, 20 * len(timeline)),
        margin=dict(t=10, b=40, l=200, r=20),
        showlegend=True,
    )
    st.plotly_chart(fig_timeline, use_container_width=True)
else:
    st.info("No timeline data available.")

# ---------------------------------------------------------------------------
# Sortable data table
# ---------------------------------------------------------------------------
st.subheader("Simulation Table")
st.dataframe(
    filtered.sort_values("created_at", ascending=False)
    if "created_at" in filtered.columns
    else filtered,
    use_container_width=True,
    height=400,
)
