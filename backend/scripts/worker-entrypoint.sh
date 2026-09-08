#!/bin/sh
set -eu

# A FEniCSx task already uses PETSc/OpenMP internally. One process is the
# conservative default for a small host; deployments can set these variables
# to match their CPU and memory budget.
exec celery -A src.simulation.adapters.celery_tasks:celery_app worker \
  --loglevel="${CELERY_WORKER_LOGLEVEL:-info}" \
  --concurrency="${CELERY_WORKER_CONCURRENCY:-1}" \
  --pool="${CELERY_WORKER_POOL:-prefork}"
