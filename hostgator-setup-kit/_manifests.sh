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

preflight_imagens_crm() { # <tag> <linux/platform>; IMG_NS and ghcr_status come from _common.sh
  local tag="${1:-}" plataforma="${2:-}" img status ref
  [ -n "$tag" ] || { printf 'Image version is empty\n' >&2; return 1; }
  for img in deskcommcrm deskcomm-worker deskcomm-scheduler deskcomm-voice-agent; do
    ref="${IMG_NS}/${img}:${tag}"
    status="$(ghcr_status "$img" "$tag")"
    case "$status" in
      200) ;;
      404) printf 'Tag not found: %s (404)\n' "$ref" >&2; return 1 ;;
      403) printf 'Package is private or credentials are required: %s (403)\n' "$ref" >&2; return 1 ;;
      *) printf 'Registry unavailable for %s (HTTP %s)\n' "$ref" "$status" >&2; return 1 ;;
    esac
    manifesto_tem_plataforma "$ref" "$plataforma" || return 1
  done
}
