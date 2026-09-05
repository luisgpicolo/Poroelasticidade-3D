"""Execute a real DOLFINx verification; missing FEM dependencies are a failure."""
import json
import math
from pathlib import Path

import numpy as np

from solver.biot_solver import BiotSolver
from solver.fem_payload import build_fem_payload
from solver.material import PoroelasticMaterial


def verify(element, n, steps):
    mat=PoroelasticMaterial(E=1e9,nu=.25,k=1e-14,alpha=1.,phi=.2,mu_f=.001)
    # Independent benchmark equations; no production analytical-kernel import.
    G=mat.E/(2*(1+mat.nu))
    Kv=mat.E*(1-mat.nu)/((1+mat.nu)*(1-2*mat.nu))
    invM=mat.phi/mat.K_f+(mat.alpha-mat.phi)/mat.K_s
    cv=mat.k/(mat.mu_f*(invM+mat.alpha**2/Kv))
    gamma=mat.alpha/(Kv*invM+mat.alpha**2)
    load=1e6
    T=.2/cv
    solver=BiotSolver(dict(material=mat,geometry=dict(lx=1.,ly=1.,lz=1.),
        mesh=dict(element_type=element,n_elements=[1,1,n]),
        time=dict(T=T,num_steps=steps,dt=T/steps),loading=dict(P0=load)))
    records=solver.run_pipeline()
    assert len(records)==steps
    assert all(r["info"]["converged_reason"]>0 for r in records)
    residual=max(r["info"]["relative_residual"] for r in records)
    assert residual<1e-8, residual
    payload=build_fem_payload(solver,records,element)
    mesh=payload["mesh"]
    assert {len(c) for c in mesh["elements"]}=={10 if element=="tet10" else 27}
    assert len(mesh["vertices"])//3>len(solver.domain.geometry.x)
    assert len(mesh["time_steps"])==steps+1
    assert all(len(frame)==len(mesh["vertices"])//3 for field in mesh["fields"].values() for frame in field)
    probe=payload["probes"]["probe_lines"][0]
    z=np.asarray(probe["positions"])
    final=probe["timesteps"][-1]
    p_exact=np.zeros_like(z); integral=np.zeros_like(z)
    for i in range(300):
        M=(i+.5)*math.pi
        decay=math.exp(-M*M*.2)
        p_exact+=gamma*load*2/M*np.sin(M*z)*decay
        integral+=2/(M*M)*np.cos(M*z)*decay
    u_exact=(load*(1-z)-mat.alpha*gamma*load*integral)/Kv
    vm_exact=2*G/Kv*np.abs(load-mat.alpha*p_exact)
    errors={}
    for key,reference in (("pressure",p_exact),("displacement_z",u_exact),("von_mises",vm_exact)):
        actual=np.asarray(final[key])
        errors[key]=float(np.linalg.norm(actual-reference)/np.linalg.norm(reference))
        assert errors[key]<.015, (element,n,key,errors[key])
    assert abs(final["pressure"][0])<1e-7
    assert abs(final["displacement_z"][-1])<1e-10
    assert min(final["pressure"])>-1e-7, "Compression must generate positive pressure, without abs/sign matching"
    assert final["displacement_z"][0]>0
    return dict(element=element,nz=n,steps=steps,nodes=len(mesh["vertices"])//3,
                relative_residual=residual,relative_l2_errors=errors)

if __name__=="__main__":
    report=[]
    for element in ("tet10","hex27"):
        coarse=verify(element,12,100)
        fine=verify(element,24,400)
        for field in ("pressure","displacement_z"):
            assert fine["relative_l2_errors"][field]<coarse["relative_l2_errors"][field], (element,field)
        report.extend([coarse,fine])
    Path("fem-verification.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2))
    print("PASS: real FEM, signed fields, convergence, residuals and quadratic export")

