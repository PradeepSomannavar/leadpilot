#!/usr/bin/env bash
# Emergência: redefine a senha de um usuário (ex: o dono se trancou pra fora).
# Não há reset por e-mail sem SMTP, então isto usa a admin API do Supabase.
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
