#!/usr/bin/env bash
# app_esta_no_ar judges by the BODY of the route, not the HTTP code (#2757).
#
#   bash tests/shell/app-in-air-through-body.test.sh
#
# ## The defect that this file contains
#
# `/api/v1/health` responds **503** whenever one of the services it
# watches (WAHA, Redis, Supabase) is `down`. `app_esta_no_ar` used
# `curl -f`, so this 503 counted as "o site caiu": a drop in WhatsApp
# of ~10 minutes, within 2 hours after an update that went OK, caused
# the agent to revert back to version — backup, migration and ~2 min
# down to fix nothing (the maintainer measured it; see PR's comment #2775).
#
# And the HTTP code alone does not separate the two cases that matter: Traefik's 503
# without a route and the route's 503 with the WhatsApp outside have the SAME number and
# opposite meanings. What separates is the body — the JSON that only the system produces.
#
# ## The six cases (what the maintainer asked for, one by one)
#
#   1. 200 + route JSON (`healthy`) → ON AIR
#   2. 503 + route JSON (`unhealthy`) → ON AIR ← is the case of the defect
#   3. 503 WITHOUT JSON (proxy page) → OFF
#   4. 502 with proxy HTML → OUT
#   5. door closed (connection refused) → OFF
#   6. server taking longer than --max-time → OUT
#
# ## Sabotage (proof that the 2 case holds the right line)
#
# Returning `-f` to `curl` from `app_esta_no_ar` (the code from before)
# fails the 2 case and none else: with `-f`, 503 becomes a curl failure
# and the function returns "fora" even with the route JSON in the body.
#
# Nothing here touches the machine of the person running it:
# the server is local, on an ephemeral port, and dies on `trap`.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMUM="$RAIZ/hostgator-setup-kit/_common.sh"
[ -r "$COMUM" ] || { echo "não achei $COMUM"; exit 1; }

falhas=0
ok()  { printf '  ✓ %s\n' "$1"; }
nao() { printf '  ✗ %s\n     esperava: %s\n     veio:     %s\n' "$1" "$2" "$3"; falhas=$((falhas + 1)); }

WORK="$(mktemp -d)"
[ -n "$WORK" ] && [ -d "$WORK" ] || { echo "abortado: mktemp -d não devolveu sandbox" >&2; exit 1; }
SERVIDOR_PID=""
limpar() {
  [ -n "$SERVIDOR_PID" ] && kill "$SERVIDOR_PID" 2>/dev/null
  rm -rf "$WORK"
}
trap limpar EXIT

command -v python3 >/dev/null 2>&1 || { echo "abortado: python3 é o servidor local desta prova"; exit 1; }

# ── The local server: each path prefix is one of the cases ────────────────
cat > "$WORK/servidor.py" <<'PY'
import sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

JSON_OK = b'{"data":{"status":"healthy","version":"1.4.2","timestamp":"2026-10-20T12:00:00Z","checks":{}}}\n'
JSON_BAD = b'{"data":{"status":"unhealthy","version":"1.4.2","checks":{"waha":{"status":"down","latency_ms":0}}}}'
PROXY_503 = b'no available server\n'
PROXY_502 = b'<html><head><title>502 Bad Gateway</title></head><body>proxy</body></html>\n'

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        p = self.path
        if p.startswith("/ok"):
            self._reply(200, JSON_OK)
        elif p.startswith("/unhealthy"):
            self._reply(503, JSON_BAD)
        elif p.startswith("/proxy503"):
            self._reply(503, PROXY_503)
        elif p.startswith("/proxy502"):
            self._reply(502, PROXY_502)
        elif p.startswith("/lento"):
            time.sleep(40)
            self._reply(200, JSON_OK)
        else:
            self._reply(404, b"404 page not found\n")

    def _reply(self, code, body):
        self.send_response(code)
        self.send_header("Content-Type", "application/json" if body.startswith(b"{") else "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass

srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
print(srv.server_address[1], flush=True)
srv.serve_forever()
PY

python3 "$WORK/servidor.py" > "$WORK/porta.txt" 2>"$WORK/servidor.err" &
SERVIDOR_PID=$!
PORTA=""
for _ in $(seq 1 50); do
  PORTA="$(head -1 "$WORK/porta.txt" 2>/dev/null || true)"
  [ -n "$PORTA" ] && break
  sleep 0.1
done
if [ -z "$PORTA" ]; then
  echo "abortado: o servidor local não subiu" >&2
  cat "$WORK/servidor.err" >&2
  exit 1
fi
printf '  servidor local na porta %s\n' "$PORTA"

# Probe the REAL function, in its own process: `_common.sh`
# connects `set -euo pipefail` and each case needs its own clean shell.
sondar() {  # sondar <path> → 0 = in the air, 1 = out
  ( export NEXT_PUBLIC_APP_URL="http://127.0.0.1:${PORTA}${1}"
    # shellcheck source=/dev/null
    source "$COMUM" >/dev/null 2>&1
    app_esta_no_ar
  ) >/dev/null 2>&1
}

verificar() {  # verificar <description> <path|PORTA_FECHADA> <no_ar|out>
  local desc="$1" caminho="$2" esperado="$3" rc
  if [ "$caminho" = "PORTA_FECHADA" ]; then
    ( export NEXT_PUBLIC_APP_URL="http://127.0.0.1:1"
      # shellcheck source=/dev/null
      source "$COMUM" >/dev/null 2>&1
      app_esta_no_ar
    ) >/dev/null 2>&1; rc=$?
  else
    sondar "$caminho"; rc=$?
  fi
  local veio="fora"
  [ "$rc" -eq 0 ] && veio="no ar"
  if [ "$veio" = "$esperado" ]; then
    ok "$desc → $esperado"
  else
    nao "$desc" "$esperado" "$veio"
  fi
}

echo "── 1. 200 com o JSON da rota (healthy)"
verificar "200 + JSON da rota" /ok "no ar"

echo "── 2. 503 com o JSON da rota (unhealthy) — o caso do defeito"
verificar "503 + JSON da rota" /unhealthy "no ar"

echo "── 3. 503 SEM o JSON da rota (página do proxy)"
verificar "503 do proxy, sem o JSON" /proxy503 fora

echo "── 4. 502 com HTML de proxy"
verificar "502 com HTML do proxy" /proxy502 fora

echo "── 5. porta fechada (conexão recusada)"
verificar "conexão recusada" PORTA_FECHADA fora

echo "── 6. servidor que demora mais que o --max-time"
verificar "tempo esgotado (--max-time 20)" /lento fora

echo
if [ "$falhas" -eq 0 ]; then
  echo "app-no-ar-pelo-corpo: 6 casos, todos de acordo com o corpo da rota."
  exit 0
fi
echo "app-no-ar-pelo-corpo: $falhas caso(s) em desacordo."
exit 1
