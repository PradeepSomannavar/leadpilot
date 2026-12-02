# Logo por tema — prova visual

Playwright/Chromium, Supabase newly installed location from baseline, synthetic data. Execution on 09/24/2026 on base 1.40.0 + logo change: the 7 cases of `tests/e2e/logo-moldura-no-tema-escuro.spec.ts` passed (2.2 minutes). Clear test artwork is blue; the dark one is white with transparent edges.

Case 7 uploads via screen, checks distinct files in preview, switches theme via actual menu control, opens login without session, and removes only dark art. Check the background calculated by the browser and that the default logo remains after reloading. Cases 1–6 preserve the previous behavior of a single image and the default tag.

- `7-duas-artes-previa.png`: the two fields and their previews.
- `7-barra-dark.png`: Dark menu art, no frame.
- `7-login-dark.png` e `7-login-light.png`: fachada nos dois temas.

The port to the main upstream was checked with 20 specific unit tests and 29 database invariants (installation/reapplication of the baseline included). The visual execution of this evidence uses base 1.40.0; the complete suite in the main upstream is the responsibility of the PR CI. No real environment, credentials or identity appears in the images.
