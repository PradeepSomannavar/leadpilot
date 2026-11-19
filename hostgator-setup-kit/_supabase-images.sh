#!/usr/bin/env bash
# Extrai imagens da fonte oficial pinada, sem manter uma segunda lista manual.
# Pode ser sourceado sem efeitos; a consulta abaixo não lê .env da instalação.

preflight_supabase_da_ref() ( # <self-hosted/vX.Y.Z> <linux/platform>
  set -euo pipefail
  local ref="${1:-}" plataforma="${2:-}" url arquivo config imagens imagem
  if ! [[ "$ref" =~ ^self-hosted/v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    printf 'The Supabase reference must be pinned (self-hosted/vX.Y.Z): %s\n' "$ref" >&2
    return 1
  fi
  case "$plataforma" in linux/amd64|linux/arm64) ;; *) printf 'Invalid platform: %s\n' "$plataforma" >&2; return 1 ;; esac
  url="https://raw.githubusercontent.com/supabase/supabase/${ref}/docker/docker-compose.yml"
  arquivo="$(mktemp)" || return 1
  trap 'rm -f "$arquivo"' EXIT
  if ! curl -fsSL --max-time 30 "$url" -o "$arquivo" || [ ! -s "$arquivo" ]; then
    printf 'Could not read the official Compose file for %s. Nothing was installed.\n' "$ref" >&2
    return 1
  fi

  # `--env-file /dev/null` impede leitura acidental do .env da instalação.
  # Compose valida o YAML completo e resolve as imagens; o ambiente vazio
  # impede que segredos locais sejam interpolados ou apareçam nos avisos.
  if ! config="$(env -i PATH="$PATH" HOME="${HOME:-/root}" \
    docker compose --env-file /dev/null -f "$arquivo" config --format json 2>/dev/null)"; then
    printf 'The official Compose file for %s is invalid. Nothing was installed.\n' "$ref" >&2
    return 1
  fi
  if ! imagens="$(printf '%s' "$config" | jq -er '
    if (.services | type) != "object" or (.services | length) == 0 then error("sem serviços")
    elif ([.services[] | select((.image | type) != "string" or (.image | length) == 0)] | length) > 0 then error("serviço sem imagem")
    else (.services[] | .image) end
  ' 2>/dev/null)"; then
    printf 'The Compose file for %s has a service without an image or an invalid structure.\n' "$ref" >&2
    return 1
  fi
  while IFS= read -r imagem; do
    if ! [[ "$imagem" =~ ^[A-Za-z0-9._/-]+(:[A-Za-z0-9._-]+|@sha256:[0-9a-f]{64})$ ]] || [[ "$imagem" == *:latest ]]; then
      printf 'Invalid or mutable Supabase image reference: %s\n' "$imagem" >&2
      return 1
    fi
    if ! manifesto_tem_plataforma "$imagem" "$plataforma"; then
      printf 'Supabase image %s does not support %s. Nothing was installed.\n' "$imagem" "$plataforma" >&2
      return 1
    fi
  done <<< "$imagens"
)
