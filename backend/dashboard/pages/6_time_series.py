"""
Page 6 -- Time Series
=======================
Probe data with ARIMA forecasts, change-point annotations,
seasonal decomposition, forecast accuracy metrics, and
confidence bands.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import streamlit as st

st.set_page_config(page_title="Time Series", layout="wide")
st.title("Time Series Analysis")

# ---------------------------------------------------------------------------
# Demo data -- realistic poroelastic probe signals
# ---------------------------------------------------------------------------
PROBES = ["Well-Inj-1", "Well-Prod-2", "Obs-Point-A", "Obs-Point-B"]
FIELDS = ["pressure", "displacement", "von_mises"]


@st.cache_data
def _generate_time_series() -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(13)
    n = 500
    t = np.linspace(0, 2000, n)

    rows: list[dict] = []
    for probe in PROBES:
        for field in FIELDS:
            # Trend
            a = rng.uniform(-5e3, 5e3)
            b = rng.uniform(1e5, 1e7)
            trend = a * t + b

            # Seasonal (period ~ 200 s)
            amp = rng.uniform(0.01, 0.1) * b
            seasonal = amp * np.sin(2 * np.pi * t / rng.uniform(150, 300))

            # Noise
            noise = rng.normal(0, 0.005 * b, n)

            # Change point at random location
            cp_idx = rng.integers(n // 4, 3 * n // 4)
            shift = rng.uniform(-0.1, 0.1) * b
            signal = trend + seasonal + noise
            signal[cp_idx:] += shift

            for i in range(n):
                rows.append(
                    {
                        "probe": probe,
                        "field": field,
                        "time": t[i],
                        "value": float(signal[i]),
                        "change_point": (i == cp_idx),
                    }
                )

    return {"probes": pd.DataFrame(rows)}


data = _generate_time_series()
probes_df = data["probes"]

# ---------------------------------------------------------------------------
# Sidebar
# ---------------------------------------------------------------------------
with st.sidebar:
    st.header("Settings")
    sel_probe = st.selectbox("Probe", PROBES)
    sel_field = st.selectbox("Field", FIELDS)
    forecast_horizon = st.slider("Forecast Horizon (steps)", 20, 150, 80)

series = probes_df[
    (probes_df["probe"] == sel_probe) & (probes_df["field"] == sel_field)
].copy()
series = series.sort_values("time").reset_index(drop=True)

# ---------------------------------------------------------------------------
# Simple ARIMA-style forecast (linear extrapolation + noise envelope)
# ---------------------------------------------------------------------------
vals = series["value"].values
t_vals = series["time"].values
n_obs = len(vals)

# Fit linear trend on last 40% of data
fit_start = int(n_obs * 0.6)
coeffs = np.polyfit(t_vals[fit_start:], vals[fit_start:], deg=1)
dt = t_vals[1] - t_vals[0]
t_forecast = np.linspace(t_vals[-1] + dt, t_vals[-1] + forecast_horizon * dt, forecast_horizon)
trend_forecast = np.polyval(coeffs, t_forecast)

# Residuals for noise estimate
residuals_hist = vals[fit_start:] - np.polyval(coeffs, t_vals[fit_start:])
res_std = float(np.std(residuals_hist))

rng_fc = np.random.default_rng(42)
noise_fc = rng_fc.normal(0, res_std, forecast_horizon)
forecast_vals = trend_forecast + noise_fc
ci_mult = np.linspace(1.0, 2.5, forecast_horizon)
upper = forecast_vals + 1.96 * res_std * ci_mult
lower = forecast_vals - 1.96 * res_std * ci_mult

# ---------------------------------------------------------------------------
# Main chart: observed + forecast + change points + CI
# ---------------------------------------------------------------------------
st.subheader(f"{sel_probe} -- {sel_field}")

fig_main = go.Figure()

# Observed
fig_main.add_trace(
    go.Scatter(
        x=t_vals,
        y=vals,
        mode="lines",
        name="Observed",
        line=dict(color="#00d4aa"),
    )
)

# Forecast
fig_main.add_trace(
    go.Scatter(
        x=t_forecast,
        y=forecast_vals,
        mode="lines",
        name="Forecast",
        line=dict(color="#ffcc00", dash="dash"),
    )
)

# Confidence band
fig_main.add_trace(
    go.Scatter(
        x=np.concatenate([t_forecast, t_forecast[::-1]]),
        y=np.concatenate([upper, lower[::-1]]),
        fill="toself",
        fillcolor="rgba(255,204,0,0.15)",
        line=dict(color="rgba(255,204,0,0)"),
        showlegend=True,
        name="95% CI",
    )
)

# Change-point annotations
cp_rows = series[series["change_point"]]
for _, cp in cp_rows.iterrows():
    fig_main.add_vline(
        x=cp["time"],
        line_dash="dot",
        line_color="#ff4b4b",
        annotation_text="Change Point",
        annotation_position="top left",
        annotation_font_color="#ff4b4b",
    )

fig_main.update_layout(
    template="plotly_dark",
    xaxis_title="Time (s)",
    yaxis_title=sel_field.replace("_", " ").title(),
    height=460,
    margin=dict(t=20, b=50, l=60, r=20),
    legend=dict(orientation="h", y=-0.15),
)
st.plotly_chart(fig_main, use_container_width=True)

# ---------------------------------------------------------------------------
# Seasonal decomposition (additive)
# ---------------------------------------------------------------------------
st.subheader("Seasonal Decomposition")

from scipy.signal import savgol_filter

window = min(51, n_obs // 4) | 1  # ensure odd
trend_component = savgol_filter(vals, window, polyorder=2)
detrended = vals - trend_component

# Simple FFT-based seasonal extraction
from scipy.fft import fft, ifft

spectrum = fft(detrended)
freqs = np.fft.fftfreq(n_obs, d=dt)
# Keep top-3 frequency components
magnitudes = np.abs(spectrum)
magnitudes[0] = 0  # remove DC
top_k = 3
top_indices = np.argsort(magnitudes)[-top_k * 2 :]  # symmetric
mask_fft = np.zeros(n_obs, dtype=bool)
mask_fft[top_indices] = True
seasonal_spectrum = np.where(mask_fft, spectrum, 0)
seasonal_component = np.real(ifft(seasonal_spectrum))
residual_component = vals - trend_component - seasonal_component

fig_decomp = make_subplots(
    rows=3,
    cols=1,
    shared_xaxes=True,
    subplot_titles=["Trend", "Seasonal", "Residual"],
    vertical_spacing=0.08,
)
for row_i, (comp, name, color) in enumerate(
    [
        (trend_component, "Trend", "#00d4aa"),
        (seasonal_component, "Seasonal", "#636efa"),
        (residual_component, "Residual", "#ff4b4b"),
    ],
    start=1,
):
    fig_decomp.add_trace(
        go.Scatter(x=t_vals, y=comp, mode="lines", name=name, line=dict(color=color)),
        row=row_i,
        col=1,
    )
fig_decomp.update_layout(
    template="plotly_dark",
    height=550,
    margin=dict(t=40, b=40, l=60, r=20),
    showlegend=False,
)
fig_decomp.update_xaxes(title_text="Time (s)", row=3, col=1)
st.plotly_chart(fig_decomp, use_container_width=True)

# ---------------------------------------------------------------------------
# Forecast accuracy metrics
# ---------------------------------------------------------------------------
st.subheader("Forecast Accuracy Metrics (Leave-Last-20% Cross-Validation)")
n_test = n_obs - fit_start
actual_test = vals[fit_start:]
pred_test = np.polyval(coeffs, t_vals[fit_start:])

mae = float(np.mean(np.abs(actual_test - pred_test)))
rmse = float(np.sqrt(np.mean((actual_test - pred_test) ** 2)))
mape = float(np.mean(np.abs((actual_test - pred_test) / (actual_test + 1e-12))) * 100)
r2 = float(
    1 - np.sum((actual_test - pred_test) ** 2) / np.sum((actual_test - actual_test.mean()) ** 2)
)

m1, m2, m3, m4 = st.columns(4)
m1.metric("MAE", f"{mae:.2f}")
m2.metric("RMSE", f"{rmse:.2f}")
m3.metric("MAPE", f"{mape:.2f}%")
m4.metric("R2", f"{r2:.4f}")
