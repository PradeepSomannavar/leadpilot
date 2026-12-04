#!/usr/bin/env bash
# Proof of `owner_id_by_email` in `_common.sh` — the email UUID
# resolution that underpins `reset-password.sh`, the only password recovery
# path for an installation without SMTP (the normal state of a self-host).
#
#   bash tests/shell/owner-id-por-email.test.sh
#
# ── The defect he has, measured against a real GoTrue ────────────
#
# The function asked for `?filter=email.eq.<email>` — PostgREST syntax.
# GoTrue does not speak this expression: it treats the ENTIRE string as a
# substring search term. No emails contain "email.eq.", so the reply was
# always empty. Measured in 2026-09-03, production project, existing email:
#
#   GET /auth/v1/admin/users?filter=email.eq.<existente>  → 200 {"users":[]}
#   GET /auth/v1/admin/users?filter=<existente>           → 200 {"users":[<ele>]}
#
# Consequence: `reset-password.sh` died with "Usuário não
# encontrado" for ALL emails. It was not intermittent; it never worked.
#
# ── And why marriage has to be EXACT ──────────────────────────────────
#
# Precisely because it is a substring, asking for `ana@empresa.com` also
# brings `mariana@empresa.com`. A blind `head -1` would return the other
# person's UUID in a function whose only consumer CHANGES PASSWORD.
# Measured in the same project: `?filter=gmail.com` returned 2 from 2 users.
#
# Nothing here touches the network: `curl` is a double that
# returns a canonical body of GoTrue and records the requested URL.
set -uo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../hostgator-setup-kit" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

ANA=11111111-1111-4111-8111-111111111111
MARIANA=22222222-2222-4222-8222-222222222222
ELIAS=33333333-3333-4333-8333-333333333333
VIZINHO=44444444-4444-4444-8444-444444444444

# ── curl test double ────────────────────────────────────────────────────────────
# Imitates the GoTrue: `filter` is SUBSTRING on the email. Returns users who
# match, in the order in which they are registered, with the same field format
# as the real GoTrue (id → aud → role → email). Register the URL in $WORK/url.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/curl" <<STUB
#!/usr/bin/env bash
url=""
for a in "\$@"; do case "\$a" in http*) url="\$a" ;; esac; done
printf '%s\n' "\$url" >> "$WORK/url"
[ "\${CURL_FALHA:-0}" = "1" ] && exit 22
termo="\${url#*filter=}"; termo="\${termo%%&*}"
[ "\${BUSCA_FROUXA:-0}" = "1" ] && termo=""
u() {  # u <uuid> <email>
  case "\$2" in
    *"\$termo"*) printf '{"id":"%s","aud":"authenticated","role":"authenticated","email":"%s"},' "\$1" "\$2" ;;
  esac
}
printf '{"users":['
# A ORDEM importa e é o miolo do caso: o GoTrue devolve por data de cadastro, e
# o \`head -1\` só erra quando o INTRUSO vem antes do alvo. Com o alvo em primeiro
# lugar, um casamento ingênuo acerta por sorte e o teste não vigia nada —
# medido: nesta ordem invertida a sabotagem passava verde.
u $MARIANA    "mariana@empresa.com"
u $ANA        "ana@empresa.com"
u $VIZINHO    "eliasXgervanno@empresa.com"
u $ELIAS      "elias.gervanno@empresa.com"
printf ']}'
STUB
chmod +x "$WORK/bin/curl"
PATH="$WORK/bin:$PATH"

# `_common.sh` runs with `set -e`; the subshell prevents a `exit` from it from
# dropping this file. The two environment variables are what the function reads.
resolve() {  # resolve <email> → uuid no stdout
  (
    NEXT_PUBLIC_SUPABASE_URL="https://exemplo.supabase.co" \
    SUPABASE_SERVICE_ROLE_KEY="chave-de-teste" \
    bash -c '. "$0"/_common.sh 2>/dev/null || true
             owner_id_by_email "$1"' "$KIT_DIR" "$1" 2>/dev/null
  )
}

printf '\n▶ a função resolve o usuário certo\n'

check "e-mail existente devolve o UUID dele" \
  test "$(resolve 'ana@empresa.com')" = "$ANA"

# The case that the blind `head -1` got wrong: `ana@` is a substring
# of `mariana@`, and Ana comes BEFORE in the list — so getting it right
# here doesn't prove anything alone. The case below is what proves it.
check "pedir mariana@ NÃO devolve o UUID da ana@ (substring)" \
  test "$(resolve 'mariana@empresa.com')" = "$MARIANA"

# ── Honest caveat about the case below ────────────────────────────────────
# In BRE, `.` matches any character, which is why the function escapes the
# email before assembling the pattern. However, with GoTrue REAL, this escape is
# never exercised: its search is for LITERAL substring, so `eliasXgervanno@`
# never enters a response to `elias.gervanno@` and there is nothing to confuse.
# Medi: with the faithful test doubles, removing the exhaust doesn't change anything.
#
# The case exists like this, and it's worth what it holds: a GoTrue that loosens the
# search (another field, another version) would return the neighbor, and then the escape
# is the only thing standing between changing the password and finding the wrong person.
# `BUSCA_FROUXA` simulates exactly this future. I do not claim that it detects a defect today.
check "com busca frouxa, o ponto do e-mail não vira coringa" \
  test "$(BUSCA_FROUXA=1 resolve 'elias.gervanno@empresa.com')" = "$ELIAS"

printf '\n▶ a URL pedida (a causa raiz)\n'

: > "$WORK/url"; resolve 'ana@empresa.com' >/dev/null
check "a query NÃO usa 'email.eq.' (sintaxe PostgREST que o GoTrue não fala)" \
  bash -c '! grep -q "email\.eq\." "$1"' _ "$WORK/url"
check "a query manda o e-mail cru em filter=" \
  grep -q "filter=ana@empresa.com" "$WORK/url"

printf '\n▶ falha FECHADA (o consumidor troca senha; errar a pessoa é pior que não achar)\n'

check "e-mail inexistente devolve vazio" \
  test -z "$(resolve 'ninguem@empresa.com')"
check "curl falhando devolve vazio, sem derrubar quem chama" \
  test -z "$(CURL_FALHA=1 resolve 'ana@empresa.com')"

printf '\n▶ o call site (guardar a função não basta se ninguém a chama)\n'

check "reset-password.sh resolve o uid pela função" \
  grep -qE 'owner_id_by_email "\$EMAIL"' "$KIT_DIR/reset-password.sh"
check "reset-password.sh morre quando o uid vem vazio" \
  grep -qE '\[ -n "\$uid" \] \|\| die' "$KIT_DIR/reset-password.sh"

printf '\n\u25b6 o call site EXECUTADO (grep de linha nao e comportamento)\n'

# The two greps above prove that the lines EXIST. None proves that they
# RUN, and that was exactly where the residue lived: `_common.sh` runs under
# `set -euo pipefail` and the consumer resolves the UUID in an ASSIGNMENT —
# `uid="$(owner_id_by_email "$EMAIL")"`. The assignment status is the
# substitution, so a function that returns non-zero kills the script ON THE LINE
# PREVIOUS to `[ -n "$uid" ] || die`. And `grep` returns 1 precisely when it is not
# nobody matches — the only case in which the message has something to say.
#
# Measured in 2026-09-03 against the local GoTrue v2.188.1, non-existent
# email, these two real lines: rc=1 and NO output. The operator who
# misspelled a letter in the address would not see any warning, just the prompt back.
cat > "$WORK/callsite.sh" <<'CALLSITE'
. "$1"/_common.sh
uid="$(owner_id_by_email "$2")"
[ -n "$uid" ] || die "Usuario '$2' nao encontrado."
printf 'ACHOU %s\n' "$uid"
CALLSITE

callsite() {  # callsite <email> -> o que o operador ve (stdout + stderr)
  (
    NEXT_PUBLIC_SUPABASE_URL="https://exemplo.supabase.co" \
    SUPABASE_SERVICE_ROLE_KEY="chave-de-teste" COLOR=0 \
    bash "$WORK/callsite.sh" "$KIT_DIR" "$1" 2>&1
  )
}

check "o call site chega ao uid quando o e-mail existe" \
  test "$(callsite 'ana@empresa.com')" = "ACHOU $ANA"

# Residue storage. Without the `|| return 0` at the end of `owner_id_by_email`, this
# output is the string EMPTY — not the message.
check "e-mail inexistente: o operador VE 'nao encontrado' (o die e alcancavel)" \
  bash -c 'case "$1" in *"nao encontrado"*) exit 0 ;; *) exit 1 ;; esac' _ "$(callsite 'ninguem@empresa.com')"

printf '\n'
[ "$FAILS" -eq 0 ] && { printf '✓ owner-id-por-email: tudo verde\n'; exit 0; }
printf '✗ owner-id-por-email: %d falha(s)\n' "$FAILS"; exit 1
