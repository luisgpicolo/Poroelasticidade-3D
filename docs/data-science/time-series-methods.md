# Time Series Methods Comparison

## Overview

The Poroelasticidade-3D platform uses time series analysis for two primary purposes:

1. **Consolidation forecasting**: Predicting future pore pressure dissipation and settlement from partial simulation or monitoring data
2. **Surrogate performance monitoring**: Detecting drift in surrogate model accuracy over time

This document compares three approaches: ARIMA (classical statistics), LSTM (deep learning), and Prophet (automated forecasting).

---

## Use Cases

### 1. Consolidation Curve Forecasting

Given partial consolidation data (pore pressure or settlement vs. time), predict the remaining curve to estimate:
- Time to 90% consolidation (t_90)
- Final settlement magnitude
- Whether Mandel-Cryer effect will occur (non-monotonic pressure)

### 2. Performance Metric Forecasting

Predict resource usage, queue depth, and simulation throughput trends for capacity planning.

### 3. Surrogate Drift Detection

Monitor surrogate model accuracy over time to detect when retraining is needed.

---

## Method Comparison

### ARIMA (AutoRegressive Integrated Moving Average)

**Best for**: Stationary or difference-stationary univariate time series with clear autocorrelation structure.

| Aspect | Details |
|--------|---------|
| **Model** | ARIMA(p, d, q) + seasonal SARIMA(P, D, Q, s) |
| **Implementation** | `statsmodels.tsa.arima.model.ARIMA` or `pmdarima.auto_arima` |
| **Strengths** | Interpretable parameters, well-understood theory, fast fitting, confidence intervals, works well with small datasets |
| **Weaknesses** | Assumes linearity, struggles with non-monotonic patterns (Mandel-Cryer), requires stationarity, univariate only |
| **Training data** | 50+ time points sufficient |
| **Inference speed** | < 1 ms |

```python
from pmdarima import auto_arima

# Fit auto ARIMA to consolidation pressure data
model = auto_arima(
    pressure_series,
    start_p=0, max_p=5,
    start_q=0, max_q=5,
    d=None,  # Auto-detect differencing order
    seasonal=False,
    stepwise=True,
    suppress_warnings=True,
)

# Forecast remaining consolidation
forecast, conf_int = model.predict(n_periods=100, return_conf_int=True)
```

**Applicability to poroelasticity**: ARIMA works well for monotonic consolidation (Terzaghi-type) where pressure decreases exponentially. It struggles with the Mandel-Cryer effect (non-monotonic pressure increase then decrease) because the initial pressure rise violates ARIMA's assumption of local trend continuation.

### LSTM (Long Short-Term Memory)

**Best for**: Complex, nonlinear temporal patterns with sufficient training data.

| Aspect | Details |
|--------|---------|
| **Model** | Bidirectional LSTM with attention, sequence-to-sequence |
| **Implementation** | PyTorch `nn.LSTM` |
| **Strengths** | Captures nonlinear dynamics (Mandel-Cryer), multivariate (joint pressure-displacement), learns from multiple simulation curves |
| **Weaknesses** | Requires large training dataset (hundreds of curves), risk of overfitting, no built-in uncertainty, longer training |
| **Training data** | 200+ complete consolidation curves for transfer learning |
| **Inference speed** | ~5 ms (GPU), ~50 ms (CPU) |

```python
class ConsolidationLSTM(nn.Module):
    def __init__(self, input_dim=2, hidden_dim=64, num_layers=2, output_dim=2):
        super().__init__()
        self.lstm = nn.LSTM(input_dim, hidden_dim, num_layers,
                           batch_first=True, bidirectional=True, dropout=0.2)
        self.attention = nn.MultiheadAttention(hidden_dim * 2, num_heads=4)
        self.fc = nn.Linear(hidden_dim * 2, output_dim)

    def forward(self, x, future_steps=100):
        # x: (batch, seq_len, features) -- observed consolidation data
        lstm_out, (h, c) = self.lstm(x)

        # Attention over observed sequence
        attn_out, _ = self.attention(lstm_out, lstm_out, lstm_out)

        # Autoregressive forecast
        predictions = []
        current = attn_out[:, -1:, :]
        for _ in range(future_steps):
            pred = self.fc(current)
            predictions.append(pred)
            # Feed prediction back
            current, (h, c) = self.lstm(pred, (h, c))
        return torch.cat(predictions, dim=1)
```

**Applicability to poroelasticity**: LSTM excels at capturing the Mandel-Cryer effect because it can learn non-monotonic temporal patterns from training data. When trained on a diverse set of consolidation curves (varying parameters), it generalizes to unseen parameter combinations.

### Prophet

**Best for**: Automated forecasting with seasonal patterns and holidays/events.

| Aspect | Details |
|--------|---------|
| **Model** | Additive/multiplicative decomposition: trend + seasonality + holidays |
| **Implementation** | `prophet.Prophet` |
| **Strengths** | Fully automated, handles missing data, built-in uncertainty, interpretable components, robust to outliers |
| **Weaknesses** | Designed for daily/hourly business data (not physics), seasonality assumption inappropriate for consolidation, limited customization |
| **Training data** | 100+ observations |
| **Inference speed** | ~10 ms |

```python
from prophet import Prophet
import pandas as pd

# Format consolidation data for Prophet
df = pd.DataFrame({
    'ds': time_points,  # Time stamps
    'y': pressure_values,  # Pore pressure
})

model = Prophet(
    growth='logistic',  # Bounded growth (pressure -> 0)
    seasonality_mode='additive',
    changepoint_prior_scale=0.5,
)
model.fit(df)

future = model.make_future_dataframe(periods=100, freq='H')
forecast = model.predict(future)
```

**Applicability to poroelasticity**: Prophet is the least suitable for consolidation curve forecasting. Its trend + seasonality decomposition does not match the physics of pore pressure dissipation. However, it works well for operational metrics (simulation throughput per day, API request patterns) where seasonal patterns exist.

---

## Comparison Matrix

| Criterion | ARIMA | LSTM | Prophet |
|-----------|-------|------|---------|
| Mandel-Cryer effect | Poor | Good | Poor |
| Monotonic consolidation | Good | Good | Fair |
| Small data (< 50 points) | Good | Poor | Fair |
| Uncertainty quantification | Good (CI) | Requires MC Dropout | Good (built-in) |
| Multivariate | No (VAR variant) | Yes | No |
| Training speed | Fast (seconds) | Slow (minutes-hours) | Fast (seconds) |
| Interpretability | High | Low | High |
| Physics compatibility | Moderate | High (data-driven) | Low |
| Operational metrics | Good | Overkill | Excellent |

---

## Recommended Strategy

```mermaid
flowchart TD
    Q1{What are you<br/>forecasting?}
    Q1 -->|Consolidation curve| Q2{Non-monotonic<br/>expected?}
    Q1 -->|Operational metrics| Prophet_Use[Prophet]
    Q1 -->|Surrogate drift| ARIMA_Use2[ARIMA + CUSUM]

    Q2 -->|Yes - Mandel/Cryer| Q3{Training data<br/>available?}
    Q2 -->|No - Terzaghi| ARIMA_Use[ARIMA]

    Q3 -->|> 200 curves| LSTM_Use[LSTM]
    Q3 -->|< 200 curves| ARIMA_Careful[ARIMA with<br/>careful differencing]
```

### Primary Recommendation

| Use Case | Method | Rationale |
|----------|--------|-----------|
| Terzaghi consolidation | ARIMA(1,1,1) | Exponential decay matches ARIMA well |
| Mandel-Cryer problems | LSTM | Non-monotonic patterns require nonlinear model |
| Quick engineering estimate | ARIMA with `auto_arima` | Fast, interpretable, sufficient accuracy |
| Daily simulation throughput | Prophet | Natural fit for business-type seasonal data |
| Surrogate accuracy monitoring | ARIMA + CUSUM | Change-point detection for drift |

---

## References

- Box, G.E.P. & Jenkins, G.M., "Time Series Analysis: Forecasting and Control" (1976)
- Hochreiter, S. & Schmidhuber, J., "Long Short-Term Memory" (1997)
- Taylor, S.J. & Letham, B., "Forecasting at Scale" (Prophet, 2018)
- Terzaghi, K., "Theoretical Soil Mechanics" (1943)
