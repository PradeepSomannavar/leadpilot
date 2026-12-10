# Recipe "Content from WordPress" on screen — test installation (10/21/2026)

**Type:** HISTORY (screenshot with Playwright, cropped in the functionality area).

**Against which code:** image built from the head `6b609f66a` of this branch (the R2 with the `main` of the merged season), running on a VPS with the `baseline.sql` of this commit. Bank on the other side: a test WordPress (MySQL 8) with ACF and JetEngine, fictitious data — ACF properties (type `imovel`), JetEngine properties in standard mode (type `imovel_jet`) and ACF vehicles (type `veiculo`), each with real taxonomies (hierarchical neighborhood/city, type, purpose, brand, fuel).

| Archive | What proves |
|---|---|
| `01-preview-properties-acf.png` | "Real Estate" model applied with one click; the preview features 5 ACF properties with neighborhood, city, type and purpose from the WordPress CATEGORIES. |
| `02-preview-properties-jetengine.png` | The same recipe reads JetEngine (standard mode): just the post type and category names changed on the screen. Properties marked as sold are left out. |
| `03-preview-vehicles-assembled-to-hand.png` | Another niche, assembled by hand (Blank): 4 vehicles — exactly those published and available at the bank; the draft and the sold do not appear. |

**Not measured by the screen:** the agent consulting the recipe in a conversation (the tool uses the same assembly as the preview, covered by the test against MySQL 8 by `tests/mysql/recipe-wordpress-content.test.ts`).
