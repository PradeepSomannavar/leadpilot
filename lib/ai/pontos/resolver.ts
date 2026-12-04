
import { PROVEDORES } from "./provedores";
import type { DecisaoDeTranscricao } from "@/lib/messaging/media/escada-de-transcricao";
import { PONTO_POR_ID, type PontoDeIa } from "./registro";


export type OrigemDaEscolha =
  | "fixo_do_produto"
  | "agente_publicado"
  | "binding"
  | "variavel_de_ambiente"
  | "herdado_de_quem_chamou"
  /** Classificador sem escolha explícita: o modelo mais barato do MESMO provedor de quem chamou. */
  | "economico_do_provedor"
  /**
   * Linha de ERRO do modelo econômico que a reserva cobriu: a chamada se
   * repetiu no modelo de antes. Sem origem própria, Execuções mostraria a
   * consequência de negócio da falha num atendimento que seguiu normal.
   */
  | "economico_coberto_pela_reserva"
  /**
   * O fechamento do turno recusado duas vezes no modelo escolhido para o ponto:
   * a 3ª chamada foi ao modelo do agente, por cima do binding (`fecharOTurno`).
   */
  | "reserva_de_formato"
  /**
   * A reserva de MODELO CONFIGURADA na versão do agente atendeu a chamada
   * depois de o principal falhar por cota, servidor ou tempo esgotado (#4600).
   * Linha própria porque o custo e o modelo são OUTROS: sem ela, Execuções
   * mostraria a chamada que falhou e não a que respondeu ao cliente.
   */
  | "reserva_do_modelo"
  | "padrao_da_organizacao"
  /** O Jev mediu e a nota dele decidiu. Também a linha de falha do clima sem reserva (ver Execuções). */
  | "jev"
  /**
   * O Jev respondeu e a resposta dele não decidiu nada: a IA de sempre decidiu,
   * ou, sem ela, a regra de antes. Também a linha de falha do Jev numa tarefa do
   * turno (a manipulação, o roteador, a resposta ao follow-up): o turno seguiu como sem ele (ver Execuções).
   */
  | "jev_observacao"
  /**
   * O clique em "Testar classificação" do roteador: custou (R8), mas não
   * atendeu ninguém nem entra na comparação (R5).
   */
  | "jev_teste"
  /**
   * O Jev estava ligado e não respondeu: a IA de sempre mediu no lugar dele. No
   * roteador decidindo, é a linha de ERRO do Jev que a leva (`lib/ai/decisao/roteador.ts`).
   */
  | "reserva_do_jev"
  /** Observação: a IA de sempre falhou, e a nota do Jev, já medida, decidiu. */
  | "jev_cobriu";

export const EXPLICACAO_DA_ORIGEM: Record<OrigemDaEscolha, string> = {
  agente_publicado: "Set in the agent's published version.",
  binding: "Chosen by you in the providers panel.",
  variavel_de_ambiente: "Set in an environment variable on the installation.",
  herdado_de_quem_chamou:
    "Inherited from whoever triggered the call — the published agent, or the intent router.",
  economico_do_provedor:
    "A cheaper model from the same provider — this task is a short classification and doesn't need the agent's model. Choose another one in the panel if you prefer.",


  economico_coberto_pela_reserva:
    "The cheaper model didn't respond; the call was repeated with the previous model, and the result of that retry appears on its own line.",
  reserva_de_formato:
    "The model chosen for this point returned the result in the wrong format twice; the call was repeated on the agent's model.",
  reserva_do_modelo:
    "The main model wasn't available (quota, server or timeout); the fallback configured on the agent answered this call.",
  padrao_da_organizacao: "Using the organization's default.",
  fixo_do_produto: "The product handles this point on its own — there's no model to choose.",


  jev: "Jev decided.",


  jev_observacao: "Jev observed: its response was logged for comparison, and it didn't decide anything.",
  jev_teste: "Test on the router screen — not included in the comparison.",
  reserva_do_jev: "Jev didn't respond; your regular AI measured in its place.",
  jev_cobriu: "Your regular AI failed, but Jev had already measured this message: nothing was lost.",
};


export interface LinhaDeBinding {
  purpose: string;
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
  is_enabled: boolean;
}


export interface AgentePublicado {
  provider: string;
  credentialId: string | null;
  model: string | undefined;
}


export interface PadraoDaOrganizacao {
  provider: string;
  defaultModel: string | null;
}

export interface EntradaDaDecisao {
  pontoId: string;
  binding: LinhaDeBinding | null;
  agentePublicado: AgentePublicado | null;

  modeloDeAmbiente: string | undefined;
  padraoDaOrganizacao: PadraoDaOrganizacao;

  economicoDoProvedor?: (provider: string, currentModel: string | null) => string | null;

  transcricao?: DecisaoDeTranscricao | null;
}

export interface DecisaoDeBinding {
  provider: string;
  modelId: string | null;
  credentialId: string | null;
  baseUrl: string | null;
  origem: OrigemDaEscolha;

  motivo?: string;

  avisos: string[];

  reserva?: { modelId: string; origem: OrigemDaEscolha };
}


export const PONTOS_DO_AGENTE_PUBLICADO: ReadonlySet<string> = new Set([
  "agent_turn",
  "agent_preview",
  "operator_turn",
]);


export const PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL: ReadonlySet<string> = new Set([
  "followup_turn",
]);


function fromPublishedVersion(
  agent: AgentePublicado,
  defaultValue: PadraoDaOrganizacao,
  warnings: string[],
): DecisaoDeBinding {

  if (agent.model === undefined) {
    return {
      provider: defaultValue.provider,
      modelId: defaultValue.defaultModel,
      credentialId: null,
      baseUrl: null,
      origem: "padrao_da_organizacao",
      avisos: warnings,
    };
  }
  return {
    provider: agent.provider,
    modelId: agent.model,
    credentialId: agent.credentialId,
    baseUrl: null,
    origem: "agente_publicado",
    avisos: warnings,
  };
}


function fromBinding(
  binding: LinhaDeBinding,
  point: PontoDeIa | undefined,
  environmentModel: string | undefined,
  warnings: string[],
): DecisaoDeBinding {
  if (environmentModel !== undefined) {
    warnings.push(
      `This point's environment variable is set to "${environmentModel}", but the panel's choice takes priority.`,
    );
  }
  warnings.push(...capabilityWarnings(point, binding.model_id));
  return {
    provider: binding.provider,
    modelId: binding.model_id,
    credentialId: binding.credential_id,
    baseUrl: binding.base_url,
    origem: "binding",
    avisos: warnings,
  };
}



export const PONTOS_QUE_HERDAM_DO_AGENTE: ReadonlySet<string> = new Set([
  "stage_classifier",
  "jailbreak_detect",
  "promise_semantic",
  "compaction",
  "flush",
  "checkpoint",
  "draft_suggestion",
  "automation_ai_message",
  "prospecting_agent_setup_chat",


  "case_chat",
]);


export const PONTOS_DE_TIER_ECONOMICO: ReadonlySet<string> = new Set([
  "stage_classifier",
  "jailbreak_detect",
]);


const PROVIDERS_WITH_CURATED_CATALOG: ReadonlySet<string> = new Set(
  PROVEDORES.filter((p) => !p.catalogoSincronizavel).map((p) => p.id),
);


export interface ModeloDoCatalogoEconomico {
  provider: string;
  model_id: string;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  supports_tools: boolean;
  supports_embedding: boolean;
}


export function escolherModeloEconomico(
  catalog: readonly ModeloDoCatalogoEconomico[],
  provider: string,
  currentModel: string | null,
  enabled: readonly string[] = [],
  hasEnginePrice?: (modelId: string) => boolean,
): string | null {
  if (!PROVIDERS_WITH_CURATED_CATALOG.has(provider) || currentModel === null) return null;
  const fromProvider = catalog.filter(
    (m) =>
      m.provider === provider &&
      m.supports_tools &&
      !m.supports_embedding &&
      m.input_price_per_million_cents !== null &&
      m.output_price_per_million_cents !== null,
  );
  const current = fromProvider.find((m) => m.model_id === currentModel);
  if (current === undefined) return null;
  const requiresEnginePrice = hasEnginePrice !== undefined && hasEnginePrice(currentModel);
  const candidateItems = fromProvider
    .filter((m) => enabled.length === 0 || enabled.includes(m.model_id))
    .filter((m) => !requiresEnginePrice || hasEnginePrice(m.model_id))
    .sort(
      (a, b) =>
        a.input_price_per_million_cents! - b.input_price_per_million_cents! ||
        a.output_price_per_million_cents! - b.output_price_per_million_cents! ||
        b.model_id.localeCompare(a.model_id),
    );
  const cheapest = candidateItems[0];
  if (cheapest === undefined) return null;
  const cheaperThanCurrent =
    cheapest.input_price_per_million_cents! < current.input_price_per_million_cents! ||
    (cheapest.input_price_per_million_cents === current.input_price_per_million_cents &&
      cheapest.output_price_per_million_cents! < current.output_price_per_million_cents!);
  return cheaperThanCurrent ? cheapest.model_id : null;
}


function withSavings(input: EntradaDaDecisao, decision: DecisaoDeBinding): DecisaoDeBinding {
  if (!PONTOS_DE_TIER_ECONOMICO.has(input.pontoId) || input.economicoDoProvedor === undefined) {
    return decision;
  }
  if (decision.baseUrl !== null || decision.modelId === null) return decision;
  const economical = input.economicoDoProvedor(decision.provider, decision.modelId);
  if (economical === null || economical === decision.modelId) return decision;
  return {
    ...decision,
    modelId: economical,
    origem: "economico_do_provedor",
    reserva: { modelId: decision.modelId, origem: decision.origem },
  };
}

export function decidirBinding(input: EntradaDaDecisao): DecisaoDeBinding {
  const point = PONTO_POR_ID.get(input.pontoId);
  const warnings: string[] = [];


  if (point?.fixo?.escada) {
    const fallbackChain = input.transcricao;
    if (!fallbackChain) {
      return {
        provider: "",
        modelId: null,
        credentialId: null,
        baseUrl: null,
        origem: "fixo_do_produto",
        motivo: "the transcription ladder was not resolved in this call — there is nothing to announce",
        avisos: warnings,
      };
    }
    return {
      provider: fallbackChain.anuncio.provider,
      modelId: fallbackChain.anuncio.modelId,
      credentialId: null,
      baseUrl: null,
      origem: "fixo_do_produto",
      motivo: fallbackChain.motivo,
      avisos: warnings,
    };
  }

  if (point?.fixo?.usa) {

    if (point.fixo.opcoes && input.binding !== null && input.binding.is_enabled) {
      const chosen = point.fixo.opcoes.find(
        (o) => o.provider === input.binding!.provider && o.modelId === input.binding!.model_id,
      );
      if (chosen) {
        return {
          provider: chosen.provider,
          modelId: chosen.modelId,
          credentialId: input.binding.credential_id,
          baseUrl: input.binding.base_url,
          origem: "binding",
          avisos: warnings,
        };
      }


      warnings.push(
        `The choice saved for "${point.rotulo}" is no longer one of the offered options; using the product default.`,
      );
    }
    return {
      provider: point.fixo.usa.provider,
      modelId: point.fixo.usa.modelId,
      credentialId: null,
      baseUrl: null,
      origem: "fixo_do_produto",
      avisos: warnings,
    };
  }


  if (PONTOS_DO_AGENTE_PUBLICADO.has(input.pontoId) && input.agentePublicado !== null) {
    if (input.binding !== null && input.binding.is_enabled) {
      warnings.push(
        "This point uses the model set in the agent's published version; the dashboard's choice doesn't apply.",
      );
    }
    return fromPublishedVersion(input.agentePublicado, input.padraoDaOrganizacao, warnings);
  }



  if (
    PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.has(input.pontoId) &&
    input.agentePublicado !== null
  ) {
    if (input.binding !== null && input.binding.is_enabled) {
      return fromBinding(input.binding, point, undefined, warnings);
    }
    return fromPublishedVersion(input.agentePublicado, input.padraoDaOrganizacao, warnings);
  }


  if (input.binding !== null && input.binding.is_enabled) {
    return fromBinding(input.binding, point, input.modeloDeAmbiente, warnings);
  }



  if (input.modeloDeAmbiente !== undefined) {
    return {
      provider: input.padraoDaOrganizacao.provider,
      modelId: input.modeloDeAmbiente,
      credentialId: null,
      baseUrl: null,
      origem: "variavel_de_ambiente",
      avisos: warnings,
    };
  }


  const callerModel = input.agentePublicado?.model;
  if (input.agentePublicado !== null && callerModel !== undefined) {
    const caller = input.agentePublicado;


    return withSavings(input, {
      provider: caller.provider,
      modelId: callerModel,
      credentialId: caller.credentialId,
      baseUrl: null,
      origem: "herdado_de_quem_chamou",
      avisos: warnings,
    });
  }


  return withSavings(input, {
    provider: input.padraoDaOrganizacao.provider,
    modelId: input.padraoDaOrganizacao.defaultModel,
    credentialId: null,
    baseUrl: null,
    origem: "padrao_da_organizacao",
    avisos: warnings,
  });
}


function capabilityWarnings(point: PontoDeIa | undefined, modelId: string): string[] {
  if (point === undefined) return [];
  if (point.exige.embeddingDims === undefined) return [];
  if (/embed/i.test(modelId)) return [];
  return [
    `This point needs an embedding model, and "${modelId}" doesn't look like one. Searching your material may stop finding the right content.`,
  ];
}
