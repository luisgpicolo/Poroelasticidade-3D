# Sensibilidade ao passo de tempo: mesma malha de Terzaghi, 100, 200 e 400 passos
import json, sys
sys.path.insert(0, "/repo/backend")
from solver.benchmarks.run_terzaghi import run_case
from solver.presets import BEREA_SANDSTONE as M
R=[]
for nz in (16,32):
    for n in (100,200,400):
        c=run_case(M,nz,[0.05,0.1,0.3,0.7],n,1e6,1.0)
        R.append({"nz":nz,"passos":n,"l2_aggregate":c["l2_aggregate"],"l2_by_time":c["l2_by_time"],"wall_time_s":c["wall_time_s"]}); print(R[-1],flush=True)
json.dump(R,open('/out/sensibilidade_passo.json','w'),indent=1)
