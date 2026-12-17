# The logo frame in the dark theme — PR screenshot #659

The images and measurements in this folder are the basis for the statement made in PR **#832** (lot 3 of
screening of 14/Sep): the light frame behind the sent logo **resolves the logo that disappears in the dark theme,
and doesn't change anything from those who didn't send it right away** — the literal condition with which the product owner approved
the change (*"as long as it doesn't break the look that already exists and has been consolidated for months"*).

Measured by tool (`getComputedStyle`, `getBoundingClientRect`), in a production build, with the
same script (`medir-fachada.mjs`) applied to **two** builds: the state **prior** to #659 and the
current. Nothing here was measured by eye.

## What each file proves

### With logo sent — the frame only exists in the dark theme

- `facade-with-logo-dark.png` + `fachada-com-logo.json` — in the dark, the logo container has
background `rgb(255, 255, 255)`, padding `[8, 12, 8, 12]` and shadow: the frame is painted and contains the
  logo.
- `facade-with-logo-light.png` — of course, the same container has a transparent background and zero padding:
the frame is only for the dark theme.
- `BEFORE-facade-with-logo-dark.png`, `BEFORE-facade-with-logo-light.png`, and `ANTES-fachada-com-logo.json` — the state before #659. In the dark,
the navy blue logo is **almost invisible** on the almost black background: it is the defect that the PR
  resolve.

### No logo sent — nothing moves, on both themes

- `facade-without-logo-dark.png`, `facade-without-logo-light.png` and `fachada-sem-logo.json` — the product's own brand
appears **without** frame: none of the chain's ancestors have a light background.
- `BEFORE-facade-without-logo-dark.png`, `BEFORE-facade-without-logo-light.png` and `ANTES-fachada-sem-logo.json` — the same, before #659.

The comparison between `fachada-sem-logo.json` and `ANTES-fachada-sem-logo.json` is proof of the condition of the
dono: the position and size of the tag and access card are **identical down to the pixel fraction**,
on both themes.

**The price, measured and not hidden:** for those who **have** the logo sent, the access card drops 8 px
in dark theme — the vertical padding of the frame in a centered block. It is the exchange that the author declared in the
own PR.

## What these images DO NOT prove

- **The sidebar** — which is the main surface of the #659 — **was not measured on screen**. This folder
it only covers the entrance screen (the facade). The measurement was made with the Docker daemon unavailable,
and the facade is the only surface that resolves the brand without a bench; sidebar requires session.
- The preview of the brand screen, the **organization** layer (everything was through the installation layer), the
collapsed bar, and browsers other than Chromium.
- Real pixel contrast: it is proven that the frame was painted and contains the logo, not that a logo
specific was readable.

## How to redo

The proof that remains, and that runs on the CI, is the spec `tests/e2e/logo-frame-in-dark-theme.spec.ts`,
registered to `SPECS_PARTE_3` of `.github/workflows/e2e.yml`. It covers all three surfaces.

`medir-fachada.mjs` is the script that produced the JSON from this folder against an `next start` already built,
**no database** — it exists because Docker was stuck that day. It is not a gate and does not replace the spec;
It is here as the provenance of the measurements above.
