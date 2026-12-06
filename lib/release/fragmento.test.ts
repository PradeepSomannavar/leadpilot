import { describe, expect, it } from "vitest";

import {
  BUMP_BY_IMPACT,
  calculateBump,
  InvalidFragment,
  Impact,
  parseFragment,
  nextVersion,
} from "./fragmento";

const good = [
  "---",
  "impacto: nada_mudou",
  "secao: corrigido",
  "titulo: A IA avisa antes de chamar uma pessoa",
  "---",
  "",
  "Quando o atendimento parava, o cliente não recebia mensagem nenhuma.",
].join("\n");

describe("Fragment — what the PR declares", () => {
  it("Reads frontmatter and body", () => {
    const f = parseFragment("x.md", good);
    expect(f.impacto).toBe("nada_mudou");
    expect(f.secao).toBe("corrigido");
    expect(f.titulo).toBe("A IA avisa antes de chamar uma pessoa");
    expect(f.corpo).toContain("não recebia mensagem");
    expect(f.atencao).toBeNull();
  });

  it("Accepts comments after space-hash but retains hashes attached to values", () => {
    const f = parseFragment("x.md", good.replace("impacto: nada_mudou", "impacto: nada_mudou # patch"));
    expect(f.impacto).toBe("nada_mudou");
    const t = parseFragment("x.md", good.replace("titulo: A IA", "titulo: Conserta o #351 da"));
    expect(t.titulo).toContain("#351");
  });

  it.each([
    ["sem frontmatter", "só o corpo"],
    ["frontmatter aberto e não fechado", "---\nimpacto: nada_mudou\nsem fim"],
    ["impacto fora do vocabulário", good.replace("nada_mudou", "minor")],
    ["seção fora do vocabulário", good.replace("secao: corrigido", "secao: removido")],
    ["título vazio", good.replace("titulo: A IA avisa antes de chamar uma pessoa", "titulo:   ")],
    ["corpo vazio", good.split("\n").slice(0, 5).join("\n")],
  ])("Rejects: %s", (_name, text) => {
    expect(() => parseFragment("x.md", text)).toThrow(InvalidFragment);
  });

  it.each([
    ["heading no corpo decapita a seção", "## Adicionado à força"],
    ["um segundo ⚠️ desloca o bloco de atenção", "⚠️ cuidado"],
    ["referência de link no meio aparece crua", "[a]: https://exemplo.test"],
    ["`**` que não fecha vaza asterisco para a tela", "isto é **importante"],
  ])("Rejects body that breaks the screen parser: %s", (_nameLocal, row) => {
    expect(() => parseFragment("x.md", `${good}\n${row}`)).toThrow(InvalidFragment);
  });

  it("exige_acao without a warning block rejects, and vice versa", () => {
    const withoutNotice = good.replace("impacto: nada_mudou", "impacto: exige_acao");
    expect(() => parseFragment("x.md", withoutNotice)).toThrow(/Requer atenção/);

    const noticeWithoutAction = `${good}\n\n## Requer atenção\n\nEdite o .env antes.`;
    expect(() => parseFragment("x.md", noticeWithoutAction)).toThrow(/exige_acao/);
  });

  it("exige_acao keeps the warning separate from body", () => {
    const textLocal = `${good.replace("impacto: nada_mudou", "impacto: exige_acao")}\n\n## Requer atenção\n\nRode \`bash update.sh\` duas vezes.`;
    const f = parseFragment("x.md", textLocal);
    expect(f.atencao).toContain("duas vezes");
    expect(f.corpo).not.toContain("duas vezes");
  });
});

describe("Version number follows declared impact", () => {
  it.each([
    ["nada_mudou", "patch"],
    ["capacidade_nova", "minor"],
    ["exige_acao", "minor"],
  ] as const)("%s produces %s", (impact, expected) => {
    expect(BUMP_BY_IMPACT[impact]).toBe(expected);
    expect(calculateBump([impact])).toBe(expected);
  });

  it("Every vocabulary impact has a bump, never an empty result", () => {
    for (const impactLocal of Impact.options) {
      expect(BUMP_BY_IMPACT[impactLocal], `impacto sem bump: ${impactLocal}`).toBeDefined();
    }
  });

  it("The most severe impact wins regardless of order", () => {
    expect(calculateBump(["nada_mudou", "capacidade_nova"])).toBe("minor");
    expect(calculateBump(["capacidade_nova", "nada_mudou"])).toBe("minor");
    expect(calculateBump(["exige_acao", "nada_mudou", "capacidade_nova"])).toBe("minor");
    expect(calculateBump(["nada_mudou", "nada_mudou"])).toBe("patch");
  });

  it("Major requires an explicit release-cutter request; fragments cannot produce it", () => {
    for (const impactLocal2 of Impact.options) {
      expect(calculateBump([impactLocal2]), impactLocal2).not.toBe("major");
      expect(calculateBump([impactLocal2], true), impactLocal2).toBe("major");
    }
    expect(calculateBump(["exige_acao", "exige_acao"])).toBe("minor");
    expect(nextVersion("1.7.3", calculateBump(["exige_acao"]))).toBe("1.8.0");
    expect(nextVersion("1.7.3", calculateBump(["nada_mudou"], true))).toBe("2.0.0");
  });

  it("No fragment means no release, never an invented patch", () => {
    expect(() => calculateBump([])).toThrow(InvalidFragment);
  });

  it("A bug fix does NOT bump minor — the rule behind the defect", () => {
    expect(nextVersion("1.6.0", calculateBump(["nada_mudou"]))).toBe("1.6.1");
  });

  it.each([
    ["1.6.0", "patch", "1.6.1"],
    ["1.6.1", "minor", "1.7.0"],
    ["1.7.0", "major", "2.0.0"],
    ["v1.6.0", "patch", "1.6.1"],
  ] as const)("%s + %s = %s", (base, bump, expectedLocal) => {
    expect(nextVersion(base, bump)).toBe(expectedLocal);
  });

  it.each(["1.6", "1.6.0-rc1", "latest", ""])("Rejects a base not shaped X.Y.Z: %s", (base) => {
    expect(() => nextVersion(base, "patch")).toThrow(InvalidFragment);
  });
});
