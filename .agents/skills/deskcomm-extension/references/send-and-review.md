# Submitting the package, and what review looks at

## Two different things, and only one needs us

**Using it on your own installation requires nobody's permission.** The package is yours, the catalog can be yours, and
whoever administers the installation admits the catalog through the Extensions screen. An agency serving
clinics can have its own catalog with its own packages and never open a PR. The product is
open source and the installation belongs to the client — that is the correct reading of the doctrine, not a deviation from it.

**Joining the official catalog is what goes through us**, and that is the subject of this page.

## There is no public marketplace, and we do not promise one

The law nominally prohibits advertising, before the proof: SDK, isolated code execution, public
marketplace, and reviews (non-negotiable 11). So there is no store, no download counter, no
stars. What exists is a reviewed catalog, and this is how it works today:

> Anyone can submit; **automated validation and review proportional to the profile precede
> publication**. Green tests are not a seal, and an alternative catalog does not receive the official seal.

Two practical consequences: **merging does not publish** — publication is a human act, after
review — and **green CI is not acceptance**, it is the floor.

## How to submit

Through a **pull request**, with human review. This repository's PR mechanics are not repeated here:
branch from `origin/main`, commit identity, a `.changes/` fragment when what you send changes what someone
operating a VPS perceives — all of that is in the `deskcomm-contribute` skill, and it
is the guide to load before opening the PR.

What is specific to a package:

1. **The package file**, exactly as validated. Do not reformat it after calculating the digest.
2. **In the PR body**: what the extension does, in two sentences, in the voice of whoever will use it; for which
   niche; which ports it opens and why; and the output of `.agents/skills/deskcomm-extension/scripts/validate-package.sh` (it is your
   measurement — paste the command and the result, not the conclusion).
3. **The declared destination** (Definition of Done item 18): "extension", with the reason measured by the
   root question. If any part of your work is core, it goes in a **different** PR.
4. **What you did not measure.** If you did not bring up the screen, say so. It is the field that separates measurement from report.

**Where the file lives in the repository is not decided yet** — ADR-0003 records this as an
open question (the store's content and who reviews each submission). Do not invent a folder: propose the
package in the PR and leave placement to the reviewer. If you invent a path, review will move it, and nobody loses anything from that.

## What review looks at

In this order, because the first question can end the others:

1. **Is it really an extension?** The root question, applied to what the package does. Content that the core
   should have by default does not enter as an extension — it enters as a core fix.
2. **Is the package valid and coherent?** Schema, compatibility, and permission × capability coverage.
   That is automatic; arriving with it red is just delay.
3. **Does the text tell the truth?** A `summary` that suggests integration, message sending, or data
   reading describes an extension that this is not. The package shows text and opens an existing screen —
   nothing more. This is the direct reading of non-negotiable 11, applied to your text.
4. **Does the button's label match the port?** "Ver relatório" on a button that opens Conversas is deception,
   even without ill intent.
5. **Is the identity yours?** A `publisher` that resembles a known brand, or the brand of someone's
   installation, is refused. Authorship asserted by whoever reviewed it is the property a
   catalog needs to have — which is why it lives in the catalog, not in your package.
6. **Does the content justify an installation?** A generic card ("organize your tasks") does not.
   This is the only subjective line in the list, and it is stated in review with examples, not with a score.
7. **Is the version new?** The same version with different bytes is a conflict. Fixing a comma requires
   `1.0.1`.

## After publication

- **No origin silently disables, pauses, or alters an extension on a VPS.** If your package
  has a defect, whoever administers the installation undoes the last change or removes it — and a catalog going
  offline, on its own, disables nothing. You have no kill switch, and that is deliberate.
- **Removing preserves data.** Organizations' configuration stays stored, and a reinstallation
  brings the associations back disabled: the organization always decides whether to activate.
- **There is no telemetry.** You will not receive the number of active installations from the VPSs; any
  metric of that kind requires its own decision first, with published fields and retention.
