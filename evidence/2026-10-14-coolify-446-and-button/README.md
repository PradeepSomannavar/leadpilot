# Coolify 4.4.6 and the "Update Now" button behind Coolify (10/14/2026)

Measurement performed on a test VPS from HostGator (4 vCPU, 8 GB), with a test domain of
like sslip.io. The IP and domain were changed to `<dominio-de-teste>` in the text files.
It completes the one on 10/07 ([`../2026-10-07-coolify-consumo/`](../2026-10-07-coolify-consumo/README.md)),
made with Coolify 4.3.23 and CRM 1.76.0.

## 1. Command fixed in 4.3.23 broke

- Coolify's `versions.json` said `v4 = 4.4.6`. The `install.sh` delivered by the website is
  always the newest and download the 4.4 configuration files. In this version, real time
  runs inside the container `coolify`, and healthcheck queries `127.0.0.1:6001/up`.
- `AUTOUPDATE=false bash coolify-install.sh 4.3.23` uploaded image 4.3.23 with this
  configuration. The result was
  `ERROR: Coolify container is not healthy after 60s. Status: starting`, the container
  `coolify` (unhealthy), none `coolify-realtime`, and the server `localhost` with
  `reachable=false`.
- Without version number, the same command installed 4.4.6 in 41 s and ended with
  `Coolify is ready!  Installed in 40.8s`.
- Docker was not restarted in either installation: `daemon.json` already had the
  pool and log rotation that the installer writes.

## 2. The 4.4.6 screens (replace `docs/saas/coolify-01` … `05`)

- Registration: the same fields (Name, Email, Password, Password again), with a new warning,
  "Full instance access", and the password rule "at least 8 characters with uppercase,
  lowercase, number, and symbol".
- Assistant: Continue → This machine → "Server is not reachable" box with Port 22 →
  22022 and Check Again → Server and Connection checked, "Project Setup" screen with
  Create "My First Project" and Skip setup.
- Skip setup takes you to the dashboard, with the warning "No notifications enabled"
  (`06-coolify-446-painel-depois-do-skip.png`).
- `coolify-proxy` went up alone about 1 min 30 s after Check Again and stayed
  `(healthy)` 5 s later.
- The closing block of the guide panel gave `3` and `3`. From the outside, ports 8000, 6001 and
  6002 remained unanswered.
- 4.4.6 also publishes proxy port 8080. From outside she did not respond (`000`), and the
  proxy runs with `--api.insecure=false`.
- At rest, in a single read, the Coolify containers totaled around 216 MiB.

## 3. CRM installation (clone of tag v1.79.0, block from Step 5)

- The kit installed the **1.80.0** images, the latest release, even with the clone in v1.79.0.
- First certificate request to Let's Encrypt failed with
  `acme: error … connection … Error getting validation data`. Port 80 responded from outside
  soon after.
- As the app's health failed with `tls_recusado`, the installer ended with
  "Almost there — the app just needs to respond" and he told `.env` to look for a key, which was correct.
  The "Initial Credentials" block did not appear, but the file `.runtime/admin-credentials`
  existed.
- After restarting `coolify-proxy`, the certificate came out about 3 minutes after the
  first request and health became `healthy`. It is not known whether the restart was necessary.
- Running the same block again, with the certificate already issued, ended in 21 s with
  "✓ live and healthy app" and "Initial credentials". Owner was not duplicated: 1
  organization and 1 user before and after.

## 4. The "Update Now" button (1.79.0 → 1.80.0)

The installation was pushed to 1.79.0 with `update.sh --to v1.79.0 --force` (101 s, healthy).
After that:

| Time (UTC) | What happened |
|---|---|
| 19:55:40 | The footer shows "New version · 1.80.0"; the screen shows "Version 1.80.0 available" (`01-versao-disponivel.png`) |
| 19:56:34 | Click **Update Now**: "Order sent — waiting for server to pick up" (`02-pedido-enviado.png`) |
| 20:00:00 | The kit agent (cron every 5 min) runs `update.sh --to v1.80.0` |
| 20:00:42 | The screen shows "Updating to version 1.80.0", with the steps (`03-atualizando.png`) |
| 20:00:37–20:01:03 | `/api/v1/health` responds `503`: about 30 s off air (`vigia-health.log`, one reading every 5 s) |
| 20:01:08 | `healthy`, version 1.80.0 |
| 20:01:13 | "The update to version 1.80.0 has finished", still without confirmation from the server (`04-terminou.png`) |
| 20:05:14 | "You are on version 1.80.0" (`05-na-versao-nova.png`) |

Checked later:

- the three images were `:1.80.0`;
- `API_GW_HTTP_PORT=8001` on `.env` on Supabase;
- o `api-gw` ficou nas redes `coolify`, `<projeto>-supabase_default` e `<projeto>_supabase`;
- the app was left with `traefik.docker.network=coolify`;
- 1 organization and 1 user, as before;
- `api/v1/cron/cobranca` in the scheduler crontab: 1;
- a new backup at `backups/`.

## 5. Domain root responds 200

As of 10/7/2026 (commit `3d9274e31`), `/` is the public home page and responds
`HTTP/2 200`. The signal that the CRM is on air is `/app`, which responds `HTTP/2 307` to the
login. The guide and installer now use `/app`.

## 6. Reversal

The test VPS returned to the baseline saved before measurement:

- `authorized_keys` with the same sha;
- nenhuma regra `ctorigdstport` no `DOCKER-USER`;
- unchanged crontab;
- no Coolify or CRM containers, networks, or volumes;
- only the images from this measurement removed, by list;
- logs with test password cleared with `shred`.
