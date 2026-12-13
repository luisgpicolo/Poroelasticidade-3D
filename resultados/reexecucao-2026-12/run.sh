#!/bin/bash
# warm-up (compila as formas) + 5 repeticoes completas, um processo, CPU limitada
set -u
export OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 MPLCONFIGDIR=/tmp/mpl
cd /repo/backend
python3 -c "import dolfinx,sys;print('dolfinx',dolfinx.__version__)"
run(){ # rep modo
  for c in terzaghi mandel cryer; do
    d=/out/$1/$c; mkdir -p $d
    if [ $c = terzaghi ]; then python3 -m solver.benchmarks.run_terzaghi $2 --output-dir $d > $d/log.txt 2>&1
    else python3 /repo/backend/solver/benchmarks/run_$c.py $2 --output-dir $d > $d/log.txt 2>&1; fi
    echo "$(date +%T) $1 $c exit=$?"; rm -rf $d/xdmf
  done; }
run aquecimento --full
for i in 1 2 3 4 5; do run rep$i --full; done
echo FIM
