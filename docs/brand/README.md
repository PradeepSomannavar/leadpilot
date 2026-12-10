# Brand

## Symbol and logo

| Archive | What is |
|---|---|
| `deskcomm-icon.svg` | The symbol: Open D with a highlighted square module. 216 square. |
| `deskcomm-logo.svg` | Logo for light background — symbol in sage `#506d48`, name in `#1c1a16`, "CRM" in `#5d594f`. |
| `deskcomm-logo-dark.svg` | Logo for dark background — sage `#82a077`, name in `#f5f4ef`, "CRM" in `#8e8b7f`. |

Logo text is already converted to paths: no file is font dependent.

**These SVGs are the source; the app DOES NOT read them.** The geometry is copied to
`lib/branding/desenho.ts` and is drawn inline by `components/branding/ProductBranding.tsx`
(sidebar, entrance facade) and `app/icon.tsx` (tab icon) — and only appears
when no one has configured their own brand (`marcaEhADoProduto`, at `lib/branding.ts`).
A `.svg` in `public/` would be served at every dealer's installation, which is the leak
that `tests/unit/branding.test.ts` exists to prevent. As you review artwork, update the
three files here **and** `desenho.ts`; `tests/unit/marca-do-produto.test.tsx` snake
Make sure the colors on both sides match.

The READMEs (pt, en, es) use the files directly, in an `<picture>` that switches to the
dark version according to the GitHub theme. LP (`deskcomm-site`) has its own copy in
`components/Marca.tsx` and `app/icon.svg`.

Test by screen (2026-09-08, Supabase `baseline.sql` cool site, mark without configuring):

| Image | What it shows |
|---|---|
| `evidence/branding/crm-login-claro.png` | Entrance facade with logo, light theme |
| `evidence/branding/crm-login-escuro.png` | The same facade in the dark: light sage and name in cream |
| `evidence/branding/crm-sidebar-aberta.png` | Expanded sidebar with the logo |
| `evidence/branding/crm-sidebar-aberta-escura.png` | Expanded sidebar in dark mode |
| `evidence/branding/crm-sidebar-recolhida.png` | Collapsed bar (64px) with only the symbol |
| `evidence/branding/crm-sidebar-recolhida-escura.png` | Barra recolhida no escuro |
| `evidence/branding/favicon-produto.png` | `/icon` generated at runtime with the symbol |
| `evidence/branding/crm-login-revendedor.png` | Negative control: with `platform_branding.app_name` stored, the facade has no illustration |
| `evidence/branding/favicon-revendedor.png` | Negative control: favicon returns to initial over accent color |
| `evidence/branding/lp-cabecalho.png` | LP header (`deskcomm-site`) with logo |
| `evidence/branding/lp-rodape.png` | LP footer with the symbol |

## Social preview (Open Graph)

`og-social-preview.png` — 1280×640, is the image that appears when a link
repository is shared on X, LinkedIn, WhatsApp, Slack or Discord.

**Como aplicar:** GitHub → Settings → General → *Social preview* → Upload.
There is no public API endpoint for this; it is uploaded through the interface.

**How to regenerate** (after changing positioning, chips or palette):

```bash
# edite docs/brand/og-card.html, depois:
node -e '
import("@playwright/test").then(async ({ chromium }) => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2 });
  await p.goto("file://" + process.cwd() + "/docs/brand/og-card.html", { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: "docs/brand/og-social-preview.png" });
  await b.close();
});'
```

The font is versioned on purpose: cards whose origins are lost become art that
no one can update when the positioning changes — and then it either gets old
lying, or is remade from scratch with another identity.

## Rules of art

- Palette read from `app/globals.css` (cream `#faf9f6`, sage `#506d48`, text
`#1c1a16`). The card uses the product's real identity, not one created for it.
- Typography: Atkinson Hyperlegible (titles) + IBM Plex Mono (labels), as
same as the application.
- The right panel is the doctrine of the living system becoming an image: the trace that a
demand leaves as it passes through the system, ending in follow-up — the mechanism
anti-death. It is the argument of the product shown, not adjectived.
- Sharing Card **always** carries the logo (inline in HTML, read from
`deskcomm-logo.svg`). Without it, whoever sees the image doesn't know who it is.
