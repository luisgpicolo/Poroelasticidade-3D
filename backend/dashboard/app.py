"""
Poroelasticidade-3D -- Streamlit BI Dashboard
==============================================
Main entry point.  Run with:

    streamlit run backend/dashboard/app.py

Multi-page navigation is handled automatically by Streamlit through
the ``pages/`` directory convention.
"""

from __future__ import annotations

import streamlit as st

# ---------------------------------------------------------------------------
# Page & theme configuration
# ---------------------------------------------------------------------------
st.set_page_config(
    page_title="Poroelasticidade-3D  |  BI Dashboard",
    page_icon=":bar_chart:",
    layout="wide",
    initial_sidebar_state="expanded",
)

# ---------------------------------------------------------------------------
# Session-state defaults
# ---------------------------------------------------------------------------
_DEFAULTS: dict[str, object] = {
    "api_base_url": "http://backend:8000",
    "selected_simulations": [],
    "selected_field": "pressure",
    "colormap": "viridis",
    "current_timestep": 0,
}
for key, value in _DEFAULTS.items():
    st.session_state.setdefault(key, value)

# ---------------------------------------------------------------------------
# Sidebar -- global controls
# ---------------------------------------------------------------------------
with st.sidebar:
    st.image(
        "https://img.icons8.com/fluency/96/combo-chart.png",
        width=64,
    )
    st.title("Poroelasticidade-3D")
    st.caption("Business Intelligence Dashboard")
    st.divider()

    st.session_state["api_base_url"] = st.text_input(
        "Backend API URL",
        value=st.session_state["api_base_url"],
        help="Base URL of the FastAPI backend (no trailing slash).",
    )

    st.divider()
    st.markdown(
        """
        **Pages**
        1. Simulation Overview
        2. Scenario Comparison
        3. Sensitivity Analysis
        4. Optimization Results
        5. Surrogate Models
        6. Time Series
        7. 3D Visualization
        8. Spatial Analysis
        """,
    )

# ---------------------------------------------------------------------------
# Landing page content
# ---------------------------------------------------------------------------
st.title("Poroelasticidade-3D  --  BI Dashboard")
st.markdown(
    """
    Welcome to the **Poroelasticidade-3D** analysis dashboard.

    Use the sidebar to navigate between pages:

    | Page | Purpose |
    |------|---------|
    | **Simulation Overview** | Filterable table, status distribution, duration histogram |
    | **Scenario Comparison** | Side-by-side pressure / displacement / von Mises comparison |
    | **Sensitivity Analysis** | Sobol indices, Morris screening, interaction matrices |
    | **Optimization Results** | Pareto fronts, convergence, parallel coordinates |
    | **Surrogate Models** | ML model comparison, residual analysis, feature importance |
    | **Time Series** | ARIMA / LSTM forecasts, change points, seasonal decomposition |
    | **3D Visualization** | PyVista-powered field rendering with slice planes & isosurfaces |
    | **Spatial Analysis** | Variograms, kriging maps, cross-validation, anisotropy |
    """,
)

# ---------------------------------------------------------------------------
# Quick-stats row (demo data when API is unavailable)
# ---------------------------------------------------------------------------
import numpy as np
import pandas as pd

np.random.seed(42)
n_demo = 50
demo_statuses = np.random.choice(
    ["COMPLETED", "RUNNING", "FAILED", "PENDING", "CANCELLED"],
    size=n_demo,
    p=[0.50, 0.20, 0.10, 0.12, 0.08],
)
c1, c2, c3, c4 = st.columns(4)
c1.metric("Total Simulations", n_demo)
c2.metric("Completed", int((demo_statuses == "COMPLETED").sum()))
c3.metric("Running", int((demo_statuses == "RUNNING").sum()))
c4.metric("Failed", int((demo_statuses == "FAILED").sum()))

st.info(
    "The metrics above use **demo data**.  Connect to a live backend to see "
    "real simulation statistics.",
    icon=":material/info:",
)
