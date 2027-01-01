#!/usr/bin/env bash
# Source this file for C/C++/Go clients or to configure the current shell.
ARIA_BUNDLE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export ARIA_BUNDLE_ROOT
export ARIA_WORKER="$ARIA_BUNDLE_ROOT/runtime/worker.py"
if [[ "$(uname -s)" == Darwin ]]; then
  ARIA_EXT=.dylib
else
  ARIA_EXT=.so
fi
export ARIA_LIBRARY="$ARIA_BUNDLE_ROOT/lib/libaria$ARIA_EXT"
export ARIA_TINYASR_LIBRARY="$ARIA_BUNDLE_ROOT/lib/libtinyasr$ARIA_EXT"
export ARIA_TINYASR_VAD="$ARIA_BUNDLE_ROOT/models/silero_vad.onnx"
if [[ -f "$ARIA_BUNDLE_ROOT/models/en-fa.tzf" ]]; then
  export ARIA_TINYASR_MODEL="$ARIA_BUNDLE_ROOT/models/en-fa.tzf"
else
  export ARIA_TINYASR_MODEL="$ARIA_BUNDLE_ROOT/models/fr-de.tzf"
fi
if [[ -f "$ARIA_BUNDLE_ROOT/models/fr-de.tzf" ]]; then
  export ARIA_TINYASR_GERMAN_MODEL="$ARIA_BUNDLE_ROOT/models/fr-de.tzf"
else
  unset ARIA_TINYASR_GERMAN_MODEL
fi
unset ARIA_EXT
export ARIA_PYTHON="${ARIA_PYTHON:-python3}"
export PYTHONPATH="$ARIA_BUNDLE_ROOT/python${PYTHONPATH:+:$PYTHONPATH}"
export LD_LIBRARY_PATH="$ARIA_BUNDLE_ROOT/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export DYLD_LIBRARY_PATH="$ARIA_BUNDLE_ROOT/lib${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
