import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  decidirBinding,
  EXPLICACAO_DA_ORIGEM,
  PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL,
  PONTOS_DO_AGENTE_PUBLICADO,
  PONTOS_QUE_HERDAM_DO_AGENTE,
  type AgentePublicado,
  type EntradaDaDecisao,
  type OrigemDaEscolha,
  type LinhaDeBinding,
} from "@/lib/ai/pontos/resolver";

const PATTERN = { provider: "anthropic", defaultModel: "claude-sonnet-5" };

const binding = (over: Partial<LinhaDeBinding> = {}): LinhaDeBinding => ({
  purpose: "stage_classifier",
  provider: "openrouter",
  credential_id: "cred-openrouter",
  model_id: "meta-llama/llama-3.3-70b-instruct",
  base_url: null,
  is_enabled: true,
  ...over,
});

const agent = (over: Partial<AgentePublicado> = {}): AgentePublicado => ({
  provider: "openai",
  credentialId: "cred-openai",
  model: "gpt-5-mini",
  ...over,
});

const entry = (over: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao => ({
  pontoId: "stage_classifier",
  binding: null,
  agentePublicado: null,
  modeloDeAmbiente: undefined,
  padraoDaOrganizacao: PATTERN,
  ...over,
});

describe("precedence between origins", () => {
  it("binding beats environment variable", () => {
    const d = decidirBinding(
      entry({ binding: binding(), modeloDeAmbiente: "claude-haiku-4-5" }),
    );
    expect(d.origem).toBe("binding");
    expect(d.modelId).toBe("meta-llama/llama-3.3-70b-instruct");
  });

  it("binding wins organization standard", () => {
    const d = decidirBinding(entry({ binding: binding() }));
    expect(d.origem).toBe("binding");
    expect(d.provider).toBe("openrouter");
  });

  it("environment variable overrides organization standard", () => {
    const d = decidirBinding(entry({ modeloDeAmbiente: "claude-haiku-4-5" }));
    expect(d.origem).toBe("variavel_de_ambiente");
    expect(d.modelId).toBe("claude-haiku-4-5");
  });

  it("published agent wins binding at points that ARE the agent", () => {
    const d = decidirBinding(
      entry({
        pontoId: "agent_turn",
        binding: binding({ purpose: "agent_turn" }),
        agentePublicado: agent(),
      }),
    );
    expect(d.origem).toBe("agente_publicado");
    expect(d.modelId).toBe("gpt-5-mini");
    expect(d.provider).toBe("openai");
  });

  it("published agent does NOT win binding at other points", () => {


    const d = decidirBinding(
      entry({ binding: binding(), agentePublicado: agent() }),
    );
    expect(d.origem).toBe("binding");
    expect(d.provider).toBe("openrouter");
  });

  it("binding turned off returns the place to whoever comes later", () => {
    const d = decidirBinding(
      entry({
        binding: binding({ is_enabled: false }),
        modeloDeAmbiente: "claude-haiku-4-5",
      }),
    );
    expect(d.origem).toBe("variavel_de_ambiente");
    expect(d.modelId).toBe("claude-haiku-4-5");
  });

  it("without any origin, falls into the organization's standard", () => {
    const d = decidirBinding(entry());
    expect(d.origem).toBe("padrao_da_organizacao");
    expect(d.modelId).toBe("claude-sonnet-5");
    expect(d.provider).toBe("anthropic");
  });
});

describe("model and credential come from the SAME place (PR #151)", () => {
  it("binding takes provider, credential and model together", () => {
    const d = decidirBinding(entry({ binding: binding() }));
    expect(d).toMatchObject({
      provider: "openrouter",
      credentialId: "cred-openrouter",
      modelId: "meta-llama/llama-3.3-70b-instruct",
    });
  });

  it("the published agent takes provider and credential along with the model", () => {
    const d = decidirBinding(
      entry({ pontoId: "agent_turn", agentePublicado: agent() }),
    );
    expect(d.provider).toBe("openai");
    expect(d.credentialId).toBe("cred-openai");
    expect(d.provider).not.toBe(PATTERN.provider);
  });

  it("the environment variable does NOT carry credentials from another provider", () => {
    const d = decidirBinding(entry({ modeloDeAmbiente: "claude-haiku-4-5" }));
    expect(d.provider).toBe(PATTERN.provider);
    expect(d.credentialId).toBeNull();
  });

  it("binding OFF does not leak credential to environment variable", () => {
    const d = decidirBinding(
      entry({
        binding: binding({ is_enabled: false }),
        modeloDeAmbiente: "claude-haiku-4-5",
      }),
    );
    expect(d.origem).toBe("variavel_de_ambiente");
    expect(d.credentialId).toBeNull();
    expect(d.provider).toBe(PATTERN.provider);
    expect(d.baseUrl).toBeNull();
  });

  it("binding OFF does not leak credential to organization default", () => {
    const d = decidirBinding(entry({ binding: binding({ is_enabled: false }) }));
    expect(d.origem).toBe("padrao_da_organizacao");
    expect(d.credentialId).toBeNull();
    expect(d.baseUrl).toBeNull();
  });
});

describe("the decision explains itself", () => {
  it("every possible origin has a written explanation for the user", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/ai/pontos/resolver.ts"),
      "utf-8",
    );
    const union = /export type OrigemDaEscolha =([^;]+);/.exec(source)?.[1] ?? "";
    const origens = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as OrigemDaEscolha);

    expect(origens.length).toBeGreaterThanOrEqual(5);
    for (const o of origens) {
      expect(EXPLICACAO_DA_ORIGEM[o]?.trim().length ?? 0, `origem sem explicação: ${o}`).toBeGreaterThan(0);
    }
  });

  it("warns when the panel is overriding an environment variable", () => {


    const d = decidirBinding(
      entry({ binding: binding(), modeloDeAmbiente: "claude-haiku-4-5" }),
    );
    expect(d.avisos.join(" ")).toContain("claude-haiku-4-5");
  });

  it("warns when the binding does not apply because it is the agent's point", () => {
    const d = decidirBinding(
      entry({
        pontoId: "operator_turn",
        binding: binding({ purpose: "operator_turn" }),
        agentePublicado: agent(),
      }),
    );
    expect(d.avisos).toHaveLength(1);
    expect(d.avisos[0]).toContain("This point uses the model set in the agent's published version; the dashboard's choice doesn't apply.");
  });

  it("does not create a warning when there is no conflict", () => {


    expect(decidirBinding(entry({ binding: binding() })).avisos).toEqual([]);
    expect(decidirBinding(entry()).avisos).toEqual([]);
  });
});

describe("capacity notice that does not require a catalog", () => {
  it("points model that is not embedding at an embedding point", () => {
    const d = decidirBinding(
      entry({
        pontoId: "embedding_consultar",
        binding: binding({ purpose: "embedding_consultar", model_id: "claude-sonnet-5" }),
      }),
    );
    expect(d.avisos.join(" ")).toContain("This point needs an embedding model, and \"claude-sonnet-5\" doesn't look like one.");
  });

  it("accepts embedding model without complaining", () => {
    const d = decidirBinding(
      entry({
        pontoId: "embedding_consultar",
        binding: binding({
          purpose: "embedding_consultar",
          model_id: "openai/text-embedding-3-small",
        }),
      }),
    );
    expect(d.avisos).toEqual([]);
  });

  it("don't complain about conversation model in conversation point", () => {
    const d = decidirBinding(
      entry({ binding: binding({ model_id: "claude-sonnet-5" }) }),
    );
    expect(d.avisos).toEqual([]);
  });
});

describe("the set of published agent points", () => {
  it("contains both agent turns and the preview that uses the same version", () => {
    expect([...PONTOS_DO_AGENTE_PUBLICADO].sort()).toEqual([
      "agent_preview",
      "agent_turn",
      "operator_turn",
    ]);
  });

  it("preview preserves model, provider and version credentials despite binding and environment", () => {
    const d = decidirBinding(entry({
      pontoId: "agent_preview",
      binding: binding({ purpose: "agent_preview" }),
      agentePublicado: agent(),
      modeloDeAmbiente: "claude-haiku-4-5",
    }));
    expect(d).toMatchObject({
      origem: "agente_publicado",
      provider: "openai",
      modelId: "gpt-5-mini",
      credentialId: "cred-openai",
      baseUrl: null,
    });
    expect(d.provider).not.toBe(PATTERN.provider);
    expect(d.provider).not.toBe("openrouter");
    expect(d.credentialId).not.toBe("cred-openrouter");
  });

  it.each(["agent_turn", "operator_turn", "agent_preview"])("without published agent, %s falls to the following origins", (pointId) => {


    const d = decidirBinding(
      entry({ pontoId: pointId, binding: binding({ purpose: pointId }) }),
    );
    expect(d.origem).toBe("binding");
  });
});

describe("followup_turn — panel binding, otherwise the published version", () => {
  const followUp = (over: Partial<LinhaDeBinding> = {}) =>
    binding({ purpose: "followup_turn", provider: "openai", credential_id: "cred-barata", model_id: "gpt-5.6-luna", ...over });
  const agentSonnet = () => agent({ provider: "anthropic", credentialId: "cred-anthropic", model: "claude-sonnet-5" });

  it("with binding enabled: the panel model, with its provider and credentials", () => {
    const d = decidirBinding(entry({ pontoId: "followup_turn", binding: followUp(), agentePublicado: agentSonnet() }));
    expect(d).toMatchObject({
      origem: "binding",
      provider: "openai",
      modelId: "gpt-5.6-luna",
      credentialId: "cred-barata",
      baseUrl: null,
    });

    expect(d.avisos).toEqual([]);
  });

  it("without binding: the ENTIRE published version, with the usual origin", () => {
    const d = decidirBinding(entry({ pontoId: "followup_turn", agentePublicado: agentSonnet() }));
    expect(d).toMatchObject({
      origem: "agente_publicado",
      provider: "anthropic",
      modelId: "claude-sonnet-5",
      credentialId: "cred-anthropic",
      baseUrl: null,
    });
  });

  it("without binding, decides EQUAL to `agent_turn` — the behavior before the point", () => {


    const base = { agentePublicado: agentSonnet(), modeloDeAmbiente: "claude-haiku-4-5" };
    expect(decidirBinding(entry({ pontoId: "followup_turn", ...base }))).toEqual(
      decidirBinding(entry({ pontoId: "agent_turn", ...base })),
    );
  });

  it("binding OFF returns the place to the published version, without leaking its credential", () => {
    const d = decidirBinding(
      entry({ pontoId: "followup_turn", binding: followUp({ is_enabled: false }), agentePublicado: agentSonnet() }),
    );
    expect(d).toMatchObject({ origem: "agente_publicado", provider: "anthropic", modelId: "claude-sonnet-5" });
    expect(d.credentialId).toBe("cred-anthropic");
    expect(d.baseUrl).toBeNull();
  });

  it("the same binding does NOT reach `agent_turn` — the response to the client follows in the published version", () => {


    const d = decidirBinding(
      entry({ pontoId: "agent_turn", binding: followUp({ purpose: "agent_turn" }), agentePublicado: agentSonnet() }),
    );
    expect(d).toMatchObject({ origem: "agente_publicado", modelId: "claude-sonnet-5", provider: "anthropic" });
  });

  it("version published without model: the entire organization's pattern, never the agent provider with the organization's model", () => {
    const d = decidirBinding(
      entry({ pontoId: "followup_turn", agentePublicado: agent({ model: undefined }) }),
    );
    expect(d).toMatchObject({ origem: "padrao_da_organizacao", provider: PATTERN.provider, modelId: PATTERN.defaultModel, credentialId: null });
  });

  it("no published agent: the panel, otherwise the default — the same as `agent_turn` does", () => {
    expect(decidirBinding(entry({ pontoId: "followup_turn", binding: followUp() })).origem).toBe("binding");
    expect(decidirBinding(entry({ pontoId: "followup_turn" })).origem).toBe("padrao_da_organizacao");
  });

  it("the set is exact and does not mix with the other two", () => {


    expect([...PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL]).toEqual(["followup_turn"]);
    for (const p of PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL) {
      expect(PONTOS_DO_AGENTE_PUBLICADO.has(p), `${p} também é ponto travado no agente`).toBe(false);
      expect(PONTOS_QUE_HERDAM_DO_AGENTE.has(p), `${p} também é ponto auxiliar`).toBe(false);
    }
  });
});
