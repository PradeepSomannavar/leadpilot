import { describe, expect, it } from "vitest";

import { classifyGraphError } from "@/lib/plataformas-de-anuncio/meta/insights";

describe("token — alguém precisa colar um token novo", () => {
  it.each([
    [190, "OAuth access token inválido"],
    [102, "sessão inválida"],
    [463, "token expirado"],
    [467, "token revogado"],
  ])("código %i é token_invalido (%s)", (codigo) => {
    expect(classifyGraphError(400, codigo)).toBe("token_invalido");
  });

  it("401 sem código conhecido também é token", () => {
    expect(classifyGraphError(401, null)).toBe("token_invalido");
  });
});

describe("permissão — token novo com o mesmo escopo NÃO resolve", () => {
  it.each([10, 200, 272, 294])("código %i é permissao_insuficiente", (codigo) => {
    expect(classifyGraphError(403, codigo)).toBe("permissao_insuficiente");
  });

  it("não é confundido com token: a tela precisa citar ads_read", () => {
    expect(classifyGraphError(403, 200)).not.toBe("token_invalido");
  });
});

describe("cota — esperar resolve, e a tela precisa dizer isso", () => {
  it.each([4, 17, 32, 613, 80000, 80004])("código %i é limite_de_chamadas", (codigo) => {
    expect(classifyGraphError(400, codigo)).toBe("limite_de_chamadas");
  });

  it("não vira token_invalido — senão o operador troca a credencial à toa", () => {
    expect(classifyGraphError(400, 613)).not.toBe("token_invalido");
  });
});

describe("campo inválido — bug nosso, não do operador", () => {
  it("código 100 tem classe própria", () => {
    expect(classifyGraphError(400, 100)).toBe("campo_invalido");
  });

  it("não é tratado como transitório: 'tente mais tarde' desperdiça o dia dele", () => {
    expect(classifyGraphError(400, 100)).not.toBe("transitorio");
  });
});

describe("transitório — tentar de novo resolve", () => {
  it.each([500, 502, 503])("status %i sem código é transitorio", (status) => {
    expect(classifyGraphError(status, null)).toBe("transitorio");
  });

  it("5xx COM código de cota continua sendo cota", () => {
    expect(classifyGraphError(500, 613)).toBe("limite_de_chamadas");
  });

  it("4xx desconhecido que não é 401/403 cai em transitorio", () => {
    expect(classifyGraphError(400, 999999)).toBe("transitorio");
  });
});
