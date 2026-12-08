# DeskcommCRM single-server behind Coolify, on a VPS HostGator: measurement from 06–07/10/2026

**Type: HISTORICAL** (see `evidence/README.md`). Test VPS will be destroyed: nothing here
can be regenerated. A new measurement becomes a new folder; this is not overwritten.

**When the rule starts to take effect:** from the PR 4 merge. Before the first publication
(no push), the folder was corrected ONCE, in a new commit (not amended), on 2026-10-07 ~19:10Z:
reviewer findings from Phases F, G, and H and swap-free remediation (`60-*`…`66-*`, `r60/`).
Files recorded in the measurement were not rewritten, with two exceptions noted in the measurement itself.
file (the caption at the end of `47-g3-remocao.txt` and the lines added to the end of
`43-g5b-gate.txt`); new files written in the patch, each with source header:
`24-r2-gate.txt`, `43-g5-gate.txt`, `46b-permissoes-do-backup.txt` and
`52-h2-varredura-de-segredos.txt`. This README has been rewritten in the parts that the findings touch on.

This folder is the source of `docs/saas/coolify.md`'s numbers and statements. The IP and
VPS hostname was changed to `<ip-da-vps>` and `<host-da-vps>` in all files;
the test domain is `<ip-da-vps>.sslip.io`.

## 1. Against what

| Ask | Version/identity | Archive |
|---|---|---|
| Dates (UTC) | Coolify: 2026-10-06 20:26–21:03Z; CRM + database: 2026-10-07 13:58–17:49Z; swap-free remeasurement: 2026-10-07 18:16–18:55Z; this folder: 2026-10-07 ~18:00Z, corrected ~19:10Z | PR 4 ledger; `61-janelas-log.txt` |
| Measured installation in swap-free remediation | that of G5 Passo 2 (kit `44c5df541`, rise 17:47–17:48Z), with the onboarding redone on the screen at 18:16Z (`60-onboarding-banco.txt` = `1 1 0`: organizations, agents, channels); images equal before and after (`63-versoes-antes-depois.txt`, entire file, sha256 the same) | `r60/versoes-antes.txt` |
| Instalador ATUAL (a falha da C2) | `main@8f220470b31f3c5ce02a1494361fa244f16061d1` | `16-c-kit-sha.txt`, `17-c-como-esta.txt` |
| Repair kit, round 1 (D4) | `docs/saas-guia-coolify@456c052599f806ee76d84ebca69dc25fb9e22dc7` on `main@8f220470b` — **without** fixing `setup.sh`'s output | `20-r1-kit-sha.txt` |
| Kit with repair, round 2 (G3), G5 and U1 Step 3 | `docs/saas-guia-coolify@44c5df54161a6e0c527c9fdfbaaf570ec24be9c3` (the previous one + the output of `setup.sh` in `.runtime/supabase-setup.log`, 600) | `24-r2-kit-sha.txt`, `43-g5-kit-sha.txt` |
| After measurement | the branch received `main` `ce5b87a3c` (merge `2c7fc2426`); `main` hasn't played any files from the PR kit since `8f220470b`; shell tests redone on merge | `50-h1-testes-shell.txt` |
| CRM Images | tag `1.76.0` (release `v1.76.0`, `^{commit}` = `3101682cdc9d1448304f6c613349281b2db6857d`, checked in the label `revision` of the three); digest `deskcommcrm` `sha256:52e1a5d3381e…`, `deskcomm-worker` `sha256:73dfbcaedbbd…`, `deskcomm-scheduler` `sha256:3596737e0371…` | `versoes-antes.txt`, `20-r1-versoes.txt` |
| Supabase self-hosted | ref `self-hosted/v0.8.1` (tag `690080884040…` → commit `8c7a4d9dbbaf…`); `setup.sh` sha256 `848973911bd5fa03…bc813c`, matching GitHub at that tag | `51-h3-supabase-ref.txt` |
| The 11 Supabase images | `supabase/postgres:17.6.1.136` `f371b5f3f2ac…`, `supabase/gotrue:v2.196.0` `c0c25187a6b8…`, `postgrest/postgrest:v14.17` `c9dc201e555f…`, `supabase/realtime:v2.134.10` `cbcc6a7986fc…`, `supabase/storage-api:v1.74.0` `f1546fac6d1c…`, `darthsim/imgproxy:v3.31.4` `73c5dda13199…`, `supabase/postgres-meta:v0.99.0` `9a079ac1c94d…`, `supabase/edge-runtime:v1.76.2` `edd22bef4477…`, `supabase/studio:2026.09.07-sha-7996410` `94a2a9d2906e…`, `supabase/supavisor:2.9.12` `464b93a60ba8…`, `envoyproxy/envoy:v1.39.1` `57e14a549d7b…` (all `sha256:`) | `versoes-antes.txt` |
| WAHA | `devlikeapro/waha:latest-2026.7.2` `sha256:65e593e30bb7…` | `versoes-antes.txt` |
| Coolify | `coollabsio/coolify:4.3.23` (from `docker.io`, not `ghcr.io`) `sha256:79d5c0443696…`; helper `1.0.17` `sha256:c7a7748b233d…`; realtime `1.0.19` `sha256:087c9d263ab0…` (the CDN's `versions.json` said 1.0.18); `postgres:15-alpine` `f7d23353e1b1…`; `redis:7-alpine` `858f009f9709…`; installer `install.sh` sha256 `8ef02dce49339208…e314e0f2cd`, run with `AUTOUPDATE=false` | `10-coolify-versao.txt` |
| Proxy do Coolify | `traefik:v3.6` `sha256:31267173a15b…`, rede `coolify` (bridge, attachable) | `12-proxy.txt`, `versoes-antes.txt` |
| `coolify-sentinel` | running `coollabsio/sentinel:1.0.2` `sha256:9355fc746d5c…`, factory connected; on the disk also the image `1.0.1` (there were two versions despite `AUTOUPDATE=false`; the exchange mechanism was not measured) | `versoes-antes.txt`, `40-antes-da-faxina.txt` |
| Docker | Engine `29.8.2`, compose `5.6.0` | `10-coolify-versao.txt`, `versoes-antes.txt` (F4 Passo 2) |

## 2. Where

VPS HostGator, profile measured BEFORE any installation (`01-ficha-da-vps.txt`):
Ubuntu 22.04.5 LTS, kernel `6.8.0-138-generic`, x86_64, 4 vCPU AMD EPYC 9J45, virtualization
`kvm`, 7940 MiB RAM (258 MiB used by raw OS), **no baseline swap**, disk
196 GB (4.8 GB used), `cgroup2fs`, no Docker, no IPv6 global, sshd on port 22022.

**The VPS was a SHARED workbench** with other test sessions (containers
`deskcomm-test-db-*`, `typecheck`). Consequences:

- every measurement window ran within the `flock /root/.vps-teste.lock` of the sessions, and in
all samples there was no third-party container (`TOTAL-terceiros` never appears);
- **a 4 GiB `/swapfile`, persistent on `/etc/fstab`, existed since 13:46:10Z 07/10**
(mtime at `swap-e-oom.txt`), before round 1. He is from session `deskcommcrm-07`, which the
created after 14 OOMs in her typecheck (confirmed by the owner in a message to the controller
at ~16:5xZ; recorded in the PR 4 controller's notes — source is the message, not a
file in this folder). The 14 `Out of memory` in processes `node` of `swap-e-oom.txt` (13:32–13:44Z)
match this count.
- **Swap was never read DURING Phase F windows.** First read is at 16:22:46Z
(`swapon --show` with 2 lines, F4 Step 2, `versoes-antes.txt`) and the second at 16:26:59Z
(`swap-e-oom.txt`: 1.7 GiB in use, 1611 MiB of them pages from our containers) — both
AFTER the end of F3 (16:12:30Z). How much was in swap inside the windows: NOT MEASURED.
- That's why windows F1 and F3 were **remeasured with swap turned off** (18:35:18–18:50:03Z,
inside a `flock` alone, with the owner's ok; `swapoff`/`swapon` and the untouched `fstab` in
  `61-janelas-log.txt`, `60-swap-religado.txt`; swap read in EVERY sample:
`swap_used=0` on 10/10 and 48/48, `66-swap-durante-as-janelas.txt`). The published numbers are
those of remediation; those in Phase F, with swap, remain as a note (section 4).

## 3. As

### Instruments (transcribed; run on the VPS as root)

`amostrar.sh` (one line per container per sample, plus machine line):

```bash
#!/usr/bin/env bash
# amostrar.sh <arquivo> <quantas> <intervalo_s>: uma linha por contêiner por amostra
# <instante UTC> \t <nome> \t <MEM USAGE / LIMIT> \t <CPU%>
set -eu
arq=$1; n=$2; iv=$3
: > "$arq"; : > "$arq.host"
for i in $(seq 1 "$n"); do
  t=$(date -u +%FT%TZ)
  docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' | sed "s/^/$t\t/" >> "$arq"
  # total da MÁQUINA no mesmo instante (inclui dockerd, containerd e docker-proxy, que o docker stats não vê)
  free -m | awk -v t="$t" '/^Mem:/{print t"\tused="$3"\tavailable="$7}' >> "$arq.host"
  [ "$i" = "$n" ] || sleep "$iv"
done
echo "amostras=$n linhas=$(wc -l < "$arq") host=$(wc -l < "$arq.host")"
```

`picos.sh` (`memory.peak` from cgroup, since the container went up):

```bash
#!/usr/bin/env bash
# picos.sh: memory.peak (desde que o contêiner subiu) de cada contêiner vivo, em MiB.
set -eu
for id in $(docker ps -q --no-trunc); do
  n=$(docker inspect -f '{{.Name}}' "$id")
  f=/sys/fs/cgroup/system.slice/docker-$id.scope/memory.peak
  [ -r "$f" ] || f=$(find /sys/fs/cgroup -path "*$id*" -name memory.peak 2>/dev/null | head -1)
  if [ -n "$f" ] && [ -r "$f" ]; then printf '%s\t%s MiB\n' "${n#/}" "$(( $(cat "$f") / 1048576 ))"
  else printf '%s\tindisponivel\n' "${n#/}"; fi
done | sort
```

`resumir.awk` (runs on the local machine, **always with `LC_ALL=C`**: in `pt_BR.UTF-8` or `awk`
reads `1.1GiB` as `1` and the decimal point screws up the CPU — measured in Phase A control). Four
grupos: `coolify*`, `deskcommcrm-supabase-*`, `deskcommcrm-*` (CRM) e o resto (`terceiros`,
out of all total):

```awk
function mib(s,  v,u){ v=s; sub(/[A-Za-z]+$/,"",v); u=s; sub(/^[0-9.]+/,"",u)
  if(u=="GiB")return v*1024; if(u=="MiB")return v+0; if(u=="KiB")return v/1024; if(u=="B")return v/1048576; return -1 }
BEGIN{FS="\t"}
{ split($3,m," / "); mem=mib(m[1]); cpu=$4; sub(/%/,"",cpu)
  g=($2 ~ /^coolify/) ? "coolify" : (($2 ~ /^deskcommcrm-supabase-/) ? "supabase" : (($2 ~ /^deskcommcrm-/) ? "crm" : "terceiros"))
  c[$2]++; sm[$2]+=mem; if(mem>mx[$2])mx[$2]=mem; if(cpu+0>cx[$2])cx[$2]=cpu+0; sc[$2]+=cpu
  soma[$1 "|" g]+=mem; nomes[$2]=1 }
END{ for(n in nomes) printf "%s\tn=%d\tmem_med=%.0f MiB\tmem_max=%.0f MiB\tcpu_med=%.1f%%\tcpu_max=%.1f%%\n", n, c[n], sm[n]/c[n], mx[n], sc[n]/c[n], cx[n]
     for(k in soma){split(k,a,"|"); if(soma[k]>pk[a[2]])pk[a[2]]=soma[k]}
     for(g in pk) printf "TOTAL-%s\t%.0f MiB\t(maior soma num mesmo instante)\n", g, pk[g] }
```

Positive control of the summarizer with lie data: `28-f0-controle-resumidor.txt`.

`vazamento.sh` (the secret probe of all installer, update and backup logs, and this folder):
account, for each secret of the CRM `.env` and Supabase, `admin-credentials` and copies
saved before each removal, how many times the VALUE appears in the file. Print only
`ARQUIVO:NOME=contagem`; the value never goes into the command argument.

```bash
#!/usr/bin/env bash
set -u
log=$1; arv=${2:-/root/pr4/deskcommcrm}
conta() { grep -cFf <(printf '%s\n' "$1") "$log"; }
for arq in "$arv/.env" "$arv/.runtime/supabase/.env" "$arv/.runtime/admin-credentials" /root/deskcomm-guardado-*/env /root/deskcomm-guardado-*/env-supabase /root/deskcomm-guardado-*/admin-credentials; do
  [ -r "$arq" ] || continue
  case $arq in /root/deskcomm-guardado-*) r=${arq#/root/};; *) r=$(basename "$arq");; esac
  grep -E '^[A-Z0-9_]*(PASS|SECRET|KEY|TOKEN|DB_URL|ENC|JWKS?)[A-Z0-9_]*=' "$arq" | while IFS= read -r l; do
    k=${l%%=*}; v=${l#*=}; v=${v#\"}; v=${v%\"}; v=${v#\'}; v=${v%\'}
    [ "${#v}" -ge 12 ] || continue
    printf '%s:%s=%s\n' "$r" "$k" "$(conta "$v")"
    printf '%s\n' "$v" | grep -oE '"(d|k)":"[^"]{12,}"' | while IFS= read -r p; do
      c=${p:1:1}; x=${p#*\":\"}; x=${x%\"}
      printf '%s:%s.%s=%s\n' "$r" "$k" "$c" "$(conta "$x")"
    done
  done
done
printf 'padroes=%s\n' "$(grep -cE 'eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sk-or-|sk-ant-|postgres(ql)?://[^ ]*:[^ @]+@' "$log")"
```

`gate.sh` (is the bench free? just read):

```bash
#!/usr/bin/env bash
t=$(docker ps --format '{{.Names}}' | grep -vcE '^(coolify|deskcommcrm-)')
a=$(free -m | awk 'NR==2{print $7}')
l=$(flock -n /root/.vps-teste.lock true 2>/dev/null && echo livre || echo ocupado)
x=$(docker ps -a --format '{{.Names}} {{.Label "com.docker.compose.project.working_dir"}}' | awk '$1 ~ /^deskcommcrm-/ && $2 !~ /^\/root\/pr4\/deskcommcrm/' | wc -l)
echo "$(date -u +%FT%TZ) terceiros=$t available=$a lock=$l alheio=$x"
```

Gate reading: turned INSIDE `flock`, it always says `lock=ocupado` (the lock is ours);
That's why `lock=` is only valid for the outside line, and the inside is valid for `terceiros` and RAM.

### Swapless Remeasurement Instruments (18:28–18:50Z)

`amostrar-r60.sh` = o `amostrar.sh` acima e mais duas coisas: o `.host` ganha `swap_used` e
`swap_total` of each sample, and a third file `.free` stores the entire `free -m`:

```bash
#!/usr/bin/env bash
# amostrar-r60.sh <arquivo> <quantas> <intervalo_s>: igual ao amostrar.sh, e mais:
# .host ganha swap_used/swap_total; .free guarda o free -m inteiro de cada amostra.
set -eu
arq=$1; n=$2; iv=$3
: > "$arq"; : > "$arq.host"; : > "$arq.free"
for i in $(seq 1 "$n"); do
  t=$(date -u +%FT%TZ)
  docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' | sed "s/^/$t\t/" >> "$arq"
  f=$(free -m)
  printf '%s\n' "$f" | awk -v t="$t" '/^Mem:/{u=$3;a=$7} /^Swap:/{s=$3;st=$2} END{print t"\tused="u"\tavailable="a"\tswap_used="s"\tswap_total="st}' >> "$arq.host"
  { echo "== $t"; printf '%s\n' "$f"; } >> "$arq.free"
  [ "$i" = "$n" ] || sleep "$iv"
done
echo "amostras=$n linhas=$(wc -l < "$arq") host=$(wc -l < "$arq.host")"
```

The runner (`rodar.sh`, swap owner condition): a `flock -w 3600 /root/.vps-teste.lock`
only, with `trap "swapon /swapfile; …; swapon --show" EXIT` (the swap returns even with failure;
`fstab` intocado); dentro, `pre.sh` confere RAM (`available > swap usado + 1024 MiB`), depois
`swapoff /swapfile` and windows: F1 60 s after `swapoff`; F3 with 30 sec discard later
from `docker run` to `psql` that reads the token, and the next `docker run` (outcome) only after the
last sample; each `docker run` of the runner with time in the log (`61-janelas-log.txt`,
`62-f3-conversa.txt`). Before flock, CRM onboarding was redesigned via the screen.

| Window (remediation) | Out of lock | Inside the lock (start → end) | Samples |
|---|---|---|---|
| F1 rest without channel | 18:28:27Z `terceiros=0 available=4161` (swap on, 1.7 GiB) | 18:36:20Z `terceiros=0 available=4646` → 18:41:12Z `available=4615` | 10 × 30 s |
| F3 conversation | (same flock) | 1st sample 18:43:23Z → end 18:50:03Z `available=4520` | 48 × 5 s |

The gate inside the lock before `swapoff` (18:35:06Z) said `available=6241`; after the
`swapoff` pages return to RAM (`used` 2577 at 18:35:18Z). F2 (rest with canal) was NOT
remedied.

### The windows (Phase F; gate lines at `29-f-janelas.txt`)

| Window | Out of lock, before | Inside the lock (start → end) | Samples |
|---|---|---|---|
| F1 idle without a channel | 15:25:18Z `terceiros=1 available=5396` | 15:31:00Z `terceiros=0 available=5996` → 15:35:52Z `terceiros=0 available=5971` | 10 × 30 s |
| F2 idle with a channel | 15:37:59Z `terceiros=1 available=5826` | 15:45:07Z `terceiros=0 available=6216` → 15:49:58Z `terceiros=0 available=6117` | 10 × 30 s |
| F3 conversa | 15:50:31Z `terceiros=0 available=2372` | 16:05:51Z `terceiros=0 available=5713` → 16:12:30Z `terceiros=0 available=6094` | 48 × 5 s |

F1 started after 10 minutes without a touch. In F2 the WhatsApp session was already at `FAILED`
at the beginning and end of the window (`29-f-janelas.txt`): the "channel rest" measured is with the session
at `FAILED`, not waiting for QR. That it passed `SCAN_QR_CODE` at 15:37:49Z and expired during
the lock queue is only in the ledger (terminal output, no file in this folder).

The screen script `crm-qr` comes out with `exit=0` even when the QR selector
(`img[src*="/whatsapp/qr"]`) doesn't match ("QR didn't appear in 60s"): that's what happened in both cases
times (F2 at 15:36–15:37Z and remeasurement at 18:41–18:42Z). In both, the photo of the modal shows the QR and
the session state was read from bank/WAHA, not `exit` of the script.

**F3 conversation**, via the production path (the channel's WAHA webhook), without real number and
with the AI turned off. Five POSTs, one every 30 s, with the channel token read from the database (here
`<token>`) and a sender of area code `00`, which does not exist:

```bash
corpo=$(printf '{"event":"message","session":"medicao","payload":{"id":"medicao-%s-%s","from":"5500900000001@c.us","fromMe":false,"body":"Teste %s: quais horarios voces atendem?","timestamp":%s,"_data":{"notifyName":"Cliente Medicao"}}}' "$ts" "$i" "$i" "$ts")
curl -s -o /dev/null -w "msg $i -> %{http_code}\n" -H 'content-type: application/json' -d "$corpo" "https://${DOMINIO}/api/v1/webhooks/waha/<token>"
```

During the conversation, the HOST crontab line `:drain` was out (16:05:51Z–16:12:30Z),
so that the drainage from `event_log` could only come from `scheduler`. Result
(`conversa-envios.txt`, `conversa-desfecho.txt`): `msg 1..5 -> 200`, `inbound 5`,
`llm_calls 0`, and from the beginning of the conversation `event_log` `done 12` (`message.received 5`,
`ai_agent.dispatch_requested 5`, `lead.created 1`, `conversation.routing_requested 1`),
none `pending`: **the scheduler drained** (proof by data). Then the queue was cleared and the
blocked contact (`30-f3b-limpeza.txt`). In remeasurement, the same conversation (session in
`SCAN_QR_CODE`, host drain out 18:42:52Z to 18:50:01Z): `msg 1..5 -> 200`, `inbound 5`,
`llm_calls 0`, `event_log` from the beginning `done 14` (the same 12 and more
`channel_session.status_changed 1` and `central.aviso_criado 1`), none `pending`
(`62-f3-conversa.txt`); cleaning `fila 0`, `bloqueado 1`, and again 5 min later
(`62b-f3b-limpeza.txt`; the 18:51:08Z replay came out ~1 min later and is marked as no
valid in the file).

**Suspicious instant of F3 with swap:** the `docker run` of the `psql` that reads the token runs in the same
second when sampling begins (16:05:51Z; `janela-f3.sh`, unversioned). The 1st sample
of the machine is `used=1688`; the 2nd `1496`; the other 46, `1370–1466` (`conversa.tsv.host`). Measure is the
coincidence in time; that the peak comes from `docker run`, no. The remeasurement separated the two by 30 s.

### The three memory rulers

1. `MEM USAGE` from `docker stats` (no idle cache) — `*.tsv`, summarized in `resumo.txt`;
2. `memory.peak` from cgroup (with cache, since container upload) — `*-picos.txt`;
3. `used` of `free -m` of the entire machine (includes `dockerd`, `containerd`, `docker-proxy`)
   — `*.tsv.host`.

CPU% is per core: 100% = a whole core (VPS has 4).

## 4. What was measured, and what was not

**Medido:**

- **CURRENT installer fails behind Coolify** (C2, `17-c-como-esta.txt`): `exit=1` in 45 sec
(including downloading the 11 images from Supabase, ~9.1 GB unzipped), with
`Bind for 0.0.0.0:8000 failed: port is already allocated` on the Supabase gateway — the 8000 is
from the Coolify dashboard. And `setup.sh` of Supabase printed each secret generated on the screen.
- **The fix** (D1/D2/(a)): `API_GW_HTTP_PORT` validated and saved, the third
compose that puts the gateway in the proxy network, outputting `setup.sh` to file 600. Tests
of shell on VPS: red before, green after, sabotage disapproved (`18-d-*.txt`); redone
about the `main` (`50-h1-testes-shell.txt` merge: 36 of 38 green ones; the 2 red ones —
`guarda-arm-so-considera-instalacao-real` and `extensao-nao-instala` — also fail, in the same
proof, in the `main` `ce5b87a3c` tree; the cause was NOT measured).
- **Round 1** (D4, kit `456c05259`, virgin database): `exit=0` in 2 min 44 s with images
downloaded. The probe found 23 secrets in the installer log (the `setup.sh` was still printing;
`20-r1-vazamento.txt`). The previous attempt (r1a) failed because of the INSTRUMENT: the
`umask 077` from the runner was inherited and Postgres did not read the init-scripts
(`20-r1a-o-conserto-pegou.txt`, `20-r1a-supabase-logs-mascarado.txt`). From then on,
`umask 022` only before the installer.
- **Round 2** (G3, kit `44c5df541`, virgin bench, certificate already issued): `exit=0` in
1 min 23 s with cached images; the probe only found the owner's password, where it should be
  (`24-r2-vazamento.txt`). The repair of the `setup.sh` output has been proven in a real installation.
- **Only deviation from the guide command**, besides the branch clone: `admin-credentials` was
  pre-seeded at `.runtime/` (so the owner's password comes from a local 600 file).
- Recorded networks, labels, ports and `.env` (`20-r1-env-redes-rotulos.txt`,
  `24-r2-env-redes-rotulos.txt`); Let's Encrypt certificate on sslip.io, no rate limit
  (`21-certificado.txt`; crt.sh was off the air, `21-crtsh-sslip.txt`).
- Conferences over the network (`21c`, `21d`, `22`, `23-e5`, `24-e6`, `26`, `27`): 307 until login,
  WAHA global closed (403), Supabase routes via Envoy (401 without `x-request-id`), cron
  host via Traefik, scheduler crons, CRM talking to the database via five paths,
  including returning the app to its own domain via public IP (hairpin, `app->supabase 200`).
- **The database panel is reachable from any container on the `coolify`** network, protected only by
  panel password (`27-e8-portas.txt`, E8 Step 2: `401`).
- Behind Coolify, "up with the wrong list from `-f`" and "CRM removed" reply **503
  `no available server` on https** (and 404 on http), because of the router `catchall` that the
  Coolify writes (`21b-coolify-503-catchall.txt`, `21b-404-lista-de-f.txt`, `47-g3-remocao.txt`).
- Proxy network sabotage (`44-g4-sabotagem-da-rede.txt`): without the network, the database route
  crashes (timeout ≥ 60 s, never 502/504) and the entire CRM crashes together; reconnect by hand may not
  enough. The mechanism of the first round ~6–7 min drop **has not been proven**.
- **Restart Proxy via the Coolify screen** (G4): the proxy is recreated and the database route survives,
  without our command (`44-g4-single-server-atras-do-coolify.txt`).
- **Whoever runs the installer WITHOUT the variables** (G5): fails in 13 s with the same `Bind … 8000`;
  Run the right command over it, without deleting anything, recovers everything in 1 min 12 s
  (`43-g5-*`, `43-g5b-*`).
- Extra network hanging on proxy (G2): without `TRAEFIK_NETWORK`, discovery would choose the network
  wrong; with the variable, the exported one wins (`42-rede-errada.txt`, `24-r2-env-redes-rotulos.txt`).
- **`update.sh`**: in the guide path, refuse (`exit=3`, "VERSION PREVIOUS to the one installed",
  `23-r1-update-recusa.txt`); with `--to v1.76.0 --force`, downgrades the kit to the release with the
  SAME images and preserves port and network (`23-r1-update-forcado.txt`, `23-r1-depois-do-update-*`).
  G1 and G2 ran on this state (branch kit on top of the `v1.76.0` schema).
- Backup before each removal (`46-g3-backup.txt`, `48-g5-backup.txt`) and complete removal
  (`47-g3-remocao.txt`, `49-g5-remocao.txt`; the number caption is at the end of `47`).
- **Backup permissions** (`46b-permissoes-do-backup.txt`): database dump and folder
  `backups/` follow the umask of the person running (`022` → `db-…-134008.sql.gz` `644` and `backups/` `755`;
  `077` → `600`/`700`); `waha-*.tgz` and `storage-*.tgz` come out `644` in both cases, because they are
  written by `tar` INSIDE the container `alpine:3.20` (`hostgator-setup-kit/backup.sh:48-49` and
  `:66-67`), which does not inherit the host's umask. Who reads the dump `644` also depends on the folders above
  his (not measured). Kit find candidate (K5); not fixed here.
- **What the layman sees after "Restart Proxy"** (G4, captures `ui-coolify-proxy-restart-6.png`,
  outside this folder): the "Proxy Startup Logs" modal with "Waiting for the process to start…" and the
  note that the connection may drop during the restart, and above the red warning **"Cannot connect
  to real-time service"** (with "Acknowledge & Disable") and "No notifications enabled". The route of
  database came back alone anyway (`44-g4-single-server-atras-do-coolify.txt`).

### Memory — the published number is WITHOUT swap (remeasurement); the one with swap (Phase F) is a note

Ruler: `MEM USAGE` of `docker stats`, largest sum at the same time per group; machine = `used`
from `free -m`. No swap: `64-resumo-sem-swap.txt` (raw at `r60/`); with swap: `resumo.txt`.

| Window | No swap (18:36–18:49Z) | With swap on (15:31–16:12Z) | Difference (without − with) |
|---|---|---|---|
| Channelless Home: coolify / supabase / crm | 506 / 1203 / 793 MiB | 203 / 629 / 364 MiB | +303 / +574 / +429 |
| Home without channel: machine `used_max` | 2615 MiB (1st sample; the other 9: 2585–2605) | 1531 MiB (1st sample; the other 9: 1498–1520) | +1084 |
| Conversation: coolify / supabase / crm | 590 / 1331 / 862 MiB | 368 / 569 / 446 MiB | +222 / +762 / +416 |
| Conversation: sum of three at the same moment | 2741 MiB (18:43:58Z) | 1362 MiB (`resumo.txt`, ruler 2) | +1379 |
| Conversation: machine `used_max` (the **minimum** of the rule) | **2815 MiB** (18:45:59Z; track 2696–2815) | 1688 MiB — the 1st sample, in the second of the `docker run` of the runner; the 2nd 1496; the others 46 1370–1466 | +1127 (against the 2nd sample, 1496: +1319; against the range of the other 46, 1370–1466: +1349 to +1445) |
| Conversation: machine `available_min` | 4430 MiB | 5836 MiB | −1406 |
| `memory.peak` (with cache, since climb): supabase / coolify | 2106 / 997 MiB | 1828 / 1019 MiB | +278 / −22 |
| Home with canal | UNMETERED without swap | 225 / 532 / 379 MiB, 1360 machine (session at `FAILED`) | — |

The difference mixes the swap with what changed most between the two measurements: another installation (the one in
G5, instead of U1, with the onboarding redone) and the WhatsApp session in `SCAN_QR_CODE` (in F,
`FAILED`). How much of it is from the swap: NOT MEASURED. Kernel OOM on Windows: 0 in both measurements
(remedy: from `swapoff`, `64`); our containers with OOM or restart: 0; `Restarting`: 0.
Disc (F4 Step 2 of F, `versoes-antes.txt`): 19.84 GB images on Docker (all, includes
Coolify and third parties), database + attachments 105 MiB.

**Decision 8 GB × 16 GB: 8 GB** (`67-decisao-corrigida-8gb.txt`). The plan rule added the
`memory.peak` INTEGER of Supabase and Coolify over a minimum that already contains the resident
of them — the same memory twice (error of the rule, of the controller; not of the measurement). Without the duo
contagem: 2815 + 1774 + (2106 − 1322) + (997 − 509) = **5861 MiB ≤ 6348 MiB → 8 GB**, with ease
from 487 MiB to the threshold and caveats that pull the number up (processes from other sessions in the
`used`, `memory.peak` from the ascent, clearance to the ceiling of `mem_limit`).

Literal result of the rule as written (`65-decisao-8gb-16gb.txt`), kept for the record:
recommended = minimum + clearance up to `mem_limit` of CRM + `memory.peak` of Supabase and Coolify
= 2815 + 1774 + 2106 + 997 = **7692 MiB (7.51 GiB) > 6348 MiB** (80% of 7.8 GiB) → **16 GB**;
8 GB was at the limit. The same rule about swapped numbers also gives 16 GB:
1688 + 2124 + 2847 = 6659 MiB, or 6467 MiB exchanging the 1688 (the second from `docker run`) with the 2nd sample (1496).
The "A reading" of `resumo.txt` (add only the gap until the peak, → 8 GB) is not the rule of the plan and
it's not worth it. Whole machine without swap: measured (above). 4 GB VPS: NOT METERED.

**Reading corrections** to files in this folder (the file remains as it was recorded):

- `21b-*`: 503's observation was repeated at t≈5/25/65/125 s (~2 min), not "4× in 60 s".
- **Phase E, out of plan:** in addition to the recreation with a `-f` only that E2b requests, there was a 2nd
  recreation with a `-f` only at 14:53:59Z, which left the CRM without the Supabase network until 14:56:31Z
  (controller correction times in the ledger; in the file: `FALHOU` from 14:53 and
  `app StartedAt=…14:56:33Z`, `24-e6-scheduler.txt`).
- `24-e6-scheduler.txt`: the `8` of line 3 is wrong; the sum per minute of the same page gives
  **63** `FALHOU` in Phase E, all caused by sabotage in the phase itself: **8 in E2b**
  (14:53–14:56Z: 1+5+1+1, including the accident at 14:53:59Z above) and **55 on E7 Step 6**
  (15:00–15:08Z: 8+7+6+6+6+13+7+2). The `0` is valid for clean windows `14:38–14:52Z` and
  `15:09:30–15:15:22Z`. The 6 of "14:57:30–15:00:30Z" are from 15:00:0x, already within the sabotage.
- `resumo.txt`, F4 Step 3: (1) the minimum `1688` is the 1st sample of the conversation, in the second of
  `docker run` of the runner (see section 3); (2) "ruler 3" (`1688 + 1611 = 3299`) adds numbers of
  different instants (16:05:51Z and 16:26:59Z, this one after the window) and is not an upper limit
  measured; (3) the "NOT MADE" decision was made after: 8 GB (above, `67-*`); (4) line 97
  ("During windows swap had ~1.6 GiB in use") is false as is: the 1st swap reading is
  16:22:46Z and the one recorded at 16:26:59Z, both after F3 (which ended at 16:12:30Z).
- `40-antes-da-faxina.txt`: there are 4 volumes and **28 images** (32 lines of names in total), more
two numbers (files at `volumes/` and KB of `db/data`).
- `versoes-depois.txt` (U1) is filtered: 44 lines versus the 45 of `versoes-antes.txt` before the
  block "F4 Step 2"; the 23 container lines (name, image, revision, id) are the same,
  and the list of digests is missing the `postgres:15-alpine` line. U1's "EQUAL" applies to
  container lines. The remeasurement compared the entire file (`63`).
- **Host Crontab after `update.sh` (U1):** the same set of lines as before
  (compared to `sort`), in another order (Phase F reviewer's finding; the mechanism of exchange of
  order was not measured); the phrase "same as before" in the ledger applies to the set, not to the
  order. That installation was removed in G3;
  unremedied. In the current installation (G5), the crontab is the same byte for byte as the `crontab.antes` of the
  remeasurement (`diff` exit 0, 19:0xZ).

**Assertions with NO file in this folder** (PR 4 ledger only, terminal outputs not recorded):
the session at `SCAN_QR_CODE` at 15:37:49Z (F2); `event_log:done 3` at ~15:40Z check, before
from the F3 conversation; the status of GitHub in Phases F–H (the correction reading is in
`52-h2-varredura-de-segredos.txt`); window start and end warnings to other sessions. A
owner of `/swapfile` (section 2) comes from a message to the controller.

**NOT MEASURED in this version:**

- Rest with channel without swap (F2 not remeasured); 4GB VPS.
- WhatsApp with real number (F5): not measured. The AI was **off** (the single-server installs
  without key): the conversation measures intake, database and scheduler by `event_log`, not the agent.
- Coolify cleaning through the screen (G1 Step 2): **measured later** — see "G1 Step 2 and G6" below.
- Reboot and persistent closing of the panel (G6): **measured later** — see "G1 Step 2 and G6"
  below. Closing by IPv6 was applied, but remains UNMETERED from outside (without public IPv6).
  On this VPS, these ports arrived PUBLIC (`11-portas-antes-do-proxy.txt`); even the G6 were
  closed by a temporary `DOCKER-USER` rule (IPv4), which does not survive reboot.
- Update to a NEWER version via guide path and update via screen: not measured.
- Restore a backup: not measured. Taking the backup off the VPS: not measured.
- The "Attention required" warnings from the server and the "Proxy" item in the Coolify dashboard, and the badge
  "Update available": seen, not investigated.
- Supabase Cloud with Coolify (the guide mentions it as an alternative) and pure Caddy: not measured here.
- The causes of the 2 reds of `test:shell` (they also fail in `main`).

## 5. What is NOT in this folder

The complete installer logs (even masked ones), the raw VPS profile (`00-*`: hostname,
MAC, authorized keys), window and SQL scripts, and screenshots. The catches that
the guide uses are at `docs/saas/`.

**Secret scan of this folder** — run in Phase H2 (~18:00Z) and again after
correction (~19:1xZ); the second, with the status of GitHub read at the time, is in
`52-h2-varredura-de-segredos.txt`.

- NA VPS: probe `vazamento.sh` ran on the concatenation of all files, against the
  secrets of the live installation and the two saved copies: all VALUE counts `=0`
  (136 on H2). Positive control in the same minute: the `OWNER_PASSWORD` line of `.env` planted
  in a temporary file `600` (shredded later) gives `=1` in the sources that store this password.
- **The probe finds the text of this README itself:** the line `padroes=` of the NA VPS probe gives `1`, and
this 1 is its regex transcribed in section 3 (matches the prefix of the Supabase secret key
written in the regex itself), not a value. Also worth
  for the broad local search (`eyJ…`, `sk-…`, `postgres://`, `service_role`, `Bearer`, `_KEY=`,
`SECRET=`, `password`): 53 in H2 before the README, 57 after it, 62 after this correction and 63
after recording `52` (the positive control line mentions the name of the owner's password); the hits are NAMES of
secret on the lines `NOME=contagem` of the probe outputs (`OWNER_PASSWORD=0`,
`SUPABASE_SERVICE_ROLE_KEY=1`…), the word `password` in error messages
(`Permission denied (publickey,password)`, `password authentication failed`) and the text of this
README; in VALUE patterns (`eyJ…`, `sk-…`, secret key prefix of Supabase, `postgres://`,
`Bearer `), only the
lines of this README that cite them (4 after this correction: the regex from section 3 and those that list
the defaults in this section). The correction numbers are in `52`.
- The "Expected `0`" of the plan for the broad search was unattainable in this folder (it stores, for
drawing, the lines `NOME=contagem` of the probe). **RATIFIED** by the controller of PR 4: worth the
distinction without printing value (zero in value patterns outside README, value probe `=0`
NA VPS, positive control `=1`).
- O 32-hex (o `webhook_path_token`) deu `0` (controle positivo `1`); as senhas locais
  (`coolify-admin.pass`, `owner.pass`), `0`.
- Caveat: C2 and r1a secrets no longer exist on the VPS (the trees have been removed),
so the files from these two attempts were only checked at the time of recording, when the
probe gave `0` on the masked copy.

## G1 Passo 2 e G6 (2026-10-07, 19:54Z–20:03Z)

Measured by the controller, holding the bench's `flock` from beginning to end (lock at 19:54:12Z),
with zero test processes and zero containers from another session checked immediately beforehand.

- **Screen cleaning** (`71`, `72`, `73`): script `coolify-cleanup` with *Unused volumes* and
*Unused networks* in **Keep**. Execution recorded by Coolify himself at 19:55:40Z
(`success`). Volumes: equal (4). Database: equal (194 tables in `public`, 1 user,
1 company, 5 messages). Only still images came out: `alpine:3.20` (which `backup.sh` uses and
drops again), `nginx:alpine`, `pgvector/pgvector:pg15` and `postgres:17-alpine` (these two
from other bench sessions, with their approval). Then: root `307`, database via domain `200`.
- **Automatic cleaning already exists:** the same screen shows *Cleanup frequency* `0 0 * * *` and a
execution at 00:00:03Z on 10/07, that is, Coolify does this cleaning alone every day, with the
options that are chosen.
- **Persistent closure** (`74`): the guide block gave `ipv4=3 ipv6=3` and the service `active`.
- **Reboot** (`75`): fired at 19:57:17Z, boot at 19:57:44Z, ssh back at 19:58:24Z. Three
minutes later: `ipv4=3 ipv6=3`, service `active`, 23 containers (same as before), 0 out
from `Up`; from outside, 8000/6001/6002 **closed** and 80/443 open; root `307`; database by domain
`200`; database with the same counts; panel through tunnel `200`.
- **Caveat:** it was the **first** reboot of the VPS since 09/30 (before everything was installed). "Come back
alone" is measured **once**, on a newly assembled machine.
