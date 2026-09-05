import math

import pytest

from solver.consolidation import constants, normalized, point, validate_fem_payload
from solver.material import PoroelasticMaterial


def test_loading_and_equilibrium_limits():
    c = constants(1e9, .25, 1e-14, 1., .2, .001)
    load, height = 1e6, 2.
    p, u, vm = point(c, load, height, .5, 0)
    assert p == c["gamma"]*load
    assert u == pytest.approx(height*.5/c["Kv"]*(load-c["alpha"]*p))
    assert vm == pytest.approx(2*c["G"]/c["Kv"]*abs(load-c["alpha"]*p))
    assert point(c, load, height, 0, 1)[0] == 0
    assert point(c, load, height, 1, 1)[1] == 0
    assert point(c, 0, height, .5, 1) == (0, 0, 0)


def test_early_diffusion_against_independent_error_function():
    T = 1e-7
    for z in (.00001, .0001, .001, .01):
        ratio, _ = normalized(z, T)
        assert ratio == pytest.approx(math.erf(z/(2*math.sqrt(T))), abs=2e-15)


def test_fem_rejects_unsupported_shapes_and_elements():
    with pytest.raises(ValueError, match="Structural"):
        validate_fem_payload({"structure":{"heightmap":{}}, "element_type":"tet10"})
    for element in ("tet4", "hex8"):
        with pytest.raises(ValueError, match="quadratic"):
            validate_fem_payload({"element_type":element})
    assert validate_fem_payload({"element_type":"hex27", "geometry":{
        "length":1, "width":2, "height":3}, "solver":{"element_size":.5}}) == [2,4,6]


def test_biot_modulus_override_is_not_silently_replaced_by_water():
    material=PoroelasticMaterial(1e9,.25,1e-14,1.,.2,.001,M_override=3e8)
    assert material.biot_modulus == 3e8
