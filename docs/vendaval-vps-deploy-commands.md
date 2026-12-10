# Command plan — isolated deployment on VPS (FOR MAESTRO REVIEW)

> Terminal B, 2026-07-18. NOTHING here runs before approval. Recon read-only now
> feito: portas-alvo 18080/13030/15440/18787 LIVRES (ss -tlnp), 173G disco,
> 5.3G RAM available, git 2.52, Docker 29.5.1 + compose v5.3.1. No native psql
> (use docker exec). Active Swarm (Easypanel) — classic compose lives without touching.

## ⚠️ PREVIOUS DECISION REQUIRED — the database (tension in the original plan)

The plan asks for "Postgres OWN in compose" AND "configure agent on screen". Both
together they do not close: the LOGIN screen uses Supabase Auth (GoTrue) — with pure PG +
stubs, the screen does not authenticate (gap already documented in the local test). Options:

- **(A) RECOMMENDED — NEW dedicated Supabase project** ("deskcomm-fusion-vps",
sa-east-1, created via Management API in the owner's org): it is literally the way
from README; the screen works; total isolation of the dev (own zero database).
⚠️ COST: if the Supabase org is Pro, additional project may cost ~US$10/month
(erasable after proof – cost of days). EXPENDITURE GATE: only with approval from the owner.
- **(B) free of charge — own PG in the VPS compose** (pgvector:pg17, port
127.0.0.1:15440): maximum isolation, BUT the screen does not log in → the agent would have to
be published by SQL (the "configure on screen" test degrades to "config by
pointer checked at the database"). Honest, but less proof.

The plan below assumes (A); with (B), steps A1–A3 are exchanged for the service
postgres in the override and the prelude+baseline via docker exec.

## PHASE A — preparation (local; only plays Supabase, nothing on VPS)

```bash
# A1. criar o projeto (Management API, org pzaxvazodcffkfkpyqtl), aguardar ACTIVE_HEALTHY
POST https://api.supabase.com/v1/projects
  {"name":"deskcomm-fusion-vps","organization_id":"pzaxvazodcffkfkpyqtl",
   "region":"sa-east-1","db_pass":"<gerada openssl rand>"}

# A2. schema no projeto NOVO (Supabase real: SEM prelude — README §2)
psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -f supabase/baseline.sql

# A3. role dedicada do worker (README §2) + org/usuário admin de teste
create role agent_worker login password '<gerada>' bypassrls; + grants do README
# usuário via Auth Admin API (email deskcomm-vps-admin@..., senha gerada) +
# organizations + user_organizations (admin) via SQL
```

## PHASE B — VPS (each command below is what I will run via ssh; NOTHING beyond that)

```bash
# B1. transporte do código SEM push ao GitHub (git bundle — zero efeito externo)
git bundle create /tmp/fusion.bundle vendaval-fusion                  # local
scp -P 22022 -i ~/.ssh/fusion_testvps_ed25519 /tmp/fusion.bundle root@203.0.113.10:/opt/
ssh ... 'mkdir -p /opt/deskcomm-fusion && git clone -b vendaval-fusion /opt/fusion.bundle /opt/deskcomm-fusion/app'

# B2. .env montado LOCALMENTE (segredos openssl gerados na hora + keys do Supabase
#     novo + ANTHROPIC_API_KEY que o Maestro fornecer) e enviado com chmod 600:
scp -P 22022 -i ~/.ssh/... /tmp/fusion-vps.env root@...:/opt/deskcomm-fusion/app/.env
ssh ... 'chmod 600 /opt/deskcomm-fusion/app/.env && rm -f /opt/fusion.bundle'
#     Valores-chave: NEXT_PUBLIC_APP_URL=http://203.0.113.10:18080
#     WAHA_WEBHOOK_BASE_URL=http://app:3000  (webhook interno pela rede do compose)
#     AGENT_DISPATCH_CONSUMER=engine · WAHA key + sha512 · APP_IMAGE=deskcomm-app:vps

# B3. override de portas/isolamento (arquivo docker-compose.vps.yml enviado por scp):
services:
  app:    { ports: ["18080:3000"] }
  worker: { ports: ["127.0.0.1:18787:8787"], environment: { WAHA_API_BASE_URL: "http://waha:3000" } }
  waha:   { ports: ["127.0.0.1:13030:3000"] }   # QR servido via túnel/página do Maestro
  caddy:  { profiles: ["disabled"] }             # HTTP direto (decisão do dono)
# rede/volumes: os default do project-name deskcomm-fusion (nada da easypanel)

# B4. build local na VPS (~10-20 min; 4 cores é ok)
ssh ... 'cd /opt/deskcomm-fusion/app && docker compose -p deskcomm-fusion \
  -f docker-compose.prod.yml -f docker-compose.build.yml -f docker-compose.vps.yml build app worker'

# B5. subir (SÓ os serviços da fusão, project-name próprio)
ssh ... '... up -d app worker waha redis srh scheduler'

# B6. verificações (read-only)
curl http://203.0.113.10:18080/            # app 200
ssh ... 'curl -s http://127.0.0.1:18787/healthz'   # worker ok contra o banco novo
ssh ... 'docker compose -p deskcomm-fusion ... ps'  # tudo healthy; ss -tlnp → só as novas portas
```

## PHASE C — final test (human gates)
1. Session WAHA: I create it via API (127.0.0.1:13030 via ssh tunnel) → QR to owner
(Maestro serves the page, as in Phase 1).
2. Owner logs into the screen (http://203.0.113.10:18080/app, user credentials
test created in A3) → creates/publishes the agent.
3. Real message from another number → agent response → database verification NEW
(job_queue/messages/before_send_traces) + Playwright of the screen.

## Firewall (check before C2)
Se firewalld bloquear 18080 externamente: proponho `firewall-cmd --add-port=18080/tcp`
(temporary, without --permanent) — ONLY with explicit approval; alternative without
change: ssh tunnel -L for owner.

## What I will NOT do (border)
No stopping/restarting/pruning of ANY existing container; no ports occupied;
without easypanel network; no Traefik/Coolify/Swarm; no push to GitHub; without --permanent
on the firewall; rollback = `docker compose -p deskcomm-fusion down` (only our stack).
