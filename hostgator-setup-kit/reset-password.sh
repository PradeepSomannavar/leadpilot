#!/usr/bin/env bash
# Emergency: resets a user's password (e.g. the owner locked himself out).
# There is no email reset without SMTP, so this uses Supabase's admin API.
#
#   bash hostgator-setup-kit/reset-password.sh dono@empresa.com
source "$(dirname "$0")/_common.sh"
enter_project

EMAIL="${1:-}"
[ -n "$EMAIL" ] || die "Uso: reset-password.sh <email>"

uid="$(owner_id_by_email "$EMAIL")"
[ -n "$uid" ] || die "User '$EMAIL' not found."

read -r -s -p "New password for $EMAIL: " pw; echo
[ -n "$pw" ] || die "Senha vazia."

step "Resetting password"
curl -fsS -X PUT "${NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users/${uid}" \
  -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"password\":\"${pw}\"}" >/dev/null \
  && c_grn "✓ password reset for $EMAIL" \
  || die "Failed to reset. Check the service_role key."
