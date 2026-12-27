#!/usr/bin/env bash
# Read-only OCI queries. Can be sourced without starting Docker or networking.

plataforma_oci_do_host() { # <uname -m> -> linux/amd64 | linux/arm64
  case "${1:-}" in
    x86_64|amd64) printf '%s\n' linux/amd64 ;;
    aarch64|arm64) printf '%s\n' linux/arm64 ;;
    *) printf 'Unsupported architecture: %s\n' "${1:-unknown}" >&2; return 1 ;;
  esac
}

manifesto_tem_plataforma() { # <ref> <linux/platform>
  local ref="${1:-}" plataforma="${2:-}" bruto plataformas
  case "$plataforma" in
    linux/amd64|linux/arm64) ;;
    *) printf 'Invalid OCI platform: %s\n' "$plataforma" >&2; return 1 ;;
  esac
  [ -n "$ref" ] || { printf 'Image reference is empty\n' >&2; return 1; }
  if ! bruto="$(docker buildx imagetools inspect --raw "$ref" 2>/dev/null)"; then
    printf 'Registry unavailable or access denied for %s\n' "$ref" >&2
    return 1
  fi
  # Buildx already parses JSON from the registry. The raw probe only
  # distinguishes simple manifest index; we do not require jq on a clean VPS. The
  # platform comes from Buildx's own Go template, never grep over the JSON fields.
  if [ -z "$bruto" ] || ! grep -Eq '"schemaVersion"[[:space:]]*:[[:space:]]*2' <<<"$bruto" \
    || { ! grep -Fq '"manifests"' <<<"$bruto" && ! grep -Fq '"config"' <<<"$bruto"; }; then
    printf 'Invalid or empty OCI manifest for %s\n' "$ref" >&2
    return 1
  fi
  if grep -Fq '"manifests"' <<<"$bruto"; then
    if ! plataformas="$(docker buildx imagetools inspect \
      --format '{{range .Manifest.Manifests}}{{.Platform.OS}}/{{.Platform.Architecture}}{{println}}{{end}}' \
      "$ref" 2>/dev/null)"; then
      printf 'Registry unavailable while checking the OCI index for %s\n' "$ref" >&2
      return 1
    fi
  else
    # A simple image manifest does not declare a platform; it is in the config.
    # Buildx resolves the remote config and exposes the .Image.os/.architecture fields.
    if ! plataformas="$(docker buildx imagetools inspect --format '{{.Image.OS}}/{{.Image.Architecture}}' "$ref" 2>/dev/null)"; then
      printf 'Registry unavailable while checking the OCI configuration for %s\n' "$ref" >&2
      return 1
    fi
  fi
  grep -Fxq "$plataforma" <<<"$plataformas" && return 0
  printf 'Image %s does not support %s\n' "$ref" "$plataforma" >&2
  return 1
}
