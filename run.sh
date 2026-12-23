#!/bin/sh
# Installs on the first run, then starts Fwoomp.
set -e
cd "$(dirname "$0")"
if [ ! -x .venv/bin/fwoomp ]; then
  python3 -m venv .venv
  .venv/bin/python -m pip install --quiet -e ".[desktop]"
fi
exec .venv/bin/fwoomp "$@"
