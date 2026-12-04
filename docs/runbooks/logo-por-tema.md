# Logo by theme: compatibility and rollback

Change 0406 adds `platform_branding.logo_dark_path` and the homonymous field to `organizations.settings.branding`. The bucket and size, format, authorization and auditing rules are the same as the standard logo. Uploading conserves image bytes.

Route `POST/DELETE /api/v1/marca/logo` accepts `tema=claro|escuro`; omitting the theme preserves the old contract (`claro`). The response maintains `logo_path` and `logo_url`, relating to the requested topic. The old RPC delegates to the same writer with the clear topic. Name/color do not change file pointers.

## Operation

In Brand, upload the default logo and, if desired, the logo for the dark theme. The preview shows the result in both funds. The second file is optional and must have contrast on a dark background; the system does not modify its color or add a frame. Login uses installation; the menu uses organization. Emails continue to use the default logo.

## Reversal

To undo the visual choice, remove the dark logo from the screen itself. The pattern appears again in the dark with the previous white protection.

To roll back the application version, restore the previous image recorded at deployment. The migration is additive: leave column, function and data in the database; It is not necessary to delete any files or restore the database to return to the previous code. This version ignores dark art, and legacy RPC continues to work. Preserve the backup and check the login, brand and operation of the application after the rollback.

## Integration checklist

- Input: fields from the brand screen, authorized by scope; the two themes follow the same route.
- Output: resolver → menu, login and preview; Emails remain in clear default.
- Registration: `org.branding_updated` or `platform_branding.updated`, with theme and field changed.
- Access/configuration: brand pages already registered in the navigation; no new menu.
- Return: route errors appear on the screen; the preview applies the response without depending on refresh.
- AI/human continuity: not applicable, the change only represents the visual identity.
- Next step: removing each file restores the fallback; there is no queue or pending activity.
- Mapa: `docs/architecture/marca-propria.architecture.json` descreve a mesma cadeia de consumidores.
