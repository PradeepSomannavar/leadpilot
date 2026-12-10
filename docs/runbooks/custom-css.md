# Custom CSS: when sheet locks screen

The installation's custom CSS (Installation Tag › Custom CSS) has
TWO keys in `public.platform_config`: `APP_CUSTOM_CSS`, which is valid for login and
all screens in both themes, and `APP_CUSTOM_CSS_DARK`, which only applies to the theme
dark mode is active (the app applies it with the `:root:root[data-theme="dark"]` prefix).
The validator rejects what loads the resource, leaves the `<style>` tag or changes the layout,
but a **valid** sheet may still leave invisible text (`color: transparent`,
`font-size: 0`) or cover the screen with `box-shadow` — including the login and the screen
that undoes the damage. Only the owner of the installation can record, with access
full; the risk is that he locks himself out, not a third party.

## Screen output: `?sem_css=1`

Any page opened with `?sem_css=1` in the address comes **without** the sheet, just to
who asked (`proxy.ts` translates the parameter into a header that `app/layout.tsx`
reads; see `lib/branding/sem-css-personalizado.ts`).

1. Open `https://SEU-DOMINIO/login?sem_css=1` and enter.
2. Type in the `https://SEU-DOMINIO/admin/marca?sem_css=1` bar (navigation by
link within the app does not reload the layout; the address entered, yes).
3. Delete the contents of the fields **CSS for both themes** and **CSS for the dark theme** and
click **Save CSS**.

## Output via server

No screen access. Run **on the VPS, from within the installation folder**, with
`psql` of the container, using the same path as the kit (the VPS installed by it does not have
Postgres client on host). Why each line is in
[`rodar-sql-na-vps.md`](./rodar-sql-na-vps.md):

```bash
P="$(find /root /opt /home /var/www -maxdepth 4 -name docker-compose.prod.yml 2>/dev/null | head -1)"
if [ -n "$P" ]; then cd "$(dirname "$P")" && pwd; else echo "instalação não encontrada"; fi
psql_vps() { bash -c 'source hostgator-setup-kit/_common.sh && load_env .env && psql_run "$@"' _ "$@"; }
psql_vps -c "delete from public.platform_config where chave in ('APP_CUSTOM_CSS', 'APP_CUSTOM_CSS_DARK');"
```

Deleting only the light key keeps the dark key in effect when the dark theme is on.
active — if the screen is unreadable in both themes, turn them both off.

The app stores the sheet in memory for up to 30 seconds; After that she disappears
all screens, without restarting anything. Removal is only audited when done by
screen (`platform_branding.updated`).

## Se o CSS sumiu sozinho

Sheet that no longer passes validation (for example, after an update
who pressed the validator) is not applied: the Brand screen shows the reason, and the
app records `custom_css_invalid`. If the log shows `custom_css_unavailable`, the
validator did not load this image; the screens continue without custom CSS.
