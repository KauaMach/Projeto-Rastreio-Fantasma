#!/usr/bin/env bash
# Copia a lógica compartilhada (shared/*.js) para onde ela é usada:
#   supabase/functions/_shared/  (Edge Functions)   web/lib/  (app web)   mobile/src/shared/  (app Expo)
# A fonte única é shared/. Nunca edite as cópias.
#
#   tools/sync_shared.sh           copia
#   tools/sync_shared.sh --check   só confere (sai com erro se alguma cópia estiver desatualizada)
set -euo pipefail
cd "$(dirname "$0")/.."

FILES=(eta.js ingest-core.js view.js)
TARGETS=(supabase/functions/_shared web/lib mobile/src/shared)
CHECK=0; [[ "${1:-}" == "--check" ]] && CHECK=1
bad=0

for dir in "${TARGETS[@]}"; do
  mkdir -p "$dir"
  for f in "${FILES[@]}"; do
    expected=$(printf '// ⚠ CÓPIA de shared/%s, gerada por tools/sync_shared.sh. NÃO edite aqui: edite shared/%s.\n' "$f" "$f"; cat "shared/$f")
    if (( CHECK )); then
      if [[ ! -f "$dir/$f" ]] || [[ "$(cat "$dir/$f")" != "$expected" ]]; then
        echo "DESATUALIZADO: $dir/$f" >&2; bad=1
      fi
    else
      printf '%s\n' "$expected" > "$dir/$f"
    fi
  done
done

if (( CHECK )); then
  (( bad )) && { echo "Rode: tools/sync_shared.sh" >&2; exit 1; }
  echo "cópias em dia"
else
  echo "shared/ copiado para: ${TARGETS[*]}"
fi
