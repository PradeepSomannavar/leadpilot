#!/usr/bin/env bash
# The kit's extension command PREPARES, not installs — and that's a fence, not a comment.
#
# The decision (DEC-007, choose 2) was that the command is a client of the same port that
# the screen uses. Measured in `lib/extensions/http.ts:41-93`, this port requires session
# with two-step verification, which a server-side script does not have. Giving him one would
# mean platform power behind a secret on file — the "segunda porta" that the ruling refused.
#
# The real risk is not today's script: it is tomorrow's. Someone in a hurry adds a `curl` to the
# installation route, or takes the `.env` service key and writes it to the database, and from there the
# audit starts recording the installation attributed to those who didn't do it. This file disproves that.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${RAIZ}/hostgator-setup-kit/extension.sh"
falhas=0

ok()   { echo "  ok   — $1"; }
erro() { echo "  FALHA — $1" >&2; falhas=$((falhas + 1)); }

echo "extension.sh — cerca e comportamento"

# ── A CERCA ─────────────────────────────────────────────────────────────────
for proibido in \
  '/api/v1/extensions/install' \
  '/api/v1/extensions/catalogs' \
  'SUPABASE_SERVICE_ROLE_KEY' \
  'INTERNAL_CRON_SECRET' \
  'psql'
do
  if grep -q "$proibido" "$SCRIPT"; then
    erro "o script passou a usar '$proibido' — instalar é pela tela, com 2 etapas e autoria"
  else
    ok "não usa '$proibido'"
  fi
done

# Positive probe control: if the grep is broken, everything above passes without measuring anything.
if grep -q 'catalogo.json' "$SCRIPT"; then
  ok "controle: a sonda enxerga texto que EXISTE no script"
else
  erro "controle falhou — o grep não achou 'catalogo.json', que existe; as checagens acima não valem"
fi

# ── COMPORTAMENTO ───────────────────────────────────────────────────────────
saida="$(mktemp)"; trap 'rm -f "$saida"' EXIT

if EXTENSOES_ORIGEM="https://origem.invalida.test" PROJECT_DIR="$(dirname "$saida")" \
   bash "$SCRIPT" listar >"$saida" 2>&1; then
  erro "origem inalcançável devolveu sucesso — falha de rede tem de falhar"
else
  ok "origem inalcançável devolve erro (e não sucesso silencioso)"
fi
grep -qF "I couldn't download the catalog from https://origem.invalida.test/catalogo.json" "$saida" \
  && ok "a mensagem diz o que houve, em português" \
  || erro "a mensagem de falha não explica nada a quem opera"

# FORM validation, exercised directly — without a network. The first version of
# this case called `baixar_para` with a local path and passed for the wrong
# reason: `curl` refuses the protocol before validation runs, so removing the
# entire validation from the script did NOT make this test red. Measured with sabotage.
eval "$(sed -n '/^catalogo_tem_forma()/,/^}/p' "$SCRIPT")"

bom="$(mktemp)"; echo '{"format_version":1,"origin":"https://x.test","revision":1,"entries":[]}' > "$bom"
ruim="$(mktemp)"; echo '{"qualquer":"coisa"}' > "$ruim"
vazio="$(mktemp)"; : > "$vazio"

catalogo_tem_forma "$bom"  && ok "catálogo com a forma certa é aceito" \
                           || erro "controle positivo falhou: um catálogo VÁLIDO foi recusado"
catalogo_tem_forma "$ruim" && erro "JSON sem forma de catálogo foi aceito" \
                           || ok "JSON sem forma de catálogo é recusado"
catalogo_tem_forma "$vazio" && erro "arquivo vazio foi aceito" \
                            || ok "arquivo vazio é recusado"
rm -f "$bom" "$ruim" "$vazio"

bash -n "$SCRIPT" && ok "sintaxe válida"

if [ "$falhas" -gt 0 ]; then echo "FALHOU: $falhas"; exit 1; fi
echo "tudo verde"
