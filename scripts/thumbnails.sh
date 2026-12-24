#!/bin/bash
# Pictures of the garage's cars in assets/thumbnails: scripts/thumbnails.sh [car...]. Needs Blender.
set -euo pipefail
cd "$(dirname "$0")/.."
list=$(mktemp)
node scripts/thumbnail-list.mjs "$@" > "$list"
mkdir -p assets/thumbnails
"${BLENDER:-blender}" -b --factory-startup -P scripts/render-thumbnails.py -- "$list" assets/car assets/thumbnails | grep -E 'PICTURE|Error|Traceback'
