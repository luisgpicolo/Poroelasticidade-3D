#!/usr/bin/env bash
# Runs one capture script inside the Playwright image (host network so it can
# reach the compose stack on localhost). playwright-core is installed once,
# outside the repo, at D:\Temp\poro3d-video\pw.
#
#   bash video/scripts/run.sh ui_s3a_home_dashboard.js
set -euo pipefail

SCRIPT="${1:?uso: run.sh <script.js>}"
REPO=/mnt/d/Projetos/Poroelasticidade-3D
WORK=/mnt/d/Temp/poro3d-video

docker run --rm --network host \
  -v "$REPO:/repo" \
  -v "$WORK/pw/node_modules:/node_modules" \
  -v "$WORK/frames:/frames" \
  -e NODE_PATH=/node_modules \
  -w /repo/video/scripts \
  mcr.microsoft.com/playwright:v1.49.0-noble \
  node "$SCRIPT"
