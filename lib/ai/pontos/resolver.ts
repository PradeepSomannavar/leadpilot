/** QUEM GANHA QUANDO CINCO LUGARES OPINAM SOBRE O MESMO PONTO. */
import { PROVEDORES } from "./provedores";
import type { DecisaoDeTranscricao } from "@/lib/messaging/media/escada-de-transcricao";
import { PONTO_POR_ID, type PontoDeIa } from "./registro";

/** De onde a escolha efetiva veio — vai para a tela e para o log. */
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
  // Esta linha é gravada ANTES de a reserva rodar: o desfecho dela ainda não
  // existe, e "nada se perdeu" seria falso quando a reserva também cai.
  economico_coberto_pela_reserva:
    "The cheaper model didn't respond; the call was repeated with the previous model, and the result of that retry appears on its own line.",
  reserva_de_formato:
    "The model chosen for this point returned the result in the wrong format twice; the call was repeated on the agent's model.",
  reserva_do_modelo:
    "The main model wasn't available (quota, server or timeout); the fallback configured on the agent answered this call.",
  padrao_da_organizacao: "Using the organization's default.",
  fixo_do_produto: "The product handles this point on its own — there's no model to choose.",
  // Duas origens, uma por desfecho: a frase única ("se ele está em observação,
  // quem decide é…") não dizia o que aconteceu NAQUELA mensagem.
  jev: "Jev decided.",
  // Não "quem decidiu foi a IA de sempre": a mesma origem vale quando ela
  // falhou (valeu a regra de antes).
  jev_observacao: "Jev observed: its response was logged for comparison, and it didn't decide anything.",
  jev_teste: "Test on the router screen — not included in the comparison.",
  reserva_do_jev: "Jev didn't respond; your regular AI measured in its place.",
  jev_cobriu: "Your regular AI failed, but Jev had already measured this message: nothing was lost.",
};

/** Uma linha de `ai_purpose_bindings`, já filtrada por organização. */
export interface LinhaDeBinding {
  purpose: string;
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
  is_enabled: boolean;
}

/** O que o agente publicado impõe aos pontos que são o próprio agente. */
export interface AgentePublicado {
  provider: string;
  credentialId: string | null;
  model: string | undefined;
}

/** O padrão da organização (`organizations.settings.llm`). */
export interface PadraoDaOrganizacao {
  provider: string;
  defaultModel: string | null;
}

export interface EntradaDaDecisao {
  pontoId: string;
  binding: LinhaDeBinding | null;
  agentePublicado: AgentePublicado | null;
  /** O knob de ambiente daquele ponto, quando existe. */
  modeloDeAmbiente: string | undefined;
  padraoDaOrganizacao: PadraoDaOrganizacao;
  /**
   * O modelo econômico do provedor, para os pontos de
   * `PONTOS_DE_TIER_ECONOMICO`.
   */
  economicoDoProvedor?: (provider: string, modeloAtual: string | null) => string | null;
  /**
   * A escada de transcrição, já decidida por quem TEM OS DADOS — a rota do
   * painel (#2190). Este resolvedor é puro:
   */
  transcricao?: DecisaoDeTranscricao | null;
}

export interface DecisaoDeBinding {
  provider: string;
  modelId: string | null;
  credentialId: string | null;
  baseUrl: string | null;
  origem: OrigemDaEscolha;
  /**
   * O motivo ESCOLHIDO pela origem, em PT-BR, pronto para a tela. Quando
   * existe, ele substitui a frase genérica de `EXPLICACAO_DA_ORIGEM`:
   */
  motivo?: string;
  /**
   * Incoerências que NÃO impedem a chamada, mas que alguém precisa ver. A
   * validação dura acontece na escrita (a API recusa binding
   */
  avisos: string[];
  /**
   * O que valeria SEM a economia — só quando `origem` é
   * `economico_do_provedor`.
   */
  reserva?: { modelId: string; origem: OrigemDaEscolha };
}

/** Os pontos cuja escolha pertence à versão publicada do agente, não ao painel. */
export const PONTOS_DO_AGENTE_PUBLICADO: ReadonlySet<string> = new Set([
  "agent_turn",
  "agent_preview",
  "operator_turn",
]);

/**
 * Os pontos que SÃO o agente — mesmo turno, mesma versão publicada, mesmas
 * ferramentas — mas cujo modelo o painel PODE trocar.
 */
export const PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL: ReadonlySet<string> = new Set([
  "followup_turn",
]);

/**
 * A versão publicada, INTEIRA — os três campos juntos, ou o padrão da org
 * inteiro quando a versão não tem modelo.
 */
function daVersaoPublicada(
  agente: AgentePublicado,
  padrao: PadraoDaOrganizacao,
  avisos: string[],
): DecisaoDeBinding {
  // Versão publicada SEM modelo: o padrão da organização vale INTEIRO.
  if (agente.model === undefined) {
    return {
      provider: padrao.provider,
      modelId: padrao.defaultModel,
      credentialId: null,
      baseUrl: null,
      origem: "padrao_da_organizacao",
      avisos,
    };
  }
  return {
    provider: agente.provider,
    modelId: agente.model,
    credentialId: agente.credentialId,
    baseUrl: null,
    origem: "agente_publicado",
    avisos,
  };
}

/** O binding habilitado, com os avisos que a leitura sabe dar. */
function doBinding(
  binding: LinhaDeBinding,
  ponto: PontoDeIa | undefined,
  modeloDeAmbiente: string | undefined,
  avisos: string[],
): DecisaoDeBinding {
  if (modeloDeAmbiente !== undefined) {
    avisos.push(
      `This point's environment variable is set to "${modeloDeAmbiente}", but the panel's choice takes priority.`,
    );
  }
  avisos.push(...avisosDeCapacidade(ponto, binding.model_id));
  return {
    provider: binding.provider,
    modelId: binding.model_id,
    credentialId: binding.credential_id,
    baseUrl: binding.base_url,
    origem: "binding",
    avisos,
  };
}

/** Modelo e credencial vêm sempre do MESMO lugar. */
/** Os pontos que HERDAM do agente publicado sem serem o agente. */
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
  // migration 0281 — a consulta interna da equipe sobre um caso herda do agente
  // que ABRIU aquele caso (`lib/agent-engine/agent/conversa-do-caso.ts` passa …
  "case_chat",
]);

/**
 * Os pontos que são uma CLASSIFICAÇÃO curta e, sem escolha explícita, usam o
 * modelo mais barato do mesmo provedor em vez do modelo do agente.
 */
export const PONTOS_DE_TIER_ECONOMICO: ReadonlySet<string> = new Set([
  "stage_classifier",
  "jailbreak_detect",
]);

/**
 * Provedores cujo catálogo é CURADO pelo produto (semeado por migration), os
 * únicos em que a escolha automática é segura.
 */
const PROVEDORES_COM_CATALOGO_CURADO: ReadonlySet<string> = new Set(
  PROVEDORES.filter((p) => !p.catalogoSincronizavel).map((p) => p.id),
);

/** Uma linha do catálogo `ai_models`, só com o que a escolha econômica consulta. */
export interface ModeloDoCatalogoEconomico {
  provider: string;
  model_id: string;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  supports_tools: boolean;
  supports_embedding: boolean;
}

/**
 * O modelo mais barato do provedor que ainda é um modelo de CONVERSA, e só se
 * ele for estritamente mais barato que o atual. `null` = fique com o atual.
 */
export function escolherModeloEconomico(
  catalogo: readonly ModeloDoCatalogoEconomico[],
  provider: string,
  modeloAtual: string | null,
  habilitados: readonly string[] = [],
  temPrecoNoMotor?: (modelId: string) => boolean,
): string | null {
  if (!PROVEDORES_COM_CATALOGO_CURADO.has(provider) || modeloAtual === null) return null;
  const doProvedor = catalogo.filter(
    (m) =>
      m.provider === provider &&
      m.supports_tools &&
      !m.supports_embedding &&
      m.input_price_per_million_cents !== null &&
      m.output_price_per_million_cents !== null,
  );
  const atual = doProvedor.find((m) => m.model_id === modeloAtual);
  if (atual === undefined) return null;
  const exigePrecoNoMotor = temPrecoNoMotor !== undefined && temPrecoNoMotor(modeloAtual);
  const candidatos = doProvedor
    .filter((m) => habilitados.length === 0 || habilitados.includes(m.model_id))
    .filter((m) => !exigePrecoNoMotor || temPrecoNoMotor(m.model_id))
    .sort(
      (a, b) =>
        a.input_price_per_million_cents! - b.input_price_per_million_cents! ||
        a.output_price_per_million_cents! - b.output_price_per_million_cents! ||
        b.model_id.localeCompare(a.model_id),
    );
  const maisBarato = candidatos[0];
  if (maisBarato === undefined) return null;
  const maisBaratoQueOAtual =
    maisBarato.input_price_per_million_cents! < atual.input_price_per_million_cents! ||
    (maisBarato.input_price_per_million_cents === atual.input_price_per_million_cents &&
      maisBarato.output_price_per_million_cents! < atual.output_price_per_million_cents!);
  return maisBaratoQueOAtual ? maisBarato.model_id : null;
}

/**
 * Troca o modelo pelo econômico do MESMO provedor e da MESMA credencial,
 * guardando a decisão original como reserva.
 */
function comEconomia(entrada: EntradaDaDecisao, decisao: DecisaoDeBinding): DecisaoDeBinding {
  if (!PONTOS_DE_TIER_ECONOMICO.has(entrada.pontoId) || entrada.economicoDoProvedor === undefined) {
    return decisao;
  }
  if (decisao.baseUrl !== null || decisao.modelId === null) return decisao;
  const economico = entrada.economicoDoProvedor(decisao.provider, decisao.modelId);
  if (economico === null || economico === decisao.modelId) return decisao;
  return {
    ...decisao,
    modelId: economico,
    origem: "economico_do_provedor",
    reserva: { modelId: decisao.modelId, origem: decisao.origem },
  };
}

export function decidirBinding(entrada: EntradaDaDecisao): DecisaoDeBinding {
  const ponto = PONTO_POR_ID.get(entrada.pontoId);
  const avisos: string[] = [];

  // 0 · Pontos FIXOS respondem por si, antes de qualquer cadeia.
  if (ponto?.fixo?.escada) {
    const escada = entrada.transcricao;
    if (!escada) {
      return {
        provider: "",
        modelId: null,
        credentialId: null,
        baseUrl: null,
        origem: "fixo_do_produto",
        motivo: "the transcription ladder was not resolved in this call — there is nothing to announce",
        avisos,
      };
    }
    return {
      provider: escada.anuncio.provider,
      modelId: escada.anuncio.modelId,
      credentialId: null,
      baseUrl: null,
      origem: "fixo_do_produto",
      motivo: escada.motivo,
      avisos,
    };
  }

  if (ponto?.fixo?.usa) {
    // 0.1 · Dentro do fixo, um MENU pode existir (ver o tipo em registro.ts).
    if (ponto.fixo.opcoes && entrada.binding !== null && entrada.binding.is_enabled) {
      const escolhida = ponto.fixo.opcoes.find(
        (o) => o.provider === entrada.binding!.provider && o.modelId === entrada.binding!.model_id,
      );
      if (escolhida) {
        return {
          provider: escolhida.provider,
          modelId: escolhida.modelId,
          credentialId: entrada.binding.credential_id,
          baseUrl: entrada.binding.base_url,
          origem: "binding",
          avisos,
        };
      }
      // A linha salva não é mais uma das opções do menu (o produto removeu uma
      // opção, ou alguém gravou direto pela API).
      avisos.push(
        `The choice saved for "${ponto.rotulo}" is no longer one of the offered options; using the product default.`,
      );
    }
    return {
      provider: ponto.fixo.usa.provider,
      modelId: ponto.fixo.usa.modelId,
      credentialId: null,
      baseUrl: null,
      origem: "fixo_do_produto",
      avisos,
    };
  }

  // 1 · O agente publicado manda nos pontos que são o próprio agente.
  if (PONTOS_DO_AGENTE_PUBLICADO.has(entrada.pontoId) && entrada.agentePublicado !== null) {
    if (entrada.binding !== null && entrada.binding.is_enabled) {
      avisos.push(
        "This point uses the model set in the agent's published version; the dashboard's choice doesn't apply.",
      );
    }
    return daVersaoPublicada(entrada.agentePublicado, entrada.padraoDaOrganizacao, avisos);
  }

  // 1b · O agente escrevendo SOZINHO (`followup_turn`): a escolha do painel
  // vem primeiro;
  if (
    PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.has(entrada.pontoId) &&
    entrada.agentePublicado !== null
  ) {
    if (entrada.binding !== null && entrada.binding.is_enabled) {
      return doBinding(entrada.binding, ponto, undefined, avisos);
    }
    return daVersaoPublicada(entrada.agentePublicado, entrada.padraoDaOrganizacao, avisos);
  }

  // 2 · A escolha explícita do painel.
  if (entrada.binding !== null && entrada.binding.is_enabled) {
    return doBinding(entrada.binding, ponto, entrada.modeloDeAmbiente, avisos);
  }

  // 3 · O knob de ambiente. Herda provider/credencial do padrão da org, que é
  // exatamente o que esse knob sempre pressupôs — ele nasceu quando só havia …
  if (entrada.modeloDeAmbiente !== undefined) {
    return {
      provider: entrada.padraoDaOrganizacao.provider,
      modelId: entrada.modeloDeAmbiente,
      credentialId: null,
      baseUrl: null,
      origem: "variavel_de_ambiente",
      avisos,
    };
  }

  // 3.5 · A herança de quem disparou a chamada.
  const modeloDeQuemChamou = entrada.agentePublicado?.model;
  if (entrada.agentePublicado !== null && modeloDeQuemChamou !== undefined) {
    const quemChamou = entrada.agentePublicado;
    // 3.6 · Classificador: o econômico do provedor de quem chamou (ver
    // `PONTOS_DE_TIER_ECONOMICO`).
    return comEconomia(entrada, {
      provider: quemChamou.provider,
      modelId: modeloDeQuemChamou,
      credentialId: quemChamou.credentialId,
      baseUrl: null,
      origem: "herdado_de_quem_chamou",
      avisos,
    });
  }

  // 4 · O padrão da organização (com o mesmo degrau 3.6 para classificador).
  return comEconomia(entrada, {
    provider: entrada.padraoDaOrganizacao.provider,
    modelId: entrada.padraoDaOrganizacao.defaultModel,
    credentialId: null,
    baseUrl: null,
    origem: "padrao_da_organizacao",
    avisos,
  });
}

/** Avisos sobre capacidade que a leitura consegue dar sem consultar o catálogo. */
function avisosDeCapacidade(ponto: PontoDeIa | undefined, modelId: string): string[] {
  if (ponto === undefined) return [];
  if (ponto.exige.embeddingDims === undefined) return [];
  if (/embed/i.test(modelId)) return [];
  return [
    `This point needs an embedding model, and "${modelId}" doesn't look like one. Searching your material may stop finding the right content.`,
  ];
}
