"""Unit tests for surrogate model training and prediction (GP/MLP/RF)."""

from __future__ import annotations

import numpy as np
import pytest

# Guard against import failures (numpy is required by the module)
try:
    from solver.surrogate_model import terzaghi_metrics, generate_training_data
    _HAS_SURROGATE = True
except (ImportError, SystemExit):
    _HAS_SURROGATE = False

pytestmark = pytest.mark.skipif(
    not _HAS_SURROGATE,
    reason="solver.surrogate_model not importable",
)


class TestTerzaghiMetrics:
    """Test the analytical Terzaghi metrics function used for training data."""

    def test_returns_three_values(self):
        d, p, t90 = terzaghi_metrics(
            k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25
        )
        assert isinstance(d, float)
        assert isinstance(p, float)
        assert isinstance(t90, float)

    def test_displacement_positive(self):
        d, _, _ = terzaghi_metrics(k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        assert d > 0, "Displacement should be positive for compressive loading"

    def test_pressure_non_negative(self):
        _, p, _ = terzaghi_metrics(k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        assert p >= 0, "Pressure should be non-negative"

    def test_t90_positive(self):
        _, _, t90 = terzaghi_metrics(k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        assert t90 > 0, "t90 should be positive"

    def test_higher_permeability_faster_consolidation(self):
        """Higher k => faster drainage => smaller t90."""
        _, _, t90_low = terzaghi_metrics(k=1e-16, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        _, _, t90_high = terzaghi_metrics(k=1e-12, E=1e9, alpha=1.0, phi=0.2, nu=0.25)
        assert t90_high < t90_low

    def test_stiffer_material_less_displacement(self):
        """Higher E => less displacement."""
        d_soft, _, _ = terzaghi_metrics(k=1e-14, E=1e8, alpha=1.0, phi=0.2, nu=0.25)
        d_stiff, _, _ = terzaghi_metrics(k=1e-14, E=1e10, alpha=1.0, phi=0.2, nu=0.25)
        assert d_stiff < d_soft

    def test_custom_loading_scales_displacement(self):
        d1, _, _ = terzaghi_metrics(
            k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25, P0=1e6
        )
        d2, _, _ = terzaghi_metrics(
            k=1e-14, E=1e9, alpha=1.0, phi=0.2, nu=0.25, P0=2e6
        )
        # Displacement should approximately double with doubled load
        assert d2 == pytest.approx(2.0 * d1, rel=0.01)


class TestGenerateTrainingData:
    """Test LHS training data generation."""

    def test_returns_correct_shapes(self):
        n = 20
        X, Y_d, Y_p, Y_t = generate_training_data(n_samples=n)
        assert X.shape == (n, 5)
        assert Y_d.shape == (n,)
        assert Y_p.shape == (n,)
        assert Y_t.shape == (n,)

    def test_all_values_finite(self):
        X, Y_d, Y_p, Y_t = generate_training_data(n_samples=20)
        assert np.all(np.isfinite(X)), "Input features contain non-finite values"
        assert np.all(np.isfinite(Y_d)), "Displacement targets contain non-finite values"
        assert np.all(np.isfinite(Y_p)), "Pressure targets contain non-finite values"
        # t90 may be large but should be finite for valid parameter ranges

    def test_parameters_within_expected_bounds(self):
        X, _, _, _ = generate_training_data(n_samples=50)
        # k: [1e-16, 1e-12]
        assert np.all(X[:, 0] >= 1e-16 * 0.99)
        assert np.all(X[:, 0] <= 1e-12 * 1.01)
        # E: [1e8, 50e9]
        assert np.all(X[:, 1] >= 1e8 * 0.99)
        assert np.all(X[:, 1] <= 50e9 * 1.01)
        # alpha: [0.3, 1.0]
        assert np.all(X[:, 2] >= 0.29)
        assert np.all(X[:, 2] <= 1.01)
        # phi: [0.05, 0.45]
        assert np.all(X[:, 3] >= 0.049)
        assert np.all(X[:, 3] <= 0.451)
        # nu: [0.1, 0.35]
        assert np.all(X[:, 4] >= 0.099)
        assert np.all(X[:, 4] <= 0.351)


class TestSurrogateTraining:
    """Test that sklearn models can be trained on generated data."""

    @pytest.fixture(scope="class")
    def training_data(self):
        return generate_training_data(n_samples=50)

    def test_random_forest_trains_and_predicts(self, training_data):
        try:
            from sklearn.ensemble import RandomForestRegressor
        except ImportError:
            pytest.skip("scikit-learn not installed")

        X, Y_d, _, _ = training_data
        rf = RandomForestRegressor(n_estimators=10, random_state=42)
        rf.fit(X, Y_d)
        preds = rf.predict(X[:5])
        assert preds.shape == (5,)
        assert np.all(np.isfinite(preds))

    def test_mlp_trains_and_predicts(self, training_data):
        try:
            from sklearn.neural_network import MLPRegressor
            from sklearn.preprocessing import StandardScaler
        except ImportError:
            pytest.skip("scikit-learn not installed")

        X, Y_d, _, _ = training_data
        scaler = StandardScaler()
        X_s = scaler.fit_transform(X)

        mlp = MLPRegressor(
            hidden_layer_sizes=(32, 16),
            max_iter=200,
            random_state=42,
        )
        mlp.fit(X_s, Y_d)
        preds = mlp.predict(X_s[:5])
        assert preds.shape == (5,)
        assert np.all(np.isfinite(preds))

    def test_gaussian_process_trains_and_predicts(self, training_data):
        try:
            from sklearn.gaussian_process import GaussianProcessRegressor
            from sklearn.preprocessing import StandardScaler
        except ImportError:
            pytest.skip("scikit-learn not installed")

        X, Y_d, _, _ = training_data
        scaler = StandardScaler()
        X_s = scaler.fit_transform(X[:30])  # GP with smaller dataset

        gp = GaussianProcessRegressor(random_state=42, normalize_y=True)
        gp.fit(X_s, Y_d[:30])
        preds, stds = gp.predict(X_s[:5], return_std=True)
        assert preds.shape == (5,)
        assert stds.shape == (5,)
        assert np.all(stds >= 0), "GP std should be non-negative"
