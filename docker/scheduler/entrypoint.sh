#!/bin/sh
# deskcomm-scheduler entrypoint: writes crontab and hands PID 1 to crond.
#
# Why generate it at runtime instead of baking the file into the image:
# INTERNAL_SECRET only exists in the client's .env, and busybox crond does not
# expand variables within the cron line. So the expansion happens here, once, at start.
#
# What CHANGED regarding compose's inline `command:`: there is no longer
# `apk add --no-cache curl tzdata` at every start. curl and tzdata come
# in the picture. The client's cron no longer depends on the VPS having
# internet and the Alpine mirror being up at the time of a restart —
# which is precisely the moment when the machine is recovering from something.
set -eu

if [ -z "${INTERNAL_SECRET:-}" ]; then
  echo "scheduler: INTERNAL_SECRET vazio — os crons responderiam 401 em silêncio." >&2
  echo "scheduler: confira a chave no .env e suba de novo." >&2
  exit 1
fi

# Constant, not configuration: `app` is the name of the service on compose's
# internal network, and the scheduler doesn't talk to anything else. The first
# version of this read a `SCHEDULER_APP_ORIGIN` that compose never passed on and
# no template documented — decorative control, which is worse than no control at
# all: anyone who found it in the code would define it in `.env` and see no effect.
APP_ORIGIN="http://app:3000"

# minute|timeout|path — one line per cron. The path goes COMPLETE
# on purpose: the literal `api/v1/cron/<rota>` is the contract that
# tests/unit/cron-routes-scheduled.test.ts (and two others) read by
# grep — this test compares the list with the app/api/v1/cron
# directory, and the route created without scheduling fails the CI.
# The Google agenda has TWO cadences, and they are different on purpose.
#
# RENEWAL every 10 min: access_token of Google expires in approximately 1h,
# and the round only renews those who are less than 15 min away from
# expiration. Ten minutes leaves at least one tentative gap within the window
# — at 15 min, one tick late would already let the token expire. It's cheap:
# it only touches connections close to expiring, and empty rounds don't audit.
#
# SYNC every minute. An incomplete page leaves the next step immediately
# eligible in the database; this frequent cron drains paging without
# waiting 15 min per page. Calendars without work continue to be spaced out
# by the RPC itself, which schedules the next reading at 15 min after
# completion. Renewal remains every 10 min: it has another cost and another deadline.
#
# ⚠️ And the comment is HERE, outside the string: inside CRONS= it would not be
# a comment, it would be DATA — and prose backticks inside double quotes the
# shell EXECUTES. That's what broke the entrypoint on the first attempt on this line.
#
# RETURN TO ROTATION (issue #2985) follows the SAME cadence as its
# brother `handoff-devolucao`, 5 in 5 minutes, for the same reason: the
# minimum deadline is 5 min and a scan per minute would be 60 scans/h in
# the entire installation for a deadline that most leave in tens of minutes.
CRONS="
* * * * *|240|api/v1/cron/prospecting
* * * * *|25|api/v1/cron/agent-dispatcher
* * * * *|25|api/v1/cron/followup-flow-worker
* * * * *|45|api/v1/cron/event-log-drain
* * * * *|25|api/v1/cron/routing-worker
*/5 * * * *|25|api/v1/cron/recover-stuck-messages
*/5 * * * *|25|api/v1/cron/recover-stuck-calls
* * * * *|25|api/v1/cron/proposta-travada
* * * * *|45|api/v1/cron/webhook-replay
*/5 * * * *|25|api/v1/cron/storage-redaction?limit=50
*/5 * * * *|25|api/v1/cron/snooze-watcher
*/5 * * * *|60|api/v1/cron/handoff-devolucao
*/5 * * * *|60|api/v1/cron/rodizio-devolucao
# A FOTO GUARDADA SEM DESCRIÇÃO (MEDIA_VISION_WITHOUT_READER=defer). De 5 em 5
# minutos: é o prazo para um follow-up, um rascunho ou uma integração passar a ver
# a descrição da foto que chegou quando a empresa ainda não tinha quem a lesse.
# Barato: um índice parcial vazio na maioria das instalações.
*/5 * * * *|25|api/v1/cron/media-leitura-adiada
# A CAMPANHA. Minuto a minuto, e a rodada manda no máximo uma mensagem por
# número: é o cron que dá a cadência base, e o ritmo da campanha e do canal
# (channel_knobs + pacing_ledger) só sabem torná-la mais lenta.
* * * * *|45|api/v1/cron/campaign-worker
# Módulo opcional: não instalado, só lê a lista de módulos e sai, sem tocar nas tabelas dele.
* * * * *|55|api/v1/cron/cadencia-worker
* * * * *|50|api/v1/cron/mensagens-agendadas
*/5 * * * *|60|api/v1/cron/webhook-log-retention
# OAuth por contato dos servidores MCP do agente (migration 9095): revoga no
# terceiro o acesso cuja conversa encerrou (ou cujo contato foi anonimizado).
*/5 * * * *|60|api/v1/cron/mcp-oauth-revogacao
*/5 * * * *|45|api/v1/cron/channel-health
# A JANELA DE MANUTENÇÃO (#2388). Minuto a minuto porque o que ela decide é a
# borda de um horário ESCOLHIDO POR UMA PESSOA: perder a abertura ou a retomada
# por causa de uma varredura a cada 5 minutos seria o defeito inteiro. Barata:
# só lê as duas linhas vivas da agenda, e quem não tem janela não é escrito.
# Quando escreve, escreve pela MESMA peça da pausa manual — não existe estado
# paralelo.
* * * * *|25|api/v1/cron/channel-pause-scheduler
*/10 * * * *|60|api/v1/cron/contact-avatars
*/10 * * * *|60|api/v1/cron/agenda-google-refresh
* * * * *|90|api/v1/cron/agenda-google-sync
# A IDA. Cadência mais curta que a volta de propósito: quem marcou pela tela
# espera ver o compromisso no celular dele em minutos, e a ida é barata (só
# manda o que mudou). A volta é cara — varre calendário inteiro — e por isso
# roda a cada 15.
*/5 * * * *|60|api/v1/cron/agenda-google-push
# O LEMBRETE. A cada 5 minutos porque a antecedência é escolhida pelo dono no
# tipo de agendamento; uma varredura mais lenta transformaria avisar 30 minutos
# antes em avisar entre 30 e 45 minutos antes. Barato: só olha compromisso
# confirmado, futuro e ainda não avisado.
*/5 * * * *|45|api/v1/cron/agenda-reminder
# O LEMBRETE DE TAREFA. A cada 5 minutos porque a antecedência é escolhida
# pela PESSOA (15 min, 1 h que é o padrão, ou 1 dia): uma varredura mais lenta
# transformaria avisar 15 minutos antes em avisar até 20. Barato: só tarefa
# com prazo na janela, com responsável, e que ainda não virou item da Central.
*/5 * * * *|45|api/v1/cron/task-reminder
# A TAREFA QUE SE REPETE (#4595). De 10 em 10 minutos, e não de hora em hora: o
# que ela decide é a hora de PAREDE escolhida pela pessoa — toda segunda às 9h —,
# e uma varredura horária criaria a ocorrência entre as 9h e as 10h. Barato:
# um índice parcial sobre as séries, e quem não tem série não chega ao insert.
# Idempotente pelo índice único (recurrence_source_id, due_date) — duas rodadas
# juntas gravam uma ocorrência só.
*/10 * * * *|45|api/v1/cron/task-recurrence
*/15 * * * *|45|api/v1/cron/agenda-expira-pendentes
*/15 * * * *|60|api/v1/cron/risk-watcher
# O CASO PARADO. De hora em hora, e não a cada 5 minutos: o prazo é de 24h, e
# uma varredura mais frequente só gastaria consulta para descobrir o mesmo nada.
7 * * * *|60|api/v1/cron/case-stale-watcher
*/30 * * * *|60|api/v1/cron/contact-phones
# O NOME DA AGENDA. O webhook não traz o nome salvo no celular; esta varredura
# pergunta ao canal e preenche a ficha. Dez em dez minutos porque quem acabou
# de conectar o número está olhando a inbox agora. Lote de 5 e prazo de 45 s
# dentro da rota: o pior caso cabe nos 60 s com folga.
*/10 * * * *|60|api/v1/cron/contact-names
# O HISTÓRICO DO WHATSAPP (#999). A cada minuto: a importação anda em rodadas
# curtas (3 conversas OU 300 mensagens OU 20 chamadas ao canal) e quem pediu
# está olhando o andamento. Barato quando não há importação rodando: uma
# leitura e nada mais. A rota trava cada importação antes de rodar, então uma
# rodada lenta que passe do minuto não roda em dobro. O -m (60) fica acima do
# prazo da chamada (45 s, lib/channels/historico/prazo.ts) com folga para o
# banco; tests/unit/historico-cron.test.ts recusa se os dois se aproximarem.
* * * * *|60|api/v1/cron/historico-import
17 * * * *|60|api/v1/cron/contact-proposals-watcher
23 * * * *|60|api/v1/cron/followup-sem-agente
# O ANIVERSÁRIO. De hora em hora, e não uma vez ao dia, porque quem decide o
# momento é o relógio de parede de CADA organização: a rodada só age naquela
# cujo fuso marca a hora de parabenizar. Uma varredura diária em UTC felicitaria
# no dia errado metade do mundo e de madrugada boa parte do resto. Barato: quem
# não configurou a automação não chega a ser varrido.
7 * * * *|60|api/v1/cron/contact-birthdays
# O RESUMO DAS 7H DO AVISO DE AGENDAMENTO (0707). De dez em dez minutos pelo
# mesmo motivo do aniversário — a hora é a do relógio de CADA organização —, e
# mais curto porque a janela é 7h–10h: se o número estiver parado às 7h, o
# resumo sai assim que ele voltar. Quem não ligou o aviso não chega a ser varrido.
*/10 * * * *|60|api/v1/cron/agenda-resumo-do-dia
# A DATA DO FUNIL (#989). Mesma cadência e mesmo motivo do aniversário: de hora
# em hora, e quem decide o momento é o relógio de parede de CADA organização —
# a rodada só age naquela que marca a hora da varredura. Minuto diferente do
# aniversário para as duas não disputarem a mesma batida num self-host pequeno.
23 * * * *|60|api/v1/cron/lead-date-field-due
# #1540 — silêncio e etapa parada: gatilhos por TEMPO (ausência de evento), então
# rodam de hora em hora e a trava no event_log (regra:negócio:âncora) segura a
# repetição enquanto a âncora não mudar. Minuto 37, e não o 23 da data do funil:
# as duas varrem crm_leads e não devem disputar a mesma batida num self-host pequeno.
37 * * * *|60|api/v1/cron/lead-time-triggers
# A COBRANCA DOS SEUS CLIENTES. De hora em hora: a reativacao chega pelo aviso
# do provedor, em segundos, e a hora so pesa na regua, que conta em dias. Minuto
# 43, longe das outras varreduras horarias. Chave desligada: sai na hora.
43 * * * *|120|api/v1/cron/cobranca
# O canal mudo (doc 11, decisão B): varredura de banco, sem rede, com régua em
# DIAS. Diária e de madrugada porque o estado que ela lê muda em dias — de 5 em
# 5 minutos seriam 288 varreduras para nada, e o aviso chegaria na mesma hora.
50 5 * * *|60|api/v1/cron/canal-mudo-watcher
0 12 * * *|60|api/v1/cron/lgpd-sla-watcher
30 3 * * *|120|api/v1/cron/kb-conversations-batch
15 4 * * *|60|api/v1/cron/sync-model-catalog
40 4 * * *|120|api/v1/cron/data-retention
0 8 * * *|60|api/v1/cron/proposal-expiry
30 8 * * *|60|api/v1/cron/proposal-promised-not-created
0 6 * * 0|60|api/v1/cron/proposal-acceptance-rate
20 5 * * *|120|api/v1/cron/media-retention
# AS RECORRÊNCIAS. Uma vez ao dia é o bastante: o que ela gera é uma conta a
# pagar, e a diferença entre nascer às 5h ou às 17h não muda nada para quem paga.
# Barato: uma consulta por instalação, e quem não tem molde nenhum sai na hora.
50 5 * * *|60|api/v1/cron/recurring-entries
# O CATALOGO DA REVENDA. A revenda publica o estoque num feed JSON/CSV; este
# cron e o que faz o catalogo acompanhar sem ninguem clicar (issue #3587).
# De 2 em 2 horas: catalogo de loja muda no ritmo do estoque, preco errado por
# duas horas e recuperavel, e 96 buscas por dia no site da revenda seriam abuso
# sem ganho. Minuto 25, fora das outras varreduras. Sem fonte ativa, o portao
# catalogo_do_feed (lib/cron/piso-ocioso.ts) faz a batida sair antes de
# qualquer leitura no banco.
25 */2 * * *|120|api/v1/cron/catalog-feed-sync
"

# CRONTAB_PATH is the test injection point
# (tests/shell/scheduler-entrypoint.test.sh). Without it, this script would only be
# executable within a container — and the only new executable artifact of this
# delivery would be without any gate, which was exactly the finding of the adversarial review.
DESTINO="${CRONTAB_PATH:-/etc/crontabs/root}"

umask 077
# The secret goes in a FILE, never in the crontab line. Each line becomes a
# `/bin/sh -c` argument, and the process argument appears in the host's `ps`
# for any local user while the job runs — and curl lives until `-m`. curl
# reads the header with `-H @arquivo` (curl ≥ 7.55), the same pattern as the
# kit's `.env.cron-drain`. As a bonus, the value no longer passes through
# crond's sh: `$`, backticks and quotation marks in the secret no longer need
# any escape. CRON_AUTH_DIR is the test injection point, like CRONTAB_PATH below.
AUTH_DIR="${CRON_AUTH_DIR:-/run/deskcomm-cron}"
AUTH_FILE="$AUTH_DIR/header"
mkdir -p "$AUTH_DIR"
chmod 700 "$AUTH_DIR"
# With the umask 077 the file is born 600 from the first byte;
# chmod covers a file that already existed from a previous start.
printf 'Authorization: Bearer %s\n' "$INTERNAL_SECRET" > "$AUTH_FILE"
chmod 600 "$AUTH_FILE"

: > "$DESTINO"
echo "$CRONS" | while IFS='|' read -r quando timeout rota; do
  [ -n "$rota" ] || continue
  # `>/dev/null` only in STDOUT: the response body is large and does not matter here.
  # STDERR was what the old redirection (`>/dev/null 2>&1`) swallowed with it — and
  # It was there that issue #1109 remained invisible for six versions:
  # `sync-model-catalog` took 401 from the scheduler every day, `curl -f` came
  # out non-zero and crontab discarded output E error, so the catalog was empty
  # without anyone seeing a symptom. Now the status remains in `curl -fsS`'s
  # STDERR (it is `-S` that prints it) and, when the command fails, the line adds a
  # sentence saying which route failed and what to check — both in STDERR, which
  # `crond -f` delivers to the scheduler's `docker logs`. In a healthy round there is no
  # one more line: `||` only fires on failure.
  # % is prohibited here (vixie's crontab treats it as the start of stdin) and
  # `$`/crase would be reevaluated by crond's sh — neither appears in the message.
  printf '%s curl -fsS -m%s -H '"'"'@%s'"'"' "%s/%s" >/dev/null || echo "deskcomm-cron: FALHOU %s — veja o erro do curl logo acima; se for 401 ou 403, o segredo que este scheduler manda não é o que o app enxerga: confira INTERNAL_SECRET/INTERNAL_CRON_SECRET no .env e rode docker compose up -d --force-recreate app scheduler" >&2\n' \
    "$quando" "$timeout" "$AUTH_FILE" "$APP_ORIGIN" "$rota" "$rota" >> "$DESTINO"
done

exec crond -f -l 2
