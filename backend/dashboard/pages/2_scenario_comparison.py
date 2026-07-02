"""
Page 2 -- Scenario Comparison
===============================
Side-by-side comparison of 2-4 simulations: pressure, displacement,
and von Mises stress vs time, difference plots, statistical summary,
and element-type comparison.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st
from plotly.subplots import make_subplots

st.set_page_config(page_title="Scenario Comparison", layout="wide")
st.title("Scenario Comparison")

# ---------------------------------------------------------------------------
# Demo data generator
# ---------------------------------------------------------------------------

@st.cache_data
def _generate_scenario_data(
    n_sims: int = 6, n_steps: int = 100
) -> dict[str, pd.DataFrame]:
    """Generate realistic poroelastic simulation time-series for *n_sims* runs."""
    rng = np.random.default_rng(99)
    t = np.linspace(0, 1000, n_steps)
    element_types = ["Tet4", "Tet10", "Hex8", "Hex27"]
    records: list[dict] = []

    for i in range(n_sims):
        et = element_types[i % len(element_types)]
        E = rng.uniform(10, 35)  # GPa
        alpha = rng.uniform(0.6, 1.0)
        k = 10 ** rng.uniform(-15, -12)  # m^2

        # Pressure: Mandel-like decay with noise
        tau = rng.uniform(150, 500)
        p0 = rng.uniform(5e6, 20e6)
        pressure = p0 * np.exp(-t / tau) + rng.normal(0, p0 * 0.01, n_steps)

        # Displacement: consolidation-like curve
        u_inf = rng.uniform(0.001, 0.02)
        displacement = u_inf * (1 - np.exp(-t / tau)) + rng.normal(0, u_inf * 0.01, n_steps)

        # Von Mises: decays then plateaus
        vm0 = rng.uniform(1e6, 8e6)
        von_mises = vm0 * (0.3 + 0.7 * np.exp(-t / (tau * 0.8))) + rng.normal(
            0, vm0 * 0.015, n_steps
        )

        for j in range(n_steps):
            records.append(
                {
                    "sim_id": f"SIM-{i:03d}",
                    "sim_name": f"{et}_E{E:.0f}_a{alpha:.2f}",
                    "element_type": et,
                    "E_GPa": round(E, 2),
                    "biot": round(alpha, 3),
                    "permeability": k,
                    "time": t[j],
                    "pressure": pressure[j],
                    "displacement": displacement[j],
                    "von_mises": von_mises[j],
                }
            )

    df = pd.DataFrame(records)
    return {"timeseries": df}


data = _generate_scenario_data()
ts = data["timeseries"]
sim_ids = ts["sim_id"].unique().tolist()

# ---------------------------------------------------------------------------
# Sidebar -- select simulations to compare
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Select Simulations")
    selected = st.multiselect(
        "Choose 2-4 simulations",
        options=sim_ids,
        default=sim_ids[:3],
        max_selections=4,
    )
    st.divider()
    st.subheader("Reference Simulation")
    ref_sim = st.selectbox(
        "Compute differences relative to",
        options=selected if selected else sim_ids[:1],
    )

if len(selected) < 2:
    st.warning("Select at least 2 simulations to compare.")
    st.stop()

sub = ts[ts["sim_id"].isin(selected)].copy()

# ---------------------------------------------------------------------------
# Field subplots: pressure, displacement, von_mises vs time
# ---------------------------------------------------------------------------
st.subheader("Field Comparison")
fields = ["pressure", "displacement", "von_mises"]
field_labels = {
    "pressure": "Pore Pressure (Pa)",
    "displacement": "Displacement (m)",
    "von_mises": "Von Mises Stress (Pa)",
}

fig_fields = make_subplots(
    rows=1,
    cols=3,
    subplot_titles=[field_labels[f] for f in fields],
    horizontal_spacing=0.06,
)

colors = px.colors.qualitative.Plotly
for idx, sim_id in enumerate(selected):
    sim_data = sub[sub["sim_id"] == sim_id]
    label = sim_data["sim_name"].iloc[0]
    for col_i, field in enumerate(fields):
        fig_fields.add_trace(
            go.Scatter(
                x=sim_data["time"],
                y=sim_data[field],
                mode="lines",
                name=label,
                legendgroup=sim_id,
                showlegend=(col_i == 0),
                line=dict(color=colors[idx % len(colors)]),
            ),
            row=1,
            col=col_i + 1,
        )

fig_fields.update_xaxes(title_text="Time (s)")
fig_fields.update_layout(
    template="plotly_dark",
    height=420,
    margin=dict(t=40, b=50, l=60, r=20),
    legend=dict(orientation="h", y=-0.18),
)
st.plotly_chart(fig_fields, use_container_width=True)

# ---------------------------------------------------------------------------
# Difference plots  (simulation X - reference)
# ---------------------------------------------------------------------------
st.subheader(f"Difference Relative to {ref_sim}")
ref_data = sub[sub["sim_id"] == ref_sim].set_index("time")

fig_diff = make_subplots(
    rows=1,
    cols=3,
    subplot_titles=[f"Delta {field_labels[f]}" for f in fields],
    horizontal_spacing=0.06,
)

others = [s for s in selected if s != ref_sim]
for idx, sim_id in enumerate(others):
    sim_data = sub[sub["sim_id"] == sim_id].set_index("time")
    label = sim_data["sim_name"].iloc[0]
    for col_i, field in enumerate(fields):
        diff = sim_data[field] - ref_data[field]
        fig_diff.add_trace(
            go.Scatter(
                x=diff.index,
                y=diff.values,
                mode="lines",
                name=label,
                legendgroup=sim_id,
                showlegend=(col_i == 0),
                line=dict(color=colors[(idx + 1) % len(colors)]),
            ),
            row=1,
            col=col_i + 1,
        )

fig_diff.update_xaxes(title_text="Time (s)")
fig_diff.update_layout(
    template="plotly_dark",
    height=380,
    margin=dict(t=40, b=50, l=60, r=20),
    legend=dict(orientation="h", y=-0.2),
)
st.plotly_chart(fig_diff, use_container_width=True)

# ---------------------------------------------------------------------------
# Statistical summary table
# ---------------------------------------------------------------------------
st.subheader("Statistical Summary")
summary_rows: list[dict] = []
for sim_id in selected:
    sim_data = sub[sub["sim_id"] == sim_id]
    row = {"Simulation": sim_data["sim_name"].iloc[0], "Element": sim_data["element_type"].iloc[0]}
    for field in fields:
        vals = sim_data[field]
        row[f"{field}_max"] = round(float(vals.max()), 6)
        row[f"{field}_min"] = round(float(vals.min()), 6)
        row[f"{field}_mean"] = round(float(vals.mean()), 6)
        row[f"{field}_std"] = round(float(vals.std()), 6)
    summary_rows.append(row)

summary_df = pd.DataFrame(summary_rows)
st.dataframe(summary_df, use_container_width=True, hide_index=True)

# ---------------------------------------------------------------------------
# Element-type comparison box plots
# ---------------------------------------------------------------------------
st.subheader("Element Type Comparison")
et_col1, et_col2, et_col3 = st.columns(3)

for col_widget, field in zip([et_col1, et_col2, et_col3], fields):
    with col_widget:
        fig_box = px.box(
            sub,
            x="element_type",
            y=field,
            color="element_type",
            labels={"element_type": "Element Type", field: field_labels[field]},
            color_discrete_sequence=px.colors.qualitative.Set2,
        )
        fig_box.update_layout(
            template="plotly_dark",
            showlegend=False,
            margin=dict(t=30, b=40, l=50, r=10),
            height=350,
            title=dict(text=field_labels[field], font_size=13),
        )
        st.plotly_chart(fig_box, use_container_width=True)
