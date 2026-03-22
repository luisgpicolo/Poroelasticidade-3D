"""
Page 8 -- Spatial Analysis
============================
Variogram plots (experimental + fitted model), kriging
interpolation maps, cross-validation scatter, and
anisotropy detection.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import streamlit as st

st.set_page_config(page_title="Spatial Analysis", layout="wide")
st.title("Spatial Statistics")

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _spherical_variogram(h: np.ndarray, sill: float, rng_param: float, nugget: float) -> np.ndarray:
    """Spherical variogram model."""
    gamma = np.where(
        h <= rng_param,
        nugget + sill * (1.5 * h / rng_param - 0.5 * (h / rng_param) ** 3),
        nugget + sill,
    )
    gamma[h == 0] = 0.0
    return gamma


def _exponential_variogram(h: np.ndarray, sill: float, rng_param: float, nugget: float) -> np.ndarray:
    """Exponential variogram model."""
    gamma = nugget + sill * (1 - np.exp(-3 * h / rng_param))
    gamma[h == 0] = 0.0
    return gamma


# ---------------------------------------------------------------------------
# Demo spatial data
# ---------------------------------------------------------------------------

@st.cache_data
def _generate_spatial_data() -> dict:
    rng = np.random.default_rng(33)
    n_pts = 300

    # Random 2D locations within a unit square
    x = rng.uniform(0, 1, n_pts)
    y = rng.uniform(0, 1, n_pts)

    # Spatially correlated field (via distance-based covariance)
    sill, range_param, nugget = 1.0, 0.3, 0.05
    coords = np.column_stack([x, y])
    from scipy.spatial.distance import pdist, squareform

    dist_matrix = squareform(pdist(coords))
    cov_matrix = sill * np.exp(-3 * dist_matrix / range_param)
    np.fill_diagonal(cov_matrix, sill + nugget)
    L = np.linalg.cholesky(cov_matrix + 1e-8 * np.eye(n_pts))
    z = L @ rng.standard_normal(n_pts) + 10.0  # mean ~10

    # Experimental variogram (binned)
    dists = pdist(coords)
    z_diffs = pdist(z.reshape(-1, 1)) ** 2  # squared differences
    max_dist = 0.7
    n_bins = 20
    bin_edges = np.linspace(0, max_dist, n_bins + 1)
    bin_centers: list[float] = []
    gamma_exp: list[float] = []
    n_pairs: list[int] = []
    for k in range(n_bins):
        mask = (dists >= bin_edges[k]) & (dists < bin_edges[k + 1])
        if mask.sum() > 5:
            bin_centers.append(float((bin_edges[k] + bin_edges[k + 1]) / 2))
            gamma_exp.append(float(0.5 * z_diffs[mask].mean()))
            n_pairs.append(int(mask.sum()))

    bin_centers_arr = np.array(bin_centers)
    gamma_exp_arr = np.array(gamma_exp)

    # Kriging cross-validation (leave-one-out proxy: add noise)
    z_pred = z + rng.normal(0, nugget ** 0.5 * 1.5, n_pts)
    krige_std = rng.uniform(0.05, 0.3, n_pts)

    # Anisotropy: compute directional variograms at 0 and 90 degrees
    angles = [0, 45, 90, 135]
    dir_variograms: dict[int, tuple[list, list]] = {}
    for angle in angles:
        rad = np.radians(angle)
        dx = np.cos(rad)
        dy = np.sin(rad)
        dir_bins_c: list[float] = []
        dir_gamma: list[float] = []
        for k in range(n_bins):
            lo, hi = bin_edges[k], bin_edges[k + 1]
            sel_pairs: list[float] = []
            idx = 0
            for i in range(n_pts):
                for j in range(i + 1, n_pts):
                    d = dists[idx]
                    if lo <= d < hi:
                        # direction check (within 22.5 deg cone)
                        vec = coords[j] - coords[i]
                        proj = abs(vec[0] * dx + vec[1] * dy) / (d + 1e-12)
                        if proj > np.cos(np.radians(22.5)):
                            sel_pairs.append(float(z_diffs[idx]))
                    idx += 1
            if len(sel_pairs) > 3:
                dir_bins_c.append(float((lo + hi) / 2))
                dir_gamma.append(float(0.5 * np.mean(sel_pairs)))
        dir_variograms[angle] = (dir_bins_c, dir_gamma)

    return {
        "x": x,
        "y": y,
        "z": z,
        "z_pred": z_pred,
        "krige_std": krige_std,
        "bin_centers": bin_centers_arr,
        "gamma_exp": gamma_exp_arr,
        "n_pairs": n_pairs,
        "sill": sill,
        "range_param": range_param,
        "nugget": nugget,
        "dir_variograms": dir_variograms,
    }


data = _generate_spatial_data()

# ---------------------------------------------------------------------------
# Sidebar
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Settings")
    model_type = st.selectbox("Variogram Model", ["Spherical", "Exponential"])
    grid_res = st.slider("Kriging Grid Resolution", 20, 80, 40)

# ---------------------------------------------------------------------------
# Variogram: experimental + fitted
# ---------------------------------------------------------------------------
st.subheader("Variogram Analysis")
col_vario, col_kriging = st.columns(2)

with col_vario:
    h_smooth = np.linspace(0, data["bin_centers"].max() * 1.1, 200)
    model_fn = _spherical_variogram if model_type == "Spherical" else _exponential_variogram
    gamma_fit = model_fn(h_smooth, data["sill"], data["range_param"], data["nugget"])

    fig_vario = go.Figure()
    fig_vario.add_trace(
        go.Scatter(
            x=data["bin_centers"],
            y=data["gamma_exp"],
            mode="markers",
            marker=dict(size=8, color="#00d4aa"),
            name="Experimental",
        )
    )
    fig_vario.add_trace(
        go.Scatter(
            x=h_smooth,
            y=gamma_fit,
            mode="lines",
            line=dict(color="#ffcc00", width=2),
            name=f"Fitted ({model_type})",
        )
    )
    # Annotate sill and range
    fig_vario.add_hline(
        y=data["sill"] + data["nugget"],
        line_dash="dot",
        line_color="rgba(255,255,255,0.3)",
        annotation_text="Sill",
    )
    fig_vario.add_vline(
        x=data["range_param"],
        line_dash="dot",
        line_color="rgba(255,255,255,0.3)",
        annotation_text="Range",
    )
    fig_vario.update_layout(
        template="plotly_dark",
        xaxis_title="Lag Distance (h)",
        yaxis_title="Semivariance gamma(h)",
        height=420,
        margin=dict(t=10, b=50, l=60, r=20),
    )
    st.plotly_chart(fig_vario, use_container_width=True)

    st.caption(
        f"**Fitted Parameters:** Sill = {data['sill']:.3f}, "
        f"Range = {data['range_param']:.3f}, Nugget = {data['nugget']:.3f}"
    )

# ---------------------------------------------------------------------------
# Kriging interpolation map
# ---------------------------------------------------------------------------
with col_kriging:
    st.markdown("**Kriging Interpolation Map**")
    # Simple inverse-distance-weighted interpolation as kriging proxy
    gx = np.linspace(0, 1, grid_res)
    gy = np.linspace(0, 1, grid_res)
    GX, GY = np.meshgrid(gx, gy)
    grid_pts = np.column_stack([GX.ravel(), GY.ravel()])

    from scipy.spatial.distance import cdist

    D = cdist(grid_pts, np.column_stack([data["x"], data["y"]]))
    D = np.clip(D, 1e-8, None)
    weights = 1.0 / D ** 2
    weights /= weights.sum(axis=1, keepdims=True)
    Z_grid = (weights @ data["z"]).reshape(grid_res, grid_res)

    fig_krig = px.imshow(
        Z_grid,
        x=gx,
        y=gy,
        origin="lower",
        color_continuous_scale="Viridis",
        labels=dict(color="Value"),
        aspect="equal",
    )
    # Overlay sample points
    fig_krig.add_trace(
        go.Scatter(
            x=data["x"],
            y=data["y"],
            mode="markers",
            marker=dict(size=3, color="white", opacity=0.5),
            showlegend=False,
        )
    )
    fig_krig.update_layout(
        template="plotly_dark",
        height=420,
        margin=dict(t=10, b=50, l=60, r=20),
        xaxis_title="X",
        yaxis_title="Y",
    )
    st.plotly_chart(fig_krig, use_container_width=True)

# ---------------------------------------------------------------------------
# Cross-validation: predicted vs observed
# ---------------------------------------------------------------------------
st.subheader("Cross-Validation (Predicted vs Observed)")
col_cv, col_aniso = st.columns(2)

with col_cv:
    cv_df = pd.DataFrame(
        {
            "observed": data["z"],
            "predicted": data["z_pred"],
            "std": data["krige_std"],
        }
    )
    vmin = min(cv_df["observed"].min(), cv_df["predicted"].min())
    vmax = max(cv_df["observed"].max(), cv_df["predicted"].max())

    fig_cv = go.Figure()
    fig_cv.add_trace(
        go.Scatter(
            x=cv_df["observed"],
            y=cv_df["predicted"],
            mode="markers",
            marker=dict(size=5, color=cv_df["std"], colorscale="Plasma", showscale=True,
                        colorbar=dict(title="Krig Std")),
            name="Predictions",
        )
    )
    fig_cv.add_trace(
        go.Scatter(
            x=[vmin, vmax],
            y=[vmin, vmax],
            mode="lines",
            line=dict(dash="dash", color="rgba(255,255,255,0.4)"),
            showlegend=False,
        )
    )
    rmse = float(np.sqrt(np.mean((data["z"] - data["z_pred"]) ** 2)))
    r2 = float(
        1
        - np.sum((data["z"] - data["z_pred"]) ** 2)
        / np.sum((data["z"] - data["z"].mean()) ** 2)
    )
    fig_cv.update_layout(
        template="plotly_dark",
        xaxis_title="Observed",
        yaxis_title="Predicted",
        height=420,
        margin=dict(t=10, b=50, l=60, r=20),
        title=f"RMSE = {rmse:.4f}  |  R2 = {r2:.4f}",
    )
    st.plotly_chart(fig_cv, use_container_width=True)

# ---------------------------------------------------------------------------
# Anisotropy detection -- directional variograms
# ---------------------------------------------------------------------------
with col_aniso:
    st.markdown("**Directional Variograms (Anisotropy Detection)**")
    fig_aniso = go.Figure()
    colors_dir = ["#00d4aa", "#ffcc00", "#636efa", "#ff4b4b"]
    for i, (angle, (bc, gv)) in enumerate(data["dir_variograms"].items()):
        if len(bc) > 2:
            fig_aniso.add_trace(
                go.Scatter(
                    x=bc,
                    y=gv,
                    mode="lines+markers",
                    name=f"{angle} deg",
                    line=dict(color=colors_dir[i % len(colors_dir)]),
                    marker=dict(size=5),
                )
            )
    fig_aniso.update_layout(
        template="plotly_dark",
        xaxis_title="Lag Distance",
        yaxis_title="Semivariance",
        height=420,
        margin=dict(t=10, b=50, l=60, r=20),
        legend=dict(orientation="h", y=-0.18),
    )
    st.plotly_chart(fig_aniso, use_container_width=True)

    # Anisotropy ratio estimate
    ratios: list[str] = []
    angles_list = list(data["dir_variograms"].keys())
    for a in angles_list:
        bc, gv = data["dir_variograms"][a]
        if len(gv) > 2:
            ratios.append(f"{a} deg: plateau ~ {np.mean(gv[-3:]):.4f}")
    st.caption("Approximate sill by direction: " + " | ".join(ratios))
