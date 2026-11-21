import { describe, expect, it } from "vitest";

import {
  PISO_DA_BUSCA,
  buscaValeConsulta,
  normalizarTermoDeBusca,
} from "@/lib/inbox/termo-de-busca";

describe("o termo de busca tolera como gente digita", () => {
  it("espaço simples vira curinga", () => {
    expect(normalizarTermoDeBusca("Paulo Jr")).toBe("Paulo*Jr");
  });

  it("espaço DUPLO não vira dois curingas nem quebra", () => {
    expect(normalizarTermoDeBusca("Paulo  Lima")).toBe("Paulo*Lima");
  });

  it("vírgula e espaço juntos colapsam num curinga só", () => {
    expect(normalizarTermoDeBusca("Paulo, Jr")).toBe("Paulo*Jr");
  });

  it("as três formas produzem O MESMO termo, E ele é o curinga", () => {
    const a = normalizarTermoDeBusca("Paulo Jr");
    expect(normalizarTermoDeBusca("Paulo  Jr")).toBe(a);
    expect(normalizarTermoDeBusca("Paulo, Jr")).toBe(a);
    expect(normalizarTermoDeBusca("Paulo;Jr")).toBe(a);
    expect(a).toContain("*");
  });

  it("CONTROLE: o termo continua FILTRANDO — não vira curinga universal", () => {
    // Sem este par, "troque tudo por *" passaria em todos os casos acima.
    const s = normalizarTermoDeBusca("Paulo, Jr");
    expect(s).toContain("Paulo");
    expect(s).toContain("Jr");
    expect(s.replace(/\*/g, "").trim()).not.toBe("");
  });

  it("CONTROLE: uma palavra só não ganha curinga nenhum", () => {
    expect(normalizarTermoDeBusca("Paulo")).toBe("Paulo");
  });

  it("bordas são aparadas, não viram curinga", () => {
    expect(normalizarTermoDeBusca("  Paulo Jr  ")).toBe("Paulo*Jr");
  });
});

describe("termo que não sobra nada depois de normalizado não vale consulta", () => {
  it("só pontuação NÃO vale consulta, mesmo passando do piso em caracteres", () => {
    expect(", ,".length).toBeGreaterThan(PISO_DA_BUSCA);
    expect(normalizarTermoDeBusca(", ,")).toBe("");
    expect(buscaValeConsulta(", ,")).toBe(false);
  });

  it("só espaço não vale consulta", () => {
    expect(buscaValeConsulta("     ")).toBe(false);
  });

  it("abaixo do piso não vale consulta", () => {
    expect(buscaValeConsulta("a")).toBe(false);
  });

  it("CONTROLE: termo de verdade VALE consulta", () => {
    // Sem este caso, uma implementação que recusasse tudo passaria nos de cima.
    expect(buscaValeConsulta("Paulo Jr")).toBe(true);
    expect(buscaValeConsulta("ab")).toBe(true);
  });

  it("CONTROLE: telefone com pontuação continua valendo", () => {
    // A busca por telefone é o caminho que esta instalação mediu como o mais
    // certeiro. Ele não pode ser vítima da normalização.
    expect(buscaValeConsulta("(15) 99259-4261")).toBe(true);
    expect(buscaValeConsulta("+55 15 99259-4261")).toBe(true);
  });
});

describe("termo de busca não devolve a lista inteira pelo parêntese (#1895)", () => {
  it("'()' NÃO vale consulta", () => {
    expect(buscaValeConsulta("()")).toBe(false);
  });

  it("parêntese aberto não vale consulta", () => {
    expect(buscaValeConsulta("((")).toBe(false);
    expect(buscaValeConsulta("(a")).toBe(false);
  });

  it("CONTROLE: parêntese com conteúdo real continua valendo", () => {
    // Sem estes, uma implementação que recusasse qualquer parêntese passaria.
    expect(buscaValeConsulta("paulo (jr)")).toBe(true);
    expect(buscaValeConsulta("(15) 99259")).toBe(true);
  });
});

describe("termo de busca não devolve a lista inteira pelo asterisco (#1935)", () => {
  it("'**' NÃO vale consulta", () => {
    expect(buscaValeConsulta("**")).toBe(false);
  });

  it("asterisco com conteúdo mínimo por baixo não vale", () => {
    expect(buscaValeConsulta("s*")).toBe(false);
    expect(buscaValeConsulta("*")).toBe(false);
  });

  it("CONTROLE: nome com conteúdo real continua valendo", () => {
    // Sem estes, uma implementação que recusasse qualquer termo passaria.
    expect(buscaValeConsulta("sabrina")).toBe(true);
    expect(buscaValeConsulta("paulo jr")).toBe(true);
  });
});
