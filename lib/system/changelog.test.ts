import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

import { extractChangelogRange, extractChangelogSection, markdownParaTextoSimples } from "./changelog";

const CHANGELOG = `# Changelog

Todas as mudanças relevantes deste projeto são documentadas aqui.

## [Não lançado]

Sem novidades pendentes de lançamento.

## [1.1.0] — 2026-08-02

**⚠️ Requer atenção**

Se você usa número próprio no WhatsApp, reconecte depois de atualizar.

### Adicionado

- Botão de atualizar pela própria tela.

## [1.0.0] — 2026-07-27

Primeira versão marcada do DeskcommCRM.

[Não lançado]: https://github.com/melgarafael/DeskcommCRM/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.0.0
`;

describe("extractChangelogSection", () => {
  it("Finds the requested version and returns only its body", () => {
    const section = extractChangelogSection(CHANGELOG, "1.1.0");
    expect(section?.version).toBe("1.1.0");
    expect(section?.body).toContain("Botão de atualizar pela própria tela.");
    expect(section?.body).not.toContain("Primeira versão marcada");
    expect(section?.body).not.toContain("## [1.1.0]");
  });

  it("Accepts versions with the tag v prefix", () => {
    expect(extractChangelogSection(CHANGELOG, "v1.1.0")?.version).toBe("1.1.0");
  });

  it("Extracts the bold attention block separately from body", () => {
    const section = extractChangelogSection(CHANGELOG, "1.1.0");
    expect(section?.requiresAttention).toContain("reconecte depois de atualizar");
  });

  it("Extracts heading-form attention blocks", () => {
    const raw = `## [1.0.0] — 2026-07-27
### ⚠️ Requer atenção
Seu sistema precisa de ação.
### Adicionado
- Algo novo`;
    const section = extractChangelogSection(raw, "1.0.0");
    expect(section?.requiresAttention).toContain("Seu sistema precisa de ação");
  });

  it("Returns null attention for versions without warnings", () => {
    const raw = `## [2.0.0] — 2026-09-01
### Adicionado
- Coisa`;
    expect(extractChangelogSection(raw, "2.0.0")?.requiresAttention).toBeNull();
  });

  it("Stops at the next heading, including an unreleased section before 1.1.0", () => {
    const section = extractChangelogSection(CHANGELOG, "Não lançado");
    expect(section?.body).toContain("Sem novidades pendentes");
    expect(section?.body).not.toContain("Botão de atualizar pela própria tela.");
  });

  it("Removes trailing link references", () => {
    const section = extractChangelogSection(CHANGELOG, "1.0.0");
    expect(section?.body).not.toContain("[Não lançado]:");
    expect(section?.body).not.toContain("github.com");
    expect(section?.body).toContain("Primeira versão marcada");
  });

  it("Returns null for missing versions", () => {
    expect(extractChangelogSection(CHANGELOG, "9.9.9")).toBeNull();
  });

  it("Returns null for empty or garbage input", () => {
    expect(extractChangelogSection("", "1.0.0")).toBeNull();
    expect(extractChangelogSection("qualquer coisa sem headings", "1.0.0")).toBeNull();
  });

  it("Does not confuse 1.1.0 with 1.1.0-beta", () => {
    const raw = "## [1.1.0-beta] — 2026-08-01\n\nbeta\n\n## [1.1.0] — 2026-08-02\n\nfinal\n";
    expect(extractChangelogSection(raw, "1.1.0")?.body.trim()).toBe("final");
  });

  it("Does not truncate bold attention blocks at internal bold text", () => {
    const raw = `## [1.0.0] — 2026-07-27
**⚠️ Requer atenção**
Leia isto: **Atenção especial** antes de atualizar.
Mais informação aqui.
## [2.0.0]
Novo`;
    const section = extractChangelogSection(raw, "1.0.0");
    expect(section?.requiresAttention).toContain("Atenção especial");
    expect(section?.requiresAttention).toContain("Mais informação");
  });

  it("Reads real CHANGELOG.md and finds 1.0.0 with requiresAttention", () => {
    const realChangelog = readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8");
    const section = extractChangelogSection(realChangelog, "1.0.0");
    expect(section).not.toBeNull();
    expect(section?.version).toBe("1.0.0");
    expect(section?.requiresAttention).not.toBeNull();
  });

  it("Body excludes attention text to prevent screen duplication", () => {
    const section = extractChangelogSection(CHANGELOG, "1.1.0");
    expect(section?.requiresAttention).toContain("reconecte depois de atualizar");
    expect(section?.body).not.toContain("reconecte depois de atualizar");
    expect(section?.body).not.toContain("Requires attention");
  });

  it("Real CHANGELOG.md body excludes heading-form attention blocks", () => {
    const realChangelog = readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8");
    const section = extractChangelogSection(realChangelog, "1.0.0");
    expect(section?.requiresAttention).toContain("Node 22");
    expect(section?.body).not.toContain("Node 22 is required");
    expect(section?.body).not.toContain("Requires attention");
  });

  it("Removes link references from the latest attention block", () => {
    const raw = `## [1.0.0] — 2026-07-27
### ⚠️ Requer atenção
Node 22 é obrigatório.
[1.0.0]: https://github.com/example/releases/tag/v1.0.0`;
    const section = extractChangelogSection(raw, "1.0.0");
    expect(section?.requiresAttention).not.toContain("github.com");
    expect(section?.requiresAttention).toContain("Node 22");
  });
});

describe("Markdown to plain text", () => {
  const realChangelog = readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8");

  it("Cleans bold and backticks from real attention blocks without losing content", () => {
    const section = extractChangelogSection(realChangelog, "1.0.0");
    const clean = markdownParaTextoSimples(section!.requiresAttention!);
    expect(clean).not.toMatch(/[*`#]/);
    expect(clean).toContain("Node 22 is required for development.");
    expect(clean).toContain("global WebSocket");
    expect(clean).toMatch(/^•\s/);
  });

  it("Cleans headings and backticks from actual multisection/list bodies", () => {
    const section = extractChangelogSection(realChangelog, "1.0.0");
    const cleanLocal = markdownParaTextoSimples(section!.body);
    expect(cleanLocal).not.toMatch(/[*`#]/);
    expect(cleanLocal).toContain("Platform");
    expect(cleanLocal).toContain("fn_user_org_ids()");
    expect(cleanLocal).toMatch(/•\s+Multi-tenancy/);
  });

  it("Preserves text without markup", () => {
    expect(markdownParaTextoSimples("texto normal, sem markdown.")).toBe(
      "texto normal, sem markdown.",
    );
  });

  it("Does not confuse identifier underscores with italics in fn_user_org_ids", () => {
    expect(markdownParaTextoSimples("resolvida por `fn_user_org_ids()`.")).toBe(
      "resolvida por fn_user_org_ids().",
    );
  });

  it("Still converts genuine space-delimited underscore italics", () => {
    expect(markdownParaTextoSimples("isso é _importante_ para todos")).toBe(
      "isso é importante para todos",
    );
  });
});

describe("extractChangelogRange — all sections between installed and target versions", () => {
  const THREE = [
    "# Changelog",
    "",
    "## [Não lançado]",
    "",
    "## [1.2.0] — 2026-08-03",
    "",
    "### Adicionado",
    "",
    "- coisa nova",
    "",
    "## [1.1.0] — 2026-08-02",
    "",
    "### ⚠️ Requer atenção",
    "",
    "- reconecte o número depois de atualizar",
    "",
    "### Corrigido",
    "",
    "- conserto do meio",
    "",
    "## [1.0.0] — 2026-08-01",
    "",
    "- primeira",
    "",
  ].join("\n");

  it("Returns newest to oldest excluding the installed version", () => {
    const f = extractChangelogRange(THREE, "1.2.0", "1.0.0");
    expect(f.secoes.map((s) => s.version)).toEqual(["1.2.0", "1.1.0"]);
    expect(f.completa).toBe(true);
  });

  it("The MIDDLE version warning survives, preventing the original defect", () => {
    const f = extractChangelogRange(THREE, "1.2.0", "1.0.0");
    const withNotice = f.secoes.filter((s) => s.requiresAttention);
    expect(withNotice.map((s) => s.version)).toEqual(["1.1.0"]);
    expect(withNotice[0]?.requiresAttention).toContain("reconecte o número");
  });

  it("Does not claim completeness for an installed SHA outside releases", () => {
    const f = extractChangelogRange(THREE, "1.2.0", "abc1234");
    expect(f.completa).toBe(false);
    expect(f.secoes.length).toBeGreaterThan(0);
  });

  it("Does not claim completeness when text was truncated before the installed version", () => {
    const truncated = THREE.slice(0, THREE.indexOf("## [1.0.0]"));
    expect(extractChangelogRange(truncated, "1.2.0", "1.0.0").completa).toBe(false);
  });

  it("Up-to-date means nothing between versions, NOT incompleteness", () => {
    expect(extractChangelogRange(THREE, "1.2.0", "1.2.0")).toEqual({ secoes: [], completa: true });
  });

  it("An installed version newer than target returns the target section, never a falsely complete empty list", () => {
    const f = extractChangelogRange(THREE, "1.0.0", "1.2.0");
    expect(f.secoes.map((s) => s.version)).toEqual(["1.0.0"]);
    expect(f.secoes[0]?.body).toContain("primeira");
  });

  it("A target absent from text returns empty and incomplete", () => {
    expect(extractChangelogRange(THREE, "9.9.9", "1.0.0")).toEqual({ secoes: [], completa: false });
  });

  it("A one-version range equals single-section reading", () => {
    const byBanner = extractChangelogRange(THREE, "1.2.0", "1.1.0").secoes[0];
    const bySection = extractChangelogSection(THREE, "1.2.0");
    expect(byBanner).toEqual(bySection);
  });

  it("Unreleased never enters the range", () => {
    const f = extractChangelogRange(THREE, "1.2.0", "1.0.0");
    expect(f.secoes.map((s) => s.version)).not.toContain("Não lançado");
  });
});
