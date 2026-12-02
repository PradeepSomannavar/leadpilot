#!/usr/bin/env bash
# Emergency: Remove MFA (TOTP) from a user who has lost their authenticator.
# Two-step verification is OPTIONAL: on the next login, the person enters with just
# the password and registers a new authenticator in Settings › Security if desired.
#
#   bash hostgator-setup-kit/reset-mfa.sh dono@empresa.com
source "$(dirname "$0")/_common.sh"
enter_project

EMAIL="${1:-}"
[ -n "$EMAIL" ] || die "Uso: reset-mfa.sh <email>"

c_ylw "Isto remove TODOS os fatores MFA de $EMAIL."
read -r -p "Confirm? (y/N) " a; resposta_sim "$a" || die "Canceled."

step "Removing MFA factors"
psql_run <<SQL
delete from auth.mfa_factors
where user_id = (select id from auth.users where email = '${EMAIL}');
SQL
c_grn "✓ MFA removed. $EMAIL signs in with the password only; they can add a new authenticator in Settings › Security if they want."
