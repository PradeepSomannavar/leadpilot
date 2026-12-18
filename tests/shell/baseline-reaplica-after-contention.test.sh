#!/usr/bin/env bash
# Proof of `reaplicar_baseline` (hostgator-setup-kit/_common.sh), with
# `docker` replaced by a double that returns psql output step by step.
#
#   bash tests/shell/baseline-reaplica-after-contention.test.sh
#
# The defect, measured on a real VPS in v1.27.3: update.sh re-applied the
# baseline with the app responding, two commands lost a `deadlock
# detected`, and one of them was `create policy` right after `drop policy`
# of the same policy. psql followed (it's the contract without
# ON_ERROR_STOP), the script warned and followed too, and `ai_knowledge_sources`
# was left without the reading policy until someone reworked the block by hand.
#
# What is under test:
#   1. dispute error in one pass → the file is applied AGAIN, and the verdict
#      is the one from the last pass (the one that remains on the database);
#   2. dispute that does not pass → gives up at the ceiling and returns the error, without "✓";
#   3. error that is not disputed (permission, data) → one pass: repeat
#      would give the same error later;
#   4. psql that does not reach the end of the file is NEVER read as success, even
#      when the connection lost message does not contain the word ERROR;
#   5. the usual benign noise does not trigger a single step;
#   6. an error list larger than the pipe buffer does not blind the function (pipefail);
#   7. connection that doesn't even open is also redone, and the verdict cites the cause,
#      not the psql hint line;
#   8. hostname that does not exist is NOT reset (it is configuration), and the failure
#      temporary DNS is;
#   9. listing a new pass puts the dispute line first, even behind
#      of many others, and says how many were left out.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

# ── `docker`'s test double ──────────────────────────── ────────────────────────────
# Each call that applies the baseline consumes the next pass of the script:
# `$ROTEIRO/passada.N` is what psql prints, `$ROTEIRO/saida.N` is the code with which
# it exits (0 when the file does not exist). Passing without a script comes out clean.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case " $* " in
  *" -f /b.sql "*)
    n=$(( $(cat "$ROTEIRO/n" 2>/dev/null || echo 0) + 1 ))
    printf '%s' "$n" > "$ROTEIRO/n"
    [ -f "$ROTEIRO/passada.$n" ] && cat "$ROTEIRO/passada.$n"
    exit "$(cat "$ROTEIRO/saida.$n" 2>/dev/null || echo 0)" ;;
esac
exit 0
STUB
chmod +x "$WORK/bin/docker"

printf 'select 1;\n' > "$WORK/baseline.sql"

# Psql outputs copied in real form (update-1.27.3.log from VPS, 2026-09-15).
BENIGNO='psql:/b.sql:1918: ERROR:  multiple primary keys for table "ai_agent_runs" are not allowed
psql:/b.sql:2554: ERROR:  relation "ai_invocations_org_created_idx" already exists'
DEADLOCK='psql:/b.sql:16766: ERROR:  deadlock detected
DETAIL:  Process 4121 waits for AccessExclusiveLock on relation 29187 of database 5; blocked by process 3987.
HINT:  See server log for query details.'

# roteiro <pass> <psql output> [exit code]
roteiro() {
  printf '%s\n' "$2" > "$ROTEIRO/passada.$1"
  [ $# -ge 3 ] && printf '%s' "$3" > "$ROTEIRO/saida.$1"
  return 0
}

novo_caso() {
  ROTEIRO="$WORK/roteiro.$1"
  rm -rf "$ROTEIRO"; mkdir -p "$ROTEIRO"
  : > "$WORK/docker.log"
}

# Run the function in a bash child, with `set -euo pipefail` that _common.sh
# calls in real scripts, and saves what the test reads: code, verdict, screen, log.
rodar() {
  bash -c '
    export PATH="$1/bin:$PATH" DOCKER_LOG="$1/docker.log" ROTEIRO="$2"
    export SUPABASE_DB_URL="postgresql://postgres:x@db.exemplo:5432/postgres"
    export BASELINE_ESPERA_S=0
    # O arquivo da rodada do banco ganha caminho fixo aqui: sem isto ele sai com
    # o PID do bash filho, e a prova não teria como ler o que o kit registrou.
    export RODADA_DO_BANCO_ARQUIVO="$1/rodada.txt"
    rm -f "$1/rodada.txt"
    source "$3/hostgator-setup-kit/_common.sh" >/dev/null 2>&1
    if reaplicar_baseline "$1/baseline.sql" "$1/apply.log"; then rc=0; else rc=1; fi
    printf "%s" "$rc" > "$1/rc"
    printf "%s" "${BASELINE_INESPERADO-<nunca definido>}" > "$1/inesperado"
    printf "%s" "${BASELINE_PASSADAS-<nunca definido>}" > "$1/passadas-declaradas"
    # O JSON que vai no corpo do `run_result` (é o que o `agent.sh` interpola).
    printf "%s" "$(ler_rodada_do_banco)" > "$1/rodada-json"
  ' _ "$WORK" "$ROTEIRO" "$RAIZ" > "$WORK/tela" 2>&1
}

rc()          { cat "$WORK/rc"; }
passadas()    { grep -c -- '-f /b.sql' "$WORK/docker.log"; }
inesperado()  { cat "$WORK/inesperado"; }
e_igual()     { [ "$1" = "$2" ]; }
declaradas()  { cat "$WORK/passadas-declaradas"; }
# Here-string, not `printf | grep -q`: the 6 case passes lists larger
# than the pipe buffer, and under pipefail the instrument itself would blind.
contem()      { grep -qiE -- "$2" <<<"$1"; }
nao_contem()  { ! grep -qiE -- "$2" <<<"$1"; }

echo "── 0. O dublê é o que a prova pensa que é"
# Positive control: without it, a function that never calls docker would give "uma
# passada só" for zero passes, and the 3 and 5 cases would be green measuring nothing.
novo_caso controle
roteiro 1 "$DEADLOCK"
PATH="$WORK/bin:$PATH" DOCKER_LOG="$WORK/docker.log" ROTEIRO="$ROTEIRO" \
  docker run --rm -i postgres:17-alpine psql x -q -f /b.sql > "$WORK/controle" 2>&1
check "uma chamada do psql consome a passada 1 do roteiro" grep -q "deadlock detected" "$WORK/controle"
check "e o log do dublê conta a chamada" e_igual "$(passadas)" 1

echo "── 1. Deadlock na 1ª passada, limpa na 2ª: aplica de novo e o veredito é o da 2ª"
novo_caso disputa-passa
roteiro 1 "$BENIGNO
$DEADLOCK"
roteiro 2 "$BENIGNO"
rodar
check "devolve sucesso" e_igual "$(rc)" 0
check "aplicou o arquivo duas vezes" e_igual "$(passadas)" 2
check "o veredito não carrega o deadlock da 1ª passada" e_igual "$(inesperado)" ""
check "a tela diz que está aplicando de novo, e que é seguro" grep -qF "applying again, it's safe (pass 2 of 3)" "$WORK/tela"
check "  e mostra O QUE não aplicou — o ✓ depois de uma disputa não é mudo" grep -q "psql:/b.sql:16766: ERROR:  deadlock detected" "$WORK/tela"
check "  sem repetir na tela o ruído benigno" nao_contem "$(cat "$WORK/tela")" "multiple primary keys"
check "BASELINE_PASSADAS diz 2, para quem chama contar ao dono" e_igual "$(declaradas)" 2
check "o log guarda as DUAS passadas, com cabeçalho" e_igual "$(grep -c '^── passada ' "$WORK/apply.log")" 2
check "  e o deadlock da 1ª continua lá para quem investigar" grep -q "deadlock detected" "$WORK/apply.log"

echo "── 2. Disputa que não passa: desiste no teto e devolve o erro"
novo_caso disputa-persiste
roteiro 1 "$DEADLOCK"; roteiro 2 "$DEADLOCK"; roteiro 3 "$DEADLOCK"; roteiro 4 ""
rodar
check "devolve falha" e_igual "$(rc)" 1
check "parou no teto de 3 passadas (não tentou a 4ª)" e_igual "$(passadas)" 3
check "o veredito traz o deadlock" contem "$(inesperado)" "deadlock detected"
check "BASELINE_PASSADAS diz 3" e_igual "$(declaradas)" 3

echo "── 3. Erro que não é de disputa: uma passada só"
novo_caso permissao
roteiro 1 'psql:/b.sql:88: ERROR:  permission denied for schema public'
roteiro 2 ""
rodar
check "devolve falha" e_igual "$(rc)" 1
check "não re-aplicou (repetir daria o mesmo erro)" e_igual "$(passadas)" 1
check "o veredito traz o erro de permissão" contem "$(inesperado)" "permission denied"

echo "── 4. psql que não chega ao fim do arquivo nunca é sucesso"
novo_caso conexao-cai
# Without the word ERROR on purpose: it is what isolates the reading of the exit code.
roteiro 1 'psql:/b.sql:9000: server closed the connection unexpectedly
	This probably means the server terminated abnormally
	before or while processing the request.
psql:/b.sql:9000: connection to server was lost' 2
roteiro 2 ""
rodar
check "conexão que cai no meio vira nova passada" e_igual "$(passadas)" 2
check "  e, limpa a 2ª, devolve sucesso" e_igual "$(rc)" 0

novo_caso conexao-cai-sempre
# The missing pair: without it, the "devolve sucesso" above would also turn green in
# a function that doesn't even read the exit code (it would return 0 on the 1st pass).
for n in 1 2 3; do
  roteiro "$n" 'psql:/b.sql:9000: server closed the connection unexpectedly
psql:/b.sql:9000: connection to server was lost' 2
done
rodar
check "conexão que cai em todas as passadas devolve falha" e_igual "$(rc)" 1
check "  depois das 3 passadas" e_igual "$(passadas)" 3

novo_caso docker-falha
roteiro 1 'Unable to find image postgres:17-alpine locally' 125
roteiro 2 ""
rodar
check "saída 125 sem mensagem reconhecível devolve falha" e_igual "$(rc)" 1
check "  sem nova passada (não é disputa)" e_igual "$(passadas)" 1
check "  e o veredito diz que não chegou ao fim, com o código" contem "$(inesperado)" "didn't reach the end of the file \(psql exited with code 125\)"

echo "── 5. Ruído benigno não é aviso nem motivo para aplicar de novo"
novo_caso benigno
roteiro 1 "$BENIGNO"
roteiro 2 "$DEADLOCK"
rodar
check "devolve sucesso" e_igual "$(rc)" 0
check "uma passada só" e_igual "$(passadas)" 1
check "veredito vazio" e_igual "$(inesperado)" ""
check "a tela não fala em aplicar de novo" nao_contem "$(cat "$WORK/tela")" "applying again"

echo "── 6. Lista de erros maior que o buffer do pipe (pipefail) não cega a função"
# An ownerless role generates thousands of "must be owner". With `printf | grep -q`, the
# grep found the deadlock on the 1st line and exited; printf took SIGPIPE and, under
# pipefail, the pipeline became a failure — the dispute was no longer recognized.
novo_caso lista-grande
GRANDE="$(printf '%s\n' "$DEADLOCK"; for i in $(seq 1 4000); do printf 'psql:/b.sql:%s: ERROR:  must be owner of table tabela_%s\n' "$i" "$i"; done)"
roteiro 1 "$GRANDE"
roteiro 2 ""
check "o roteiro é mesmo maior que o buffer de um pipe (64 KB)" test "$(wc -c < "$ROTEIRO/passada.1" | tr -d ' ')" -gt 65536
rodar
check "a disputa no topo de uma lista grande ainda é reconhecida (aplicou de novo)" e_igual "$(passadas)" 2
check "  e a 2ª passada limpa devolve sucesso" e_igual "$(rc)" 0

echo "── 7. Conexão que nem abre: nova passada, e o veredito cita a causa"
novo_caso conexao-recusada
# Actual psql output 17 with the server stopped (measured in 2026-09-16).
RECUSADA='psql: error: connection to server at "db.exemplo" (192.168.65.254), port 5432 failed: Connection refused
	Is the server running on that host and accepting TCP/IP connections?
connection to server at "db.exemplo" (fdc4:f303:9324::254), port 5432 failed: Network unreachable
	Is the server running on that host and accepting TCP/IP connections?'
roteiro 1 "$RECUSADA" 2
roteiro 2 ""
rodar
check "servidor que recusa a conexão vira nova passada" e_igual "$(passadas)" 2
check "  e, no ar na 2ª, devolve sucesso" e_igual "$(rc)" 0

novo_caso conexao-recusada-sempre
for n in 1 2 3; do roteiro "$n" "$RECUSADA" 2; done
rodar
check "recusada nas 3 passadas devolve falha" e_igual "$(rc)" 1
check "  o veredito cita a causa (Network unreachable)" contem "$(inesperado)" "didn't reach the end of the file \(psql exited with code 2\): connection to server .*Network unreachable"
check "  e não a linha de dica do psql" nao_contem "$(inesperado)" "Is the server running"

novo_caso conexao-recusada-ipv4
# Just IPv4, without the attempt IPv6 "Network unreachable" — which
# matches another term of the rule and hides the removal of "Connection refused".
roteiro 1 'psql: error: connection to server at "db.exemplo" (10.0.0.5), port 5432 failed: Connection refused
	Is the server running on that host and accepting TCP/IP connections?' 2
roteiro 2 ""
rodar
check "recusa só em IPv4 também vira nova passada" e_igual "$(passadas)" 2

echo "── 8. Nome de host: inexistente é configuração, falha temporária de DNS é conexão"
novo_caso host-inexistente
roteiro 1 'psql: error: could not translate host name "db.exemplo.errado" to address: Name or service not known' 2
roteiro 2 ""
rodar
check "host que não existe não é refeito (1 passada)" e_igual "$(passadas)" 1
check "  e devolve falha" e_igual "$(rc)" 1

# The case above (nonexistent host) isolates the new pattern in the rule:
# psql reports "could not translate host name" in BOTH failures, so the case below
# alone would pass with either pattern. Together they form a pair.
novo_caso dns-temporario
roteiro 1 'psql: error: could not translate host name "db.exemplo" to address: Temporary failure in name resolution' 2
roteiro 2 ""
rodar
check "falha temporária de DNS vira nova passada" e_igual "$(passadas)" 2
check "  e, resolvida, devolve sucesso" e_igual "$(rc)" 0

echo "── 9. A listagem põe a disputa primeiro e conta o que ficou de fora"
novo_caso listagem
LISTA="$(for i in $(seq 1 15); do printf 'psql:/b.sql:%s: ERROR:  must be owner of table tabela_%s\n' "$i" "$i"; done; printf '%s\n' 'psql:/b.sql:16766: ERROR:  deadlock detected')"
roteiro 1 "$LISTA"
roteiro 2 ""
rodar
check "a linha do deadlock aparece na tela mesmo sendo a 16ª" grep -q "psql:/b.sql:16766: ERROR:  deadlock detected" "$WORK/tela"
check "  e a listagem diz quantas ficaram de fora" grep -q "(e mais 6 linhas)" "$WORK/tela"

echo "── 10. A rodada do banco: o kit só registra o que FECHOU (é o que a frase da tela afirma)"
# What `agent.sh` sends to the route comes out of here, and the screen turns it
# into a sentence that says "…até a atualização do banco fechar". Round that did
# not close cannot record anything: before this fix, exhaustion recorded the SAME
# three numbers as success, and fatal error recorded a literal (unmeasured) `0 0 1`.
novo_caso rodada-fechou
roteiro 1 "$BENIGNO"
rodar
check "fechou de primeira: o arquivo diz sem disputa" grep -q '^disputa=0$' "$WORK/rodada.txt"
check "  zero retentativa" grep -q '^retentativas=0$' "$WORK/rodada.txt"
check "  fechou na passada 1" grep -q '^passada=1$' "$WORK/rodada.txt"
check "  e o que vai à rota já sai com os nomes PLANOS dela" e_igual "$(cat "$WORK/rodada-json")" '"database_lock_contention":false,"database_retries":0,"database_pass":1'

novo_caso rodada-com-disputa
roteiro 1 "$DEADLOCK"; roteiro 2 "$BENIGNO"
rodar
check "com disputa: diz que houve e em qual passada fechou" e_igual "$(cat "$WORK/rodada-json")" '"database_lock_contention":true,"database_retries":1,"database_pass":2'

novo_caso rodada-esgotou
roteiro 1 "$DEADLOCK"; roteiro 2 "$DEADLOCK"; roteiro 3 "$DEADLOCK"
rodar
# `passadas` is the positive control: the case is only valid if the
# round REALLY happened (past 3) and, even then, nothing was recorded.
check "esgotou depois de 3 passadas sem fechar o banco" e_igual "$(passadas)" 3
check "  e não registra nada: a frase da tela afirma fechamento" e_igual "$(cat "$WORK/rodada.txt" 2>/dev/null)" ""
check "  nada a mandar à rota também" e_igual "$(cat "$WORK/rodada-json")" ""

novo_caso rodada-erro-fatal
roteiro 1 'psql:/b.sql:88: ERROR:  permission denied for schema public'
rodar
check "erro que retentativa não cura: uma passada só" e_igual "$(passadas)" 1
check "  e silêncio — nada do antigo '0 0 1' literal" e_igual "$(cat "$WORK/rodada.txt" 2>/dev/null)" ""

if [ "$FAILS" -gt 0 ]; then printf '\n%d falha(s)\n' "$FAILS"; exit 1; fi
printf '\ntudo verde\n'
