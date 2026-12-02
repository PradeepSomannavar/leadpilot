# Oracle Ampere A1 — installation ARM64 without build on VPS

This script is for a **fresh** installation, with Ubuntu and `VM.Standard.A1.Flex`,
**2 OCPU / 12 GB** in one instance. A1's Always Free franchise is **total**
per tenancy (2 OCPU and 12 GB equivalent), not an additional 12 GB for each
instance. `VM.Standard.A2.Flex` is another shape: don't treat A2 as Always Free.
Confirm eligibility, region, and availability in [current Oracle guide](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
before creating the VM. An instance can host more than one project, but this
script uses a single Compose owner for this CRM. 12GB is a choice
capacity, not a measurement of CRM consumption with AI, WAHA and Supabase together.

## 1. VM, access and network

In the OCI Console, open **Compute → Instances → Create instance** in the region
account principal. Choose **Ubuntu** image marked as Always Free eligible,
shape **Ampere VM.Standard.A1.Flex**, 2 OCPU and 12 GB, public subnet with IPv4
public and authentication by **your SSH key**. Review summary/cost before
confirm; Lack of A1 capacity in the region is not a CRM failure. Don't paste one
private key in chat or repository. In the VCN, configure
Security List or NSG **and** check the Ubuntu firewall (`sudo ufw status`):

| Entrance | When | Recommended source |
|---|---|---|
| 22/TCP | SSH | only your IP |
| 80/TCP, 443/TCP | HTTPS/certificate validation | Internet |
| 7881/UDP | voice WaCalls, if enabled | only what is necessary for the provider |
| 5060/UDP, 10000–10200/UDP | SIP and RTP media, if enabled | IPs from the provider whenever possible |

Do not expose Postgres, Supabase Studio, Redis, or ARI to the Internet. VCN Rules
and the local firewall are distinct layers. Configure DNS `A` of the domain to
the public IPv4 before installation and confirm that 80/443 are free. No
open optional ports until you choose and test the voice mode.

## 2. Code and pre-flight

Use a **published numeric release** `vX.Y.Z` whose kit already includes this script;
swap this marker with the real version before running. `stable` is a channel
mobile and `latest` points to the top of `main`, not the latest release.
On the server, clone the origin/fork you will maintain and select the tag:

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git crm
cd crm
git fetch --tags
git checkout vX.Y.Z
uname -m  # esperado: aarch64
bash ubuntu-production-installer.sh --domain crm.seudominio.com.br
```

The installer installs/prepares Docker if necessary; **after this preparation**,
validate architecture `linux/arm64` before creating `.env`, runtime Supabase,
bank or product containers, and checks the manifest of the **four**
imagens do CRM (`app`, `worker`, `scheduler`, `voice-agent`), a WAHA efetiva e,
in single-server mode, **all** images from Supabase pinned. Does not build
in the VM it doesn't even use x86 emulation. If a package is private, missing, or missing ARM64,
Stop; do not force `--platform=linux/amd64` or replace WAHA Plus/custom
automatically. Single-server installer asks for domain and generates credentials
locations; keep them in a private place. AI starts off and is configured
then through the interface.

Confira `docker compose -f docker-compose.prod.yml --env-file .env ps`,
`bash hostgator-setup-kit/healthcheck.sh` and the domain in a browser. One
green internal healthcheck does not prove that the public website, AI or phone works.

## 3. Update, previous version and restore

A commit/push to GitHub **is not automatic deployment**: you need to publish the
release/images through a configured workflow and, on the VPS, execute the update
deliberately. Do not modify clients before validating the new release and backup.
In an old installation, first run the read-only pre-flight of the new tag,
obtained from a separate clone of the same origin. He doesn't change banks, containers,
volumes ou `.env`:

```bash
CHECK_DIR="$(mktemp -d)"
git clone --depth 1 --branch vX.Y.Z https://github.com/melgarafael/DeskcommCRM.git "$CHECK_DIR"
bash "$CHECK_DIR/hostgator-setup-kit/preflight-upgrade.sh" --installation /caminho/real/crm --to vX.Y.Z
cd /caminho/real/crm
bash hostgator-setup-kit/backup.sh
bash hostgator-setup-kit/update.sh --to vX.Y.Z
```

If the probe fails, **do not run the old updater**. In the new kit, the update
also probes ARM64 before backup, checkout or banking. Don't confuse the
local code security branch with data backup. `backup.sh` save
bank/sessions WAHA and, in single-server mode, attachments; transfer copies to
outside the VM and control access. To **rehearse** restore, use a
isolated test with paired files, without pointing to production:

```bash
bash hostgator-setup-kit/restore.sh backups/db-AAAAmmdd-HHMMSS.sql.gz
```

`restore.sh` **overwrites** the target database and can replace WAHA and
attachments. Don't run it in production just to check. Code downgrade about
migrated bank may not be safe; return plan requires proof of restoration.

## 4. Optional voice

The profile `voz` (WaCalls) is optional and independent of text support.
The image probe and voice-agent boot do not check call, audio,
webhook, custo nem qualidade.

## 5. Acceptance record — do not confuse manifest with operation

Only mark “approved” with evidence of the **real Oracle VM** and its configuration,
without including tokens, full numbers or customer data in the records.

| Journey | Initial state | Minimal evidence |
|---|---|---|
| Website/onboarding in browser | not executed | HTTPS, login, error-free UI, image version |
| AI: UI + direct tool | not executed | same raw text, response and error compared |
| Supabase/Auth/RLS | not executed | login and isolation between test organizations |
| WhatsApp text/media/restart | not executed | send/receive, attachment and persistent session |
| WaCalls | not executed | real call with two-way audio and closing |
| Isolated backup/restore | not executed | bank, WAHA and outbuildings restored in a separate environment |
| CPU/RAM/disk | not executed | `docker stats --no-stream`, `free -h`, `df -h` under representative use |

An image with manifest ARM64 only passes the **distribution** criterion.
This code job does not create VM, does not change customer VPS and does not attest
essas jornadas externas.
