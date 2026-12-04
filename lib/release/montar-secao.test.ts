import { describe, expect, it } from "vitest";

import { extractChangelogSection, markdownParaTextoSimples } from "../system/changelog";
import { parseFragmento } from "./fragmento";
import { aplicarNoChangelog, montarSecao } from "./montar-secao";

const compare = (of: string, to: string) => `https://exemplo.test/compare/${of}...${to}`;

function frag(over: {
  impacto?: string;
  secao?: string;
  titulo?: string;
  corpo?: string;
  atencao?: string;
}) {
  const text = [
    "---",
    `impacto: ${over.impacto ?? "nada_mudou"}`,
    `secao: ${over.secao ?? "corrigido"}`,
    `titulo: ${over.titulo ?? "Um conserto"}`,
    "---",
    "",
    over.corpo ?? "O que estava quebrado voltou a funcionar.",
    ...(over.atencao ? ["", "## Requer atenção", "", over.atencao] : []),
  ].join("\n");
  return parseFragmento("x.md", text);
}

const HEADER = ["# Changelog", "", "## [Não lançado]", "", "## [1.6.0] — 2026-08-26", "", "### Corrigido", "", "- **Algo antigo** ...", ""].join("\n");

describe("Build section — what the VPS SCREEN shows", () => {
  it("The screen parser can read the assembled section", () => {
    const textLocal = aplicarNoChangelog(
      HEADER,
      montarSecao([frag({ titulo: "A IA avisa antes de sair" })], "1.6.1", "2026-08-27"),
      "1.6.0",
      compare,
    );
    const s = extractChangelogSection(textLocal, "1.6.1");
    expect(s).not.toBeNull();
    expect(s?.body).toContain("A IA avisa antes de sair");
  });

  it("All warnings enter one attention block without leaking into body", () => {
    const section = montarSecao(
      [
        frag({ impacto: "exige_acao", titulo: "Primeiro", atencao: "Edite o arquivo A." }),
        frag({ impacto: "exige_acao", titulo: "Segundo", atencao: "Rode o comando B." }),
      ],
      "2.0.0",
      "2026-08-27",
    );
    const s = extractChangelogSection(aplicarNoChangelog(HEADER, section, "1.6.0", compare), "2.0.0")!;

    expect(s.requiresAttention).toContain("Edite o arquivo A.");
    expect(s.requiresAttention).toContain("Rode o comando B.");
    expect(s.body).not.toContain("Edite o arquivo A.");
    expect(s.body).not.toContain("Requires attention");
  });

  it("No markup remains after screen conversion", () => {
    const sectionLocal = montarSecao(
      [frag({ titulo: "Conserto", corpo: "Mexe em `fn_user_org_ids()` e no *fluxo* de envio." })],
      "1.6.1",
      "2026-08-27",
    );
    const s = extractChangelogSection(aplicarNoChangelog(HEADER, sectionLocal, "1.6.0", compare), "1.6.1")!;
    const inScreen = markdownParaTextoSimples(s.body);
    expect(inScreen).not.toMatch(/\*\*/);
    expect(inScreen).toContain("fn_user_org_ids()");
  });

  it("Preserves body verbatim without reflowing broken bold text", () => {
    const bodyLocal = "Primeira linha do parágrafo,\nsegunda linha que continua a frase.";
    const sectionLocal2 = montarSecao([frag({ corpo: bodyLocal })], "1.6.1", "2026-08-27");
    expect(sectionLocal2.texto).toContain("segunda linha que continua a frase.");
    const s = extractChangelogSection(aplicarNoChangelog(HEADER, sectionLocal2, "1.6.0", compare), "1.6.1")!;
    expect(markdownParaTextoSimples(s.body)).toContain("segunda linha que continua a frase.");
  });

  it("The previous section remains intact and reachable", () => {
    const textLocal2 = aplicarNoChangelog(HEADER, montarSecao([frag({})], "1.6.1", "2026-08-27"), "1.6.0", compare);
    expect(extractChangelogSection(textLocal2, "1.6.0")?.body).toContain("Algo antigo");
  });

  it("The unreleased heading remains present and empty", () => {
    const textLocal3 = aplicarNoChangelog(HEADER, montarSecao([frag({})], "1.6.1", "2026-08-27"), "1.6.0", compare);
    expect(textLocal3).toContain("## [Não lançado]");
    expect(extractChangelogSection(textLocal3, "Não lançado")?.body).toBe("");
  });

  it("Dollar-ampersand and backtick prose remains identical rather than corrupted by string replacement", () => {
    const bodyLocal2 = "O padrão $& e o `$`' do shell aparecem literais aqui.";
    const textLocal4 = aplicarNoChangelog(HEADER, montarSecao([frag({ corpo: bodyLocal2 })], "1.6.1", "2026-08-27"), "1.6.0", compare);
    expect(textLocal4).toContain("O padrão $& e o");
    expect(textLocal4).not.toContain("## [Não lançado]## [Não lançado]");
  });

  it("Rewrites reference footer rather than allowing manual references to rot", () => {
    const withFooter = `${HEADER}\n[Não lançado]: https://exemplo.test/compare/v1.5.0...HEAD\n`;
    const textLocal5 = aplicarNoChangelog(withFooter, montarSecao([frag({})], "1.6.1", "2026-08-27"), "1.6.0", compare);
    expect(textLocal5).toContain("[Não lançado]: https://exemplo.test/compare/v1.6.1...HEAD");
    expect(textLocal5).toContain("[1.6.1]: https://exemplo.test/compare/v1.6.0...v1.6.1");
    expect(textLocal5).not.toContain("compare/v1.5.0...HEAD");
  });

  it("Rejects a CHANGELOG without the anchor instead of inserting nowhere", () => {
    expect(() => aplicarNoChangelog("# Changelog\n", montarSecao([frag({})], "1.6.1", "2026-08-27"), "1.6.0", compare)).toThrow(
      /Não lançado/,
    );
  });
});
