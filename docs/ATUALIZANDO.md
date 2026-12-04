# Updating DeskcommCRM on your VPS

Is there a new version out? Update is **one command**. You don't need to know if the
new is in the code, the database or both — the command takes care of everything, in
right order and with automatic backup before touching anything.

## What to do

Login to your server (the same SSH access you used to install), go to the folder
of the project and run:

```bash
bash hostgator-setup-kit/update.sh
```

Ready. You can leave it running — it takes a few minutes. At the end you see **`✓ Atualização
concluída — app no ar e saudável`**. If it says you **are already on the latest version
recent**, it's because there was nothing new to download; everything is ok.

## What the command does (underneath)

1. Check if there is a new version.
2. **Makes a backup of the bank** — the safety net, before touching anything.
3. Download the new code.
4. Updates the database (including correcting messy conversations on its own
old versions).
5. Download the new version of the application and restart.
6. Check if the CRM is back online.

## Normal things you can see (don't be scared)

- **A bunch of lines with "already exists" / "multiple primary keys"** during the part
from the bank: **it is expected and harmless** — these are things that already existed. The filter command
this noise and, if everything is ok, it shows **`✓ banco atualizado`**.
- If the bank is busy with the CRM serving, the command **applies again alone** (until
3 passes) and shows on the screen what needed to be redone. This is normal, and applies from
update following the one that installs this fix (the person running the update is the
installer that is already on the server).
- If **`⚠ Apareceram avisos no banco que NÃO são os esperados`** appears, then it is worth paying
Attention: the app probably still works, but keep the message. When the bank **NOT
ends clean**, the **end** of the output tells you what to do, and the answer depends on the cause:
  - **bank busy or out of reach:** repeat the update at a busy time,
with the command that the screen itself shows
(`bash hostgator-setup-kit/update.sh --to <versão> --force`);
  - **permission** (`must be owner`, `permission denied`): repeating does not resolve — the connection of the
`.env` is not the owner of the bank. Declare `SUPABASE_DB_ADMIN_URL` and repeat;
  - **anything else:** save the message and ask for help.
The backup made before the update **does not** go back over the bank in use: `restore.sh` only
restores to an empty bank (see `hostgator-setup-kit/README.md`). If you need to return the bank to
previous state, ask for help.

## Dicas

- **When to run?** Whenever they notify you that a new version has been released. Running without anything new
It's bad — the command just says "it's already at its last" and exits.
- **Automatic (optional):** you can schedule it for every week. Run `crontab -e` and add
(change the path to your project folder):
  ```
  0 4 * * 0  cd /caminho/do/deskcommcrm && bash hostgator-setup-kit/update.sh
  ```
This updates every Sunday at 4 am, with automatic backup.
- **Deu algo estranho?** Rode `bash hostgator-setup-kit/healthcheck.sh` pra ver o estado
of everything at once.
