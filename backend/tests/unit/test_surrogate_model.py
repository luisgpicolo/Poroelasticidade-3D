"""Unit tests for surrogate model training and prediction (GP/MLP/RF)."""

from __future__ import annotations

import json

import numpy as np
import pytest

# Guard against import failures (numpy is required by the module)
try:
    from solver.surrogate_model import generate_training_data, terzaghi_metrics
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
        # Bounds match params.yaml training_data.parameter_ranges
        X, _, _, _ = generate_training_data(n_samples=50)
        # k: [1e-15, 1e-12]
        assert np.all(X[:, 0] >= 1e-15 * 0.99)
        assert np.all(X[:, 0] <= 1e-12 * 1.01)
        # E: [1e9, 5e10]
        assert np.all(X[:, 1] >= 1e9 * 0.99)
        assert np.all(X[:, 1] <= 5e10 * 1.01)
        # alpha: [0.5, 1.0]
        assert np.all(X[:, 2] >= 0.49)
        assert np.all(X[:, 2] <= 1.01)
        # phi: [0.05, 0.4]
        assert np.all(X[:, 3] >= 0.049)
        assert np.all(X[:, 3] <= 0.401)
        # nu: [0.1, 0.4]
        assert np.all(X[:, 4] >= 0.099)
        assert np.all(X[:, 4] <= 0.401)


class TestLoadDatasetFromDir:
    """Regression tests: DVC datasets store columns in the generator order
    (permeability, young_modulus, poisson_ratio, biot_coefficient, porosity)
    and must be permuted into FEATURE_NAMES order when loaded."""

    VALUES = {
        "permeability": 1e-14,
        "young_modulus": 2e9,
        "poisson_ratio": 0.3,
        "biot_coefficient": 0.8,
        "porosity": 0.2,
    }

    def _write_dataset(self, tmp_path, param_names, include_param_names=True):
        X = np.array([[self.VALUES[n] for n in param_names]], dtype=np.float64)
        np.save(tmp_path / "features.npy", X)
        np.save(tmp_path / "targets_displacement.npy", np.array([1.0]))
        np.save(tmp_path / "targets_pressure.npy", np.array([2.0]))
        np.save(tmp_path / "targets_consolidation.npy", np.array([3.0]))
        metadata = {"splits": {"train": [0], "validation": [], "test": []}}
        if include_param_names:
            metadata["param_names"] = param_names
        with open(tmp_path / "metadata.json", "w") as f:
            json.dump(metadata, f)

    def test_permutes_columns_using_metadata_param_names(self, tmp_path):
        from solver.surrogate_model import FEATURE_NAMES, load_dataset_from_dir

        generator_order = ["permeability", "young_modulus", "poisson_ratio",
                           "biot_coefficient", "porosity"]
        assert generator_order != FEATURE_NAMES
        self._write_dataset(tmp_path, generator_order)

        X, Y_disp, Y_pres, Y_t90, splits = load_dataset_from_dir(str(tmp_path))

        expected = [self.VALUES[n] for n in FEATURE_NAMES]
        assert X[0].tolist() == pytest.approx(expected)
        assert Y_disp[0] == 1.0
        assert Y_pres[0] == 2.0
        assert Y_t90[0] == 3.0
        assert splits == {"train": [0], "validation": [], "test": []}

    def test_permutes_columns_without_metadata_param_names(self, tmp_path):
        """Missing param_names must fall back to the generator order."""
        from solver.surrogate_model import (
            FEATURE_NAMES,
            GENERATOR_PARAM_NAMES,
            load_dataset_from_dir,
        )

        self._write_dataset(
            tmp_path, GENERATOR_PARAM_NAMES, include_param_names=False
        )

        X, *_ = load_dataset_from_dir(str(tmp_path))

        expected = [self.VALUES[n] for n in FEATURE_NAMES]
        assert X[0].tolist() == pytest.approx(expected)

    def test_identity_when_already_in_feature_order(self, tmp_path):
        from solver.surrogate_model import FEATURE_NAMES, load_dataset_from_dir

        self._write_dataset(tmp_path, list(FEATURE_NAMES))

        X, *_ = load_dataset_from_dir(str(tmp_path))

        expected = [self.VALUES[n] for n in FEATURE_NAMES]
        assert X[0].tolist() == pytest.approx(expected)


class TestSurrogateTraining:
    """Test that sklearn models can be trained on generated data."""

    # A class-scoped fixture must not be an instance method (removed in
    # pytest 10); the data does not depend on the test instance.
    @pytest.fixture(scope="class")
    @staticmethod
    def training_data():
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
