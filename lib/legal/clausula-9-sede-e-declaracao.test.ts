import { describe, expect, it } from "vitest";

import { PROVEDORES, PROVEDORES_DE_DECISAO } from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { clausulaDeTransferenciaInternacional } from "@/lib/legal/operador";

interface LinhaMedida {
  id: string;
  /** O código que a tela e o contrato imprimem. */
  pais: string;
  /** Sede registrada pelo catálogo (#4588). */
  sede: string | null;
  /** O que o provedor declara sobre a região de processamento. */
  paisDeclarado: string | null;
  /** A fonte da declaração, quando existe. */
  fonte: { url: string; consultadoEm: string } | null;
}

const MEDIDO: readonly LinhaMedida[] = [
  { id: "anthropic", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  { id: "openai", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  { id: "openai-assinatura", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  { id: "google", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  { id: "openrouter", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  {
    id: "deepseek",
    pais: "CN",
    sede: "CN",
    paisDeclarado: "CN",
    fonte: {
      url: "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
      consultadoEm: "2026-11-12",
    },
  },
  { id: "requesty", pais: "desconhecido", sede: null, paisDeclarado: null, fonte: null },
  { id: "custom", pais: "operador", sede: null, paisDeclarado: null, fonte: null },
  { id: "typesafe", pais: "US", sede: "US", paisDeclarado: null, fonte: null },
  { id: "elevenlabs", pais: "desconhecido", sede: null, paisDeclarado: null, fonte: null },
];

/** O catálogo inteiro, como a cláusula 9 o lê: conversa + decisão + serviço. */
const CATALOGO = [...PROVEDORES, ...PROVEDORES_DE_DECISAO, ...PROVEDORES_DE_SERVICO];

/** Os seis que a cláusula tratava como declarantes sem que tivessem declarado. */
const COM_SEDE_NO_CATALOGO = [
  "anthropic",
  "openai",
  "openai-assinatura",
  "google",
  "openrouter",
  "typesafe",
] as const;

describe("catálogo — sede e declaração são campos diferentes (#4588)", () => {
  it("a tabela medida: cada provedor com o país, a sede e a declaração de hoje", () => {
    const tabela = CATALOGO.map((p) => ({
      id: p.id,
      pais: p.pais,
      sede: p.sede,
      paisDeclarado: p.paisDeclarado,
      fonte: p.fonteDoPais,
    }));
    expect(tabela).toEqual(MEDIDO);
  });

  it("nenhum dos seis provedores da sede tem país declarado no catálogo", () => {
    for (const id of COM_SEDE_NO_CATALOGO) {
      const p = CATALOGO.find((provedor) => provedor.id === id);
      expect(p, `${id} sumiu do catálogo`).toBeDefined();
      expect(p?.pais).toBe("US");
      expect(p?.sede, `${id}: a sede registrada é o que o catálogo sabe dele`).toBe("US");
      // A asserção que o #4588 existe para prender: sem fonte, não há declaração
      // — e o campo novo não pode ser preenchido "de herança" a partir da sede.
      expect(p?.paisDeclarado, `${id} não publica onde processa`).toBeNull();
      expect(p?.fonteDoPais).toBeNull();
    }
  });

  it("a DeepSeek declara, e a declaração tem URL e data próprias", () => {
    const deepseek = CATALOGO.find((p) => p.id === "deepseek");
    expect(deepseek?.paisDeclarado).toBe("CN");
    expect(deepseek?.fonteDoPais?.url).toMatch(/^https:\/\/cdn\.deepseek\.com\//);
    expect(deepseek?.fonteDoPais?.consultadoEm).toBe("2026-11-12");
  });
});

describe("cláusula 9 — quem não declarou não aparece como declarante", () => {
  it.each(COM_SEDE_NO_CATALOGO)("%s entra pela SEDE, nunca como 'declaração do provedor'", (id) => {
    const texto = clausulaDeTransferenciaInternacional([id]);

    expect(texto).toContain("headquarters in the United States");
    // A frase do defeito: "conforme a declaração de cada provedor".
    expect(texto).not.toContain("provider's declaration");
    expect(texto).not.toContain("as declared by each provider");
    // Data de declaração não existe para quem não declarou — e a da DeepSeek
    // (12/11/2026) é o que uma data de declaração parece.
    expect(texto).not.toContain("12/11/2026");
  });

  it.each([
    ["anthropic", "Anthropic", "there's no declaration of the processing region recorded in the system"],
    ["openai", "OpenAI", "declares data residency per project, and the region depends on the operator's account"],
    ["openai-assinatura", "OpenAI through the subscription", "there's no declaration of the processing region recorded in the system"],
    ["google", "Google", "doesn't declare the processing region"],
    ["openrouter", "OpenRouter", "the processing region varies with each call, depending on the model"],
    ["typesafe", "TypeSafe AI", "there's no declaration of the processing region recorded in the system"],
  ])("a linha da sede de %s diz só o que o catálogo registra sobre a região", (id, nome, regiao) => {
    const texto = clausulaDeTransferenciaInternacional([id]);

    expect(texto).toContain(
      `${nome} (headquarters in the United States — of whoever receives the content; ${regiao}, see the provider's policy)`,
    );
  });

  it("a OpenAI nunca aparece como quem não declara a região", () => {
    const texto = clausulaDeTransferenciaInternacional(["openai", "openai-assinatura"]);
    expect(texto).not.toContain("doesn't declare");
  });

  it("provedor que não declara NADA continua aparecendo, com a frase própria", () => {
    const texto = clausulaDeTransferenciaInternacional(["requesty"]);

    expect(texto).toContain("Requesty (doesn't declare the country; see the provider's policy)");
    expect(texto).not.toContain("declaração do provedor");
  });

  it("endpoint próprio não vira sede nem declaração", () => {
    const texto = clausulaDeTransferenciaInternacional(["custom"]);

    expect(texto).toContain("Custom provider (on the operator's server)");
    expect(texto).not.toContain("provider's declaration");
    expect(texto).not.toContain("headquarters in the United States");
  });
});

describe("cláusula 9 — quem declarou aparece com fonte e data", () => {
  it("a DeepSeek leva o país declarado e a data da consulta na própria linha", () => {
    const texto = clausulaDeTransferenciaInternacional(["deepseek"]);

    expect(texto).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");
    // A data do catálogo é da SEDE, e a DeepSeek tem sede: as duas aparecem, e
    // cada uma no seu lugar — a declaração na linha, a conferência no parágrafo.
    expect(texto).not.toContain("Estados Unidos");
  });

  it("com todos os provedores ativos, uma única linha é declaração", () => {
    const texto = clausulaDeTransferenciaInternacional(
      CATALOGO.filter((p) => p.pais !== "operador").map((p) => p.id),
    );

    expect(texto.match(/provider's declaration/g)).toHaveLength(1);
    expect(texto).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");
    // As seis sedes aparecem como sede, e a frase do defeito não volta em
    // nenhuma forma.
    expect(texto.match(/headquarters in the United States/g)).toHaveLength(6);
    expect(texto).not.toContain("as declared by each provider");
  });

  it("a data da declaração sai do provedor, não do catálogo", () => {
    const texto = clausulaDeTransferenciaInternacional(["deepseek"]);
    expect(texto).toContain("— provider's declaration, consulted on 12/11/2026)");
    expect(texto).not.toContain("13/11/2026");
  });
});
