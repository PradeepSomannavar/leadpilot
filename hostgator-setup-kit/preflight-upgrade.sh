#!/usr/bin/env bash
# Pré-voo somente-leitura para uma instalação cuja cópia do update.sh é antiga.
# Execute a partir de um clone NOVO do mesmo fork, antes do updater antigo.
set -euo pipefail
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$KIT_DIR/_common.sh"

INSTALLATION=""; TARGET_TAG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --installation|--to)
      option="$1"; shift
      [ "$#" -gt 0 ] || { printf 'Missing value for %s\n' "$option" >&2; exit 2; }
      if [ "$option" = --installation ]; then INSTALLATION="$1"; else TARGET_TAG="$1"; fi ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
  shift
done

[ -n "$INSTALLATION" ] && [ -n "$TARGET_TAG" ] || {
  printf 'Usage: bash hostgator-setup-kit/preflight-upgrade.sh --installation <directory> --to vX.Y.Z\n' >&2
  exit 2
}
INSTALLATION="$(readlink -f -- "$INSTALLATION")" || exit 2
[ -d "$INSTALLATION" ] && [ -f "$INSTALLATION/docker-compose.prod.yml" ] && [ -f "$INSTALLATION/.env" ] || {
  printf 'Installation not found (Compose and .env files are required): %s\n' "$INSTALLATION" >&2
  exit 2
}

# load_env interpreta os valores como DADOS, não executa o .env. Fica num
# processo isolado e não imprime nem registra nenhuma credencial.
load_env "$INSTALLATION/.env"
PLATAFORMA="$(plataforma_oci_do_host "$(uname -m 2>/dev/null || true)")" || {
  printf 'No native image for this host; the preflight check cannot approve the update.\n' >&2
  exit 1
}
preflight_plataforma_atualizacao "$TARGET_TAG" "$PLATAFORMA" || {
  printf 'Update refused before any changes were made. Do not run the old updater for this target.\n' >&2
  exit 1
}
printf 'Preflight passed: %s supports %s in all four CRM images and in the selected WAHA image.\n' "$TARGET_TAG" "$PLATAFORMA"
printf 'No files, containers, or databases were changed. Run the existing updater with --to %s.\n' "$TARGET_TAG"
