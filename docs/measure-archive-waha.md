# Measuring the WhatsApp collection (memory and disk) — issue #3377

## What is it

When a connection from WhatsApp has "Save pre-connection history"
ligado (`noweb.store.enabled = true`, `fullSync = true`), o motor NOWEB do WAHA
stores old conversations from the number inside the WAHA container
(`/app/.sessions`, volume `waha-data`). O CRM importa esse acervo em lotes
(#3194). Nobody knew how much this costs on a server with a long history —
This doc brings the ruler and what it means for compose limits.

The program `scripts/measure-archive-waha.ts` only reads: does GET on WAHA, reads the disk
and, if there is `docker` where it runs, call `docker ps`/`docker stats`.

## How to measure on a VPS kit

The kit host does not have a Node, and WAHA is only reachable within the kit's network.
compose. The recipe runs the program in a disposable `node` container that
**shares the WAHA** (`--network container:`) network and **mounts the volume of
store read-only** (`--volumes-from ...:ro`). Run as root, in the folder where the kit
installed (`/opt/deskcommcrm` by default):

```bash
cd /opt/deskcommcrm
W=$(docker ps -q --filter label=com.docker.compose.service=waha)

# 1) memória do WAHA agora (uso / teto do mem_limit)
docker stats --no-stream --format '{{.Name}}: {{.MemUsage}}' "$W"

# 2) disco do store + sessões + mensagens
( eval "$(grep '^WAHA_API_KEY=' .env)"; export WAHA_API_KEY
  docker run --rm --network "container:$W" --volumes-from "$W:ro" \
    -v "$PWD/scripts:/medir:ro" \
    -e WAHA_API_BASE_URL=http://localhost:3000 -e WAHA_API_KEY \
    node:22-alpine npx -y tsx@4.23.15 /medir/medir-acervo-waha.ts ) > acervo-waha.json
echo "exit=$?"
```

Step 2 prompts `docker indisponível aqui: memória do WAHA NÃO medida` — this is
esperado: inside the container `node` there is no Docker, and the memory comes from step 1.
The key is read from `.env` and passed through an environment variable; she doesn't appear in
exit.

**Exit 1 means the measurement is incomplete**, and stderr says what. THE
program does not transform failed query into zero count. Real example,
proven in VPS classes with a dropped session:

```text
FALHA: GET /api/<sessão>/chats: HTTP 422: {"error":"Session status is not as expected. ...","status":"FAILED","expected":["WORKING"]}
store: 4 arquivo(s), 201769 bytes | waha 2026.7.2: 1 sessão(ões) · 0 mensagem(ns) | memória: NÃO medida
contagem INCOMPLETA: 1 consulta(s) falharam
```

This `0 mensagem(ns)` is not a measurement: the session needs to be `WORKING`.

The count lists **all** chats and messages for each session, from 100 to 100.
In a large collection, this is a reading load on the production WAHA; run outside the
opening hours. `--max-chats N` and `--max-msgs-por-chat N` limit the
scan, and when the ceiling is reached the program warns that the count is a floor.

### Outside the kit

With Node in place, the program runs directly (and finds the WAHA container on its own
by the compose label, if there is Docker):

```bash
WAHA_API_BASE_URL=http://localhost:3000 WAHA_API_KEY=... WAHA_STORE_DIR=/caminho/do/store \
  pnpm medir:acervo-waha
```

Variables: `WAHA_API_BASE_URL` (without it the mode is disk-only, and that is what is said),
`WAHA_API_KEY`, `WAHA_STORE_DIR` (default `/app/.sessions`; also accepts the folder
as argument), `WAHA_CONTAINER` (when there is more than one WAHA) and `WAHA_PID` (measures
a process by `/proc/<pid>/statm` instead of the container).

## What comes out

A JSON on stdout: `completa` and `falhas`, `store.{arquivos,bytes}`,
`memoria.{bytes,limiteBytes,origem}`, `waha.{versao,sessoes,mensagens,porSessao}`
e `crescimentoPor1000Mensagens.bytes` (= `store.bytes / mensagens * 1000`).

## Medido

No large collection measurements have been made yet: the VPS of classes where revenue
has been proven to have a session with no history and crashed. The table is empty —
**do not invent numbers**. Complete by running the recipe in a real installation with
history linked and the session `WORKING`, with exit 0.

| Greatness | Measured value | Command that produced |
| ----------------------------------- | ------------ | -------------------- |
| Container memory WAHA | (empty) | step 1 |
| Store directory size | (empty) | step 2, `store.bytes` |
| Number of sessions (numbers) | (empty) | step 2, `waha.sessoes` |
| Number of messages saved | (empty) | step 2, `waha.mensagens` |
| Growth per 1000 messages | (empty) | step 2, `crescimentoPor1000Mensagens.bytes` |

## What does this mean for compose limits

The `mem_limit` come from `docker-compose.prod.yml` (check the source:
`grep -n mem_limit docker-compose.prod.yml`): `waha` 1280 MiB, `app` 768 MiB,
`worker` 512 MiB.

- The collection lives in the **WAHA** container (disk at `/app/.sessions` and memory
process NOWEB). The memory of step 1 compares with the 1280 MiB of `waha`.
- Batch history import (#3194) runs on **`app`** (768 MiB), not
`worker`: is the route `api/v1/cron/historico-import`, which `scheduler` calls the
every minute at `http://app:3000` (`docker/scheduler/entrypoint.sh`). Lots
  grandes pressionam o `app`.
- The store disk grows with history and has no ceiling in compose (only the
  volume `waha-data`); `crescimentoPor1000Mensagens.bytes * (mensagens/1000)`
is the ruler to size the free space.

Without the number, the current decision remains: history **off by default** by
connection, and whoever calls assumes the above cost.
