import { describe, expect, it } from "vitest";

import { CONVERSATION_PROVIDERS, DECISION_PROVIDERS } from "@/lib/ai/pontos/provedores";
import { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";
import { clausulaDeTransferenciaInternacional } from "@/lib/legal/operador";

interface RowMeasurement {
  id: string;

  pais: string;

  sede: string | null;

  paisDeclarado: string | null;

  fonte: { url: string; consultadoEm: string } | null;
}

const MEASURED: readonly RowMeasurement[] = [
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


const CATALOG = [...CONVERSATION_PROVIDERS, ...DECISION_PROVIDERS, ...SERVICE_PROVIDERS];


const WITH_HEADQUARTERS_IN_CATALOG = [
  "anthropic",
  "openai",
  "openai-assinatura",
  "google",
  "openrouter",
  "typesafe",
] as const;

describe("catalog — headquarters and declaration are distinct fields (#4588)", () => {
  it("measured table: each provider with current country, headquarters and declaration", () => {
    const table = CATALOG.map((p) => ({
      id: p.id,
      pais: p.pais,
      sede: p.sede,
      paisDeclarado: p.paisDeclarado,
      fonte: p.fonteDoPais,
    }));
    expect(table).toEqual(MEASURED);
  });

  it("none of six headquarters providers declares country in catalog", () => {
    for (const id of WITH_HEADQUARTERS_IN_CATALOG) {
      const p = CATALOG.find((provider) => provider.id === id);
      expect(p, `${id} sumiu do catálogo`).toBeDefined();
      expect(p?.pais).toBe("US");
      expect(p?.sede, `${id}: a sede registrada é o que o catálogo sabe dele`).toBe("US");


      expect(p?.paisDeclarado, `${id} não publica onde processa`).toBeNull();
      expect(p?.fonteDoPais).toBeNull();
    }
  });

  it("DeepSeek declares country with its own URL and date", () => {
    const deepseek = CATALOG.find((p) => p.id === "deepseek");
    expect(deepseek?.paisDeclarado).toBe("CN");
    expect(deepseek?.fonteDoPais?.url).toMatch(/^https:\/\/cdn\.deepseek\.com\//);
    expect(deepseek?.fonteDoPais?.consultadoEm).toBe("2026-11-12");
  });
});

describe("clause 9 — undeclared providers do not appear as declarants", () => {
  it.each(WITH_HEADQUARTERS_IN_CATALOG)("%s enters through HEADQUARTERS, never as provider declaration", (id) => {
    const text = clausulaDeTransferenciaInternacional([id]);

    expect(text).toContain("headquarters in the United States");

    expect(text).not.toContain("provider's declaration");
    expect(text).not.toContain("as declared by each provider");


    expect(text).not.toContain("12/11/2026");
  });

  it.each([
    ["anthropic", "Anthropic", "there's no declaration of the processing region recorded in the system"],
    ["openai", "OpenAI", "declares data residency per project, and the region depends on the operator's account"],
    ["openai-assinatura", "OpenAI through the subscription", "there's no declaration of the processing region recorded in the system"],
    ["google", "Google", "doesn't declare the processing region"],
    ["openrouter", "OpenRouter", "the processing region varies with each call, depending on the model"],
    ["typesafe", "TypeSafe AI", "there's no declaration of the processing region recorded in the system"],
  ])("%s headquarters row states only catalog-recorded region facts", (id, name, region) => {
    const text = clausulaDeTransferenciaInternacional([id]);

    expect(text).toContain(
      `${name} (headquarters in the United States — of whoever receives the content; ${region}, see the provider's policy)`,
    );
  });

  it("OpenAI never appears as not declaring region", () => {
    const text = clausulaDeTransferenciaInternacional(["openai", "openai-assinatura"]);
    expect(text).not.toContain("doesn't declare");
  });

  it("provider declaring NOTHING still appears with own message", () => {
    const text = clausulaDeTransferenciaInternacional(["requesty"]);

    expect(text).toContain("Requesty (doesn't declare the country; see the provider's policy)");
    expect(text).not.toContain("declaração do provedor");
  });

  it("custom endpoint becomes neither headquarters nor declaration", () => {
    const text = clausulaDeTransferenciaInternacional(["custom"]);

    expect(text).toContain("Custom provider (on the operator's server)");
    expect(text).not.toContain("provider's declaration");
    expect(text).not.toContain("headquarters in the United States");
  });
});

describe("clause 9 — declared provider appears with source and date", () => {
  it("DeepSeek row includes declared country and query date", () => {
    const text = clausulaDeTransferenciaInternacional(["deepseek"]);

    expect(text).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");


    expect(text).not.toContain("Estados Unidos");
  });

  it("with all providers active, only one row is a declaration", () => {
    const text = clausulaDeTransferenciaInternacional(
      CATALOG.filter((p) => p.pais !== "operador").map((p) => p.id),
    );

    expect(text.match(/provider's declaration/g)).toHaveLength(1);
    expect(text).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");


    expect(text.match(/headquarters in the United States/g)).toHaveLength(6);
    expect(text).not.toContain("as declared by each provider");
  });

  it("declaration date comes from provider, not catalog", () => {
    const text = clausulaDeTransferenciaInternacional(["deepseek"]);
    expect(text).toContain("— provider's declaration, consulted on 12/11/2026)");
    expect(text).not.toContain("13/11/2026");
  });
});
