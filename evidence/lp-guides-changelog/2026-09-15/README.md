# Screenshot — wizard guides and LP changelog

Medido em 2026-09-15 contra `next build` + `next start` do `deskcomm-site` (branch
`feat/guias-e-changelog`, commit `ac55a44`), Chromium via Playwright, lendo o `CHANGELOG.md`
actual `main` of the product (40 versions).

```bash
BASE=http://localhost:3217 OUT=/tmp/telas node evidence/lp-guides-changelog/2026-09-15/evidence.mjs
```

| what | result |
|---|---|
| checks | 533 green, 0 red (`run.txt`) |
| console and network errors | 0 |
| header widths | 360, 390, 640, 768, 900, 1024, 1100, 1180, 1280 and 1440 px, in all three languages |

What the test goes through, as a person would:

- **Home header.** Guides button visible and clickable, none off-screen, none
  link breaking line, and the right label by width.
- **From home to guides by button.** `lang` and page canonical, loaded fonts, filter
  public, tabs by click and by keyboard, copy button with clipboard checked,
  FAQ and language selector for the SAME page.
- **From footer to changelog.** 40 versions, search with and without accent, empty status with "clear",
  "requires attention" filter, most recent card, text marked `lang="pt-BR"`, warning and link
  en/es translation, and "previous version".
- **Handwritten versions.** 1.0.0, 1.2.1, 1.3.0 and 1.6.0: unique ids, no raw `**`,
  citation, code and introduction.
- **On every page.** No horizontal scrolling, and no leakage of `undefined`, `NaN`,
  `null`, `[object Object]` or `{v}`.

Three defects appeared in previous rounds and were fixed before this one:

- **Spanish at 1024px.** The header was 29px from the screen.
- **Cellphone.** The installation command was cut off.
- **Changelog at 360px.** The date overflowed 4px from the column. This defect arose from the repair of
  another.

## The screens

The test saves dozens of screens; **eight entered the repository**, chosen to cover both
width extremes, the three languages and the two changelog formats (the listing and the one page
version). The rest is a build artifact and is left out.

| screen | what it shows |
|---|---|
| `evidence/lp-guides-changelog/2026-09-15/screens/home-header-pt-BR-360.png` | The home header on mobile (360px, pt-BR). The guides button shrinks to the `>_` icon and coexists with "Install on VPS" without anything leaving the screen or breaking lines. |
| `evidence/lp-guides-changelog/2026-09-15/screens/home-header-es-1280.png` | The same header at 1280px and in Spanish — the widest language, which blew up the screen at 1024px before the fix. Nav, PT/EN/ES selector, "Guides for devs" with the entire label, GitHub count and "Install on a VPS", all in a 57px line. |
| `evidence/lp-guides-changelog/2026-09-15/screens/guides-pt-BR-1280.png` | The entire tab page (full page capture), reached by the header button. The six guide cards with the audience filter, the five wizard tabs, the two ways to install, the "Text a guide" and the FAQ. |
| `evidence/lp-guides-changelog/2026-09-15/screens/guides-install-es-360.png` | The "Install" block on the cell phone, in Spanish, right after clicking copy: the `curl … \| bash` breaks inside the box instead of being cut (the defect from the previous round) and the button shows the "✓" for copied — the same action whose text the proof shows on the clipboard. |
| `evidence/lp-guides-changelog/2026-09-15/screens/changelog-pt-BR-1280.png` | The changelog in pt-BR, opened via the link in the home footer: the 40 published versions, the card of the most recent (v1.27.2) and the filter bar — "All", "Requires attention", "Added", "Changed", "Fixed" — with the search next to it. |
| `evidence/lp-guides-changelog/2026-09-15/screens/changelog-es-360.png` | The same changelog in 360px and in Spanish: translated frame, numbers intact and no horizontal scrolling. It is the width where the date overflowed 4px of the column before the fix. |
| `evidence/lp-guides-changelog/2026-09-15/screens/version-1.27.2-en-1280.png` | The latest version page in English. Shows the decision of the text in Portuguese: the language warning with the "Open in Google Translate" button pointing to this same version, and the notes rendered below, at `article` marked `lang="pt-BR"`. |
| `evidence/lp-guides-changelog/2026-09-15/screens/version-1.0.0.png` | In v1.0.0, the handwritten section with the most irregular format of the file: 35 items in nine domains, "Requires attention" in front of the others, introduction before the sections, unique ids and no raw `**` left in the text. |

## Second round: Vercel preview

On 2026-09-16 the same race ran against the PR preview at Vercel, with a secret bypass
temporary, revoked soon after. The result is `run-vercel-preview.txt`.

| what | result |
|---|---|
| checks | 533 green, 0 red |
| versions read | 42, with the newest v1.28.0 |

The script ruler now comes from `CHANGELOG.md` himself: the number of versions and the newest are
read immediately, not written by hand.

The preview was built with 40 versions. 1.27.3 and 1.28.0 came out after the build and appeared
without new implementation. The pages of these two versions, which did not exist in the build, opened with 200
in the three languages.

Two things seen on the way, both expected:

- **The first access after the 10 minute window returns the old list and schedules the new one.**
  English page showed 40 on the first visit. The one in Spanish listed 1.28.0 only in the second
  request. That's why the `release.yml` step repeats the probe instead of checking it once.
- **A script with a handwritten version number breaks with each release.** The previous version
  This script failed for this reason.

## Third round: the preview of the final site commit

On 2026-09-16, after fixes from the adversarial review of the three PRs, the test ran again
against `deskcomm-site`'s `af09d9e` commit preview, with another temporary bypass secret,
revoked soon after. The result is `run-preview-commit-final.txt`.

| what | result |
|---|---|
| checks | 533 green, 0 red |
| versions read | 43, with the newest v1.29.0 |

The script changed at one point: the language selector started to be found by `hreflang`, because the
`aria-label` of language navigation is now translated and is no longer "Language" in English.

The log of this deployment on Vercel shows `pnpm run build` running `prebuild` and the 32 site tests
before `next build`.

Unmeasured: `release.yml`'s new pitch, which only runs in a real release cut.
