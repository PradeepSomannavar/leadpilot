# Class 2 · CRM and the bank in the air

**Delivery:** the CRM and database running on the VPS, behind Coolify, with a padlock, and the
first login made.
**Reference guide:** [`../coolify.md`](../coolify.md), Steps 5 and 6.

## Prepare before recording

- Class 1 completed on the same VPS, with proxy `(healthy)`.
- An open password manager, **outside the recorded area**.

## Cenas

1. **Download the system** and enter the folder.
2. **The installer block** (Step 5): what each line says, especially port 8001 (8000 is
from the Coolify dashboard). The installer doesn't ask questions.
3. **Wait** (about 3 minutes the first time). Comment on the lines that appear.
4. **The credentials**: pause the recording before the "Initial credentials" block and show only the
file path where they are stored.
5. **Check outside** (Step 6): `curl -sSI https://SEU_DOMINIO/app | head -1` gives `307`.
Explain why it is `/app`: the root is a public page and gives `200`.
6. **The first login** and the "Welcome to DeskcommCRM" wizard, which you can skip through
   enquanto.

## The error worth showing

"Almost there — your domain's (HTTPS) padlock is missing", if it appears: it is the certificate that is still
didn't come out. Show `curl` until you give `307` and the same command is run again ending up healthy.
In a version prior to the one that brought this screen, the message is "Almost there — the app needs to respond".

## Student task

The `307` in `/app` and a screenshot of the login screen with the default branding.
