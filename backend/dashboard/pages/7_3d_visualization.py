"""
Page 7 -- 3D Field Visualization
==================================
PyVista integration via stpyvista for pressure, displacement,
and von Mises fields with timestep slider, slice planes,
isosurfaces, and colormap selection.
"""

from __future__ import annotations

import numpy as np
import streamlit as st

st.set_page_config(page_title="3D Visualization", layout="wide")
st.title("3D Field Visualization")

# ---------------------------------------------------------------------------
# Lazy imports -- pyvista needs a display or off-screen backend
# ---------------------------------------------------------------------------
try:
    import pyvista as pv
    from stpyvista import stpyvista

    pv.start_xvfb()  # no-op on Windows, needed in Docker/Linux
    PYVISTA_AVAILABLE = True
except Exception:
    PYVISTA_AVAILABLE = False

# ---------------------------------------------------------------------------
# Sidebar controls
# ---------------------------------------------------------------------------
FIELD_OPTIONS = ["pressure", "displacement_magnitude", "von_mises"]
COLORMAP_OPTIONS = ["viridis", "plasma", "coolwarm", "jet", "turbo", "inferno"]

with st.sidebar:
    st.header("Visualization Controls")
    sel_field = st.selectbox("Field", FIELD_OPTIONS, index=0)
    sel_cmap = st.selectbox("Colormap", COLORMAP_OPTIONS, index=0)
    n_timesteps = st.slider("Total Timesteps", 5, 50, 20)
    sel_step = st.slider("Timestep", 0, n_timesteps - 1, 0)

    st.divider()
    st.subheader("Slice Planes")
    show_xy = st.checkbox("XY Slice", value=True)
    xy_pos = st.slider("XY Position (Z)", 0.0, 1.0, 0.5, 0.05) if show_xy else 0.5
    show_xz = st.checkbox("XZ Slice", value=False)
    xz_pos = st.slider("XZ Position (Y)", 0.0, 1.0, 0.5, 0.05) if show_xz else 0.5
    show_yz = st.checkbox("YZ Slice", value=False)
    yz_pos = st.slider("YZ Position (X)", 0.0, 1.0, 0.5, 0.05) if show_yz else 0.5

    st.divider()
    st.subheader("Isosurface")
    show_iso = st.checkbox("Show Isosurface", value=False)
    iso_value = st.slider("Isosurface Value (%)", 10, 90, 50) if show_iso else 50

# ---------------------------------------------------------------------------
# Generate a synthetic 3D field on a structured grid
# ---------------------------------------------------------------------------

@st.cache_data
def _generate_field(field_name: str, timestep: int, n_steps: int) -> dict:
    """Create a synthetic 3D scalar field for demonstration.

    Returns dict with keys: values (flat array), dims (nx,ny,nz), spacing.
    """
    rng = np.random.default_rng(timestep * 7 + hash(field_name) % 1000)
    nx, ny, nz = 30, 30, 15
    x = np.linspace(0, 1, nx)
    y = np.linspace(0, 1, ny)
    z = np.linspace(0, 1, nz)
    X, Y, Z = np.meshgrid(x, y, z, indexing="ij")

    frac = timestep / max(n_steps - 1, 1)

    if field_name == "pressure":
        # Radial pressure dissipation from centre
        r = np.sqrt((X - 0.5) ** 2 + (Y - 0.5) ** 2 + (Z - 0.5) ** 2)
        values = 10e6 * np.exp(-r / (0.2 + 0.5 * frac)) * (1 - 0.6 * frac)
    elif field_name == "displacement_magnitude":
        # Grows from bottom
        values = 0.01 * frac * (1 - Z) * (1 + 0.3 * np.sin(3 * np.pi * X) * np.cos(3 * np.pi * Y))
    else:  # von_mises
        values = 5e6 * np.exp(-((X - 0.5) ** 2 + (Y - 0.5) ** 2) / 0.08) * (1 - 0.4 * frac)
        values += rng.normal(0, 1e5, values.shape)

    values += rng.normal(0, values.std() * 0.02, values.shape)
    return {
        "values": values.flatten(order="F"),
        "dims": (nx, ny, nz),
        "spacing": (1.0 / (nx - 1), 1.0 / (ny - 1), 1.0 / (nz - 1)),
    }


field_data = _generate_field(sel_field, sel_step, n_timesteps)

# ---------------------------------------------------------------------------
# Build PyVista mesh and render
# ---------------------------------------------------------------------------
if PYVISTA_AVAILABLE:
    nx, ny, nz = field_data["dims"]
    grid = pv.ImageData(dimensions=(nx, ny, nz), spacing=field_data["spacing"])
    grid[sel_field] = field_data["values"]
    grid.set_active_scalars(sel_field)

    plotter = pv.Plotter(window_size=(900, 600), off_screen=True)
    plotter.set_background("#0e1117")

    # Slice planes
    if show_xy:
        slc = grid.slice(normal="z", origin=(0, 0, xy_pos))
        plotter.add_mesh(slc, cmap=sel_cmap, show_edges=False, opacity=0.9)
    if show_xz:
        slc = grid.slice(normal="y", origin=(0, xz_pos, 0))
        plotter.add_mesh(slc, cmap=sel_cmap, show_edges=False, opacity=0.9)
    if show_yz:
        slc = grid.slice(normal="x", origin=(yz_pos, 0, 0))
        plotter.add_mesh(slc, cmap=sel_cmap, show_edges=False, opacity=0.9)

    # Isosurface
    if show_iso:
        vmin, vmax = grid[sel_field].min(), grid[sel_field].max()
        iso_val = vmin + (vmax - vmin) * iso_value / 100.0
        try:
            iso = grid.contour([iso_val], scalars=sel_field)
            if iso.n_points > 0:
                plotter.add_mesh(iso, cmap=sel_cmap, opacity=0.5, show_edges=False)
        except Exception:
            pass

    # If no slices and no iso, show volume outline + threshold
    if not (show_xy or show_xz or show_yz or show_iso):
        plotter.add_mesh(
            grid.outline(), color="white", line_width=1
        )
        plotter.add_mesh(grid, cmap=sel_cmap, opacity=0.3, show_edges=False)

    plotter.add_scalar_bar(
        title=sel_field.replace("_", " ").title(),
        title_font_size=14,
        label_font_size=12,
        color="white",
    )
    plotter.view_isometric()

    col_3d, col_info = st.columns([3, 1])
    with col_3d:
        stpyvista(plotter, key=f"pv_{sel_field}_{sel_step}")
    with col_info:
        vals = field_data["values"]
        st.metric("Min", f"{vals.min():.4e}")
        st.metric("Max", f"{vals.max():.4e}")
        st.metric("Mean", f"{vals.mean():.4e}")
        st.metric("Std", f"{vals.std():.4e}")
        st.caption(f"Grid: {nx} x {ny} x {nz}")
        st.caption(f"Timestep: {sel_step} / {n_timesteps - 1}")

else:
    # Fallback: Plotly 3D scatter of field values
    st.warning(
        "PyVista / stpyvista not available.  Showing Plotly 3D scatter fallback."
    )
    import plotly.graph_objects as go

    nx, ny, nz = field_data["dims"]
    x = np.linspace(0, 1, nx)
    y = np.linspace(0, 1, ny)
    z = np.linspace(0, 1, nz)
    X, Y, Z = np.meshgrid(x, y, z, indexing="ij")
    vals = field_data["values"]

    # Sub-sample for performance
    step = max(1, len(vals) // 3000)
    idx = np.arange(0, len(vals), step)

    fig = go.Figure(
        data=go.Scatter3d(
            x=X.flatten(order="F")[idx],
            y=Y.flatten(order="F")[idx],
            z=Z.flatten(order="F")[idx],
            mode="markers",
            marker=dict(
                size=3,
                color=vals[idx],
                colorscale=sel_cmap.capitalize(),
                opacity=0.6,
                colorbar=dict(title=sel_field.replace("_", " ").title()),
            ),
        )
    )
    fig.update_layout(
        template="plotly_dark",
        height=650,
        margin=dict(t=10, b=10, l=10, r=10),
        scene=dict(
            xaxis_title="X",
            yaxis_title="Y",
            zaxis_title="Z",
            aspectmode="data",
        ),
    )
    st.plotly_chart(fig, use_container_width=True)

    col_i1, col_i2, col_i3, col_i4 = st.columns(4)
    col_i1.metric("Min", f"{vals.min():.4e}")
    col_i2.metric("Max", f"{vals.max():.4e}")
    col_i3.metric("Mean", f"{vals.mean():.4e}")
    col_i4.metric("Std", f"{vals.std():.4e}")
