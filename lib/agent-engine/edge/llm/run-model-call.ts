import { guardServiceTools } from "@/lib/atendimento/fronteira-server";
/**
 * SEAM ÚNICO de chamada de modelo: TODA chamada de LLM do harness passa por
 * runModelCall — agente, classificadores auxiliares e compaction usam esta MESMA …
 */
import { createHash } from 'node:crypto';

import { generateText, stepCountIs, streamText, type ModelMessage, type StopCondition, type ToolSet } from 'ai';
import type pg from 'pg';
import { z } from 'zod';

import { PROVEDOR_POR_ASSINATURA } from '@/lib/ai/pontos/provedores';
import { chamarComRetryUnicoEm401 } from '@/lib/ai/pontos/renovacao-da-assinatura';
import { sincronizarAvisoDaAssinatura } from '@/lib/ai/credenciais/aviso-da-assinatura';
import { renovarAssinaturaNoTurno, lerLoginCodex } from '@/lib/ai/credenciais/login-codex';
import { createAdminClient } from '@/lib/supabase/admin';
import { PONTO_POR_ID } from '@/lib/ai/pontos/registro';
// O par (provedor, modelo) é a mesma régua em TODOS os caminhos de execução:
import { ParProvedorModeloInvalidoError, validarParProvedorModelo } from '@/lib/ai/par-provedor-modelo';
import { decidirQuedaDoProvedor, decidirQuedaDoModeloDeReserva } from '@/lib/ai/pontos/reserva-da-assinatura';
import { scrubMessage } from '@/lib/sentry/scrub';
import { identificarConteudoBloqueado } from './conteudo-bloqueado';

import type { Logger } from '../../obs/logger';
import { decidirParaOSeam, marcarEconomicoQueFalhou } from './binding-do-ponto';
import type { DecisaoDeBinding } from '@/lib/ai/pontos/resolver';
import {
  resolveOrgLlmConfig,
  temChaveDeReserva,
  type LlmEdgeConfig,
  type OrcamentoDaOrg,
  type OrgLlmConfig,
  type OrigemDaChaveLlm,
} from './credentials';
import {
  AVISO_CORPO,
  AVISO_TITULO,
  BLOQUEIO_TITULO,
  CORPO_TETO_DO_PLANO,
  corpoDoBloqueio,
  decidirOrcamento,
  decidirTetoDoPlano,
  lerTetoDoPlano,
  MOTIVO_TETO_DO_PLANO,
  TITULO_TETO_DO_PLANO,
  normalizarModoDeOrcamento,
  LIMIAR_PADRAO_PCT,
  SQL_ORCAMENTO,
  type ChaveDeOrcamento,
} from './orcamento';
import { corpoComoObjeto, custoInformadoPeloOpenRouter, custoTerraPorPassos, costCents, gravacaoDeUmaHora } from './pricing';
import { custoDoModeloForaDoMotor } from './pricing-do-catalogo';
import { chaveDeOrcamentoDaInstalacao } from '../../../instalacao/comportamento';
import { cobrancaLigadaComMemo } from '../../../instalacao/modulos';
import { createDefaultRegistry, ehOpenRouterOficial, type ProviderRegistry } from './providers';
import { buildStablePrefix } from './stable-prefix';
import { chamadaPeloNomeDoCatalogo } from './chamada-pelo-nome-do-catalogo';
import { medirComposicao } from './composicao';
import {
  degrauDoEnderecoProprio,
  prazoLegivel,
  RECUSA_A_PARTIR_DE,
} from './prazo-do-endereco-proprio';

// Call sites FORA da camada importam os tipos daqui — nunca de 'ai' direto
// (o seam é a única porta). `tool` idem:
export { tool } from 'ai';
export type { ModelMessage, ToolSet } from 'ai';
export type { LlmEdgeConfig } from './credentials';
export { llmEdgeConfigFromEnv, LlmNotConfiguredError } from './credentials';

/** Teto mensal da org esgotado — runs recusados ANTES do provider (zero tokens). */
export class LlmBudgetExceededError extends Error {
  override readonly name = 'llm_budget_exceeded';
  /**
   * Veto PERMANENTE de negócio, não incidente de sistema — tentar de novo daqui
   * a um minuto dá o mesmo resultado, porque o gasto não diminui sozinho.
   */
  readonly terminal = true;
  /** `motivo` só muda no teto do PLANO (`MOTIVO_TETO_DO_PLANO`); o padrão é o do orçamento da org. */
  constructor(
    motivo = 'the organization\'s monthly AI budget was reached — call refused before a single byte went to the provider; adjust the cap in AI Usage › Budget, turn off the protection, or wait for the month to turn (agent_inbox_items kind=budget_exceeded)',
  ) {
    super(motivo);
  }
}

/** Provider da config sem entrada no registry — erro de config, nunca fallback. */
export class LlmProviderUnknownError extends Error {
  override readonly name = 'llm_provider_unknown';
  constructor(provider: string) {
    super(`unknown LLM provider in the org's config: ${provider}`);
  }
}

/** Modelo pedido fora de enabled_models da org. */
export class LlmModelNotEnabledError extends Error {
  override readonly name = 'llm_model_not_enabled';
  constructor(model: string) {
    super(`model not enabled for the org (enabled_models): ${model}`);
  }
}

/**
 * Endereço próprio escolhido pela ORGANIZAÇÃO + chave da INSTALAÇÃO: a chamada
 * é recusada antes de sair byte (decisão 22-a do dono do produto).
 */
export class LlmEnderecoExigeChaveDaEmpresaError extends Error {
  override readonly name = 'llm_endereco_exige_chave_da_empresa';
  constructor() {
    super(
      'the AI address set for this company is only used with its own key, and it has no key saved for this provider — the installation\'s key isn\'t sent to an address chosen by the company; add the company\'s key in AI Agent › Providers, or remove the custom address to go back to the installation\'s default provider',
    );
  }
}

/**
 * O título do aviso na Central. Constante exportada porque é também a chave de
 * dedup: o aviso usa `kind='other'` sem referência (ver `recusarEndereco…`).
 */
export const TITULO_ENDERECO_SEM_CHAVE_DA_EMPRESA =
  'The AI refused to use this company\'s custom address without its key';

/**
 * O título da fase de AVISO — antes do prazo, a chamada SEGUE, e dizer
 * "recusou" seria falso na tela de quem administra.
 */
export const TITULO_ENDERECO_SEM_CHAVE_PRAZO =
  `The AI will stop using this company's custom address without its key on ${prazoLegivel()}`;

/** O corpo do aviso — só o HOST do endereço, nunca a URL inteira. */
export function corpoDoAvisoDeEnderecoSemChave(d: {
  purpose: string;
  provider: string;
  baseUrl: string;
  /** `avisa` antes do prazo (a chamada seguiu), `recusa` depois dele. */
  degrau: 'avisa' | 'recusa';
}): string {
  const ponto = PONTO_POR_ID.get(d.purpose)?.rotulo ?? d.purpose;
  // Só o host: uma URL pode carregar usuário e senha (`https://u:s@host`) ou um
  // token na query, e este corpo é lido por qualquer pessoa da equipe.
  let destino = 'a custom address';
  try {
    destino = `a custom address (${new URL(d.baseUrl).host})`;
  } catch {
    // Endereço que nem é URL: o aviso segue sem o host, que é detalhe.
  }
  return (
    `The "${ponto}" point is set in AI Agent › Providers to ${destino}, but this company doesn't have a saved and validated ${d.provider} key. The installation's AI key — the one that pays the bill for all companies on this server — isn't sent to an address chosen by a company. ${(d.degrau === 'recusa'
      ? "The call was refused before going out. Until this is fixed, calls from that point keep being refused; when the point is part of the conversation, the agent stops replying to this company's customers. "
      : `The call WENT THROUGH this time, but that has a deadline: from ${prazoLegivel()} on it will be refused, and when the point is part of the conversation the agent stops replying to this company's customers. Fix it before that date. `)}To fix it: add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider.`
  );
}

// Whitelist de params da org (jsonb livre no DB → só o que o seam entende passa).
const paramsSchema = z
  .object({
    temperature: z.number().optional(),
    topP: z.number().optional(),
    topK: z.number().int().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
  })
  .passthrough();

/**
 * Teto de saída quando nem a organização (`settings.llm.params.maxOutputTokens`)
 * nem a chamada dizem um.
 */
export const TETO_DE_SAIDA_PADRAO = 4096;

export function tetoDeSaida(daOrganizacao: number | undefined, daChamada: number | undefined): number {
  const base = daOrganizacao ?? TETO_DE_SAIDA_PADRAO;
  return daChamada === undefined ? base : Math.min(base, daChamada);
}

/**
 * O `maxOutputTokens` de `settings.llm.params`, para quem chama o provedor fora
 * deste seam (a visão de mídia).
 */
export function tetoDeSaidaDaOrganizacao(params: Record<string, unknown>): number | undefined {
  const lido = paramsSchema.shape.maxOutputTokens.safeParse(params.maxOutputTokens);
  return lido.success ? lido.data : undefined;
}

/** Provedores em que `reasoning: 'none'` foi conferido contra a API real (#2904). */
const PROVEDORES_COM_RACIOCINIO_NENHUM_MEDIDO: ReadonlySet<string> = new Set(['anthropic', 'openai']);

export interface RunModelCallInput {
  tenantId: string;
  leadId?: string | null;
  jobId?: string | null;
  variantId?: string | null;
  /**
   * De QUEM é esta execução — `ai_agents.id` do agente publicado que está no
   * turno.
   */
  agentId?: string | null;
  /** O run de PRÉVIA (`ai_agent_runs.id`) que causou esta chamada (#4426). */
  previewRunId?: string | null;
  /** atribuição de custo: 'agent_turn' (default) | 'classifier' | 'compaction' | 'connection_test' */
  purpose?: string;
  system?: string;
  messages: ModelMessage[];
  tools?: ToolSet;
  /**
   * Override do modelo default da org — é como classificador/compaction usam um
   * modelo pequeno pela MESMA camada.
   */
  model?: string;
  /** Teto do loop de tool-calls do generateText (vira stopWhen: stepCountIs). */
  maxSteps?: number;
  /**
   * Encerra o loop quando o predicado for verdadeiro ao fim de uma etapa (além
   * do teto de `maxSteps`). É predicado, e não nome de tool, de propósito:
   */
  pararQuando?: StopCondition<ToolSet>;
  /** Teto por chamada auxiliar; nunca aumenta o limite configurado pela organização. */
  maxOutputTokens?: number;
  /** Raciocínio pedido NESTA chamada, na opção portátil do AI SDK (`reasoning`). */
  reasoning?: 'none';
  /** Cancelamento propagado pelo chamador; a falha continua registrada em llm_calls. */
  abortSignal?: AbortSignal;
  /**
   * Override de provider/credencial vindo da versão PUBLICADA do agente (Fase
   * 2B) — resolvido no seam, nunca no call site. Sem ele, config da org.
   */
  llmOverride?: import('./credentials').LlmResolveOverride;
  /**
   * Só o fechamento do turno: repete no modelo do agente depois de duas recusas
   * de formato no modelo do ponto (`fecharOTurno`, em `agent/abertura/checkpoint.ts`). …
   */
  reservaDeFormato?: true;
}

/**
 * A decisão da reserva de formato: o modelo, o provedor e a credencial do
 * agente — os mesmos três que a herança daria sem binding —, com origem própria …
 */
function decisaoDaReservaDeFormato(
  input: RunModelCallInput,
  purpose: string,
  padrao: { provider: string },
): DecisaoDeBinding {
  if (purpose !== 'checkpoint' || input.llmOverride === undefined || input.model === undefined) {
    throw new Error('reservaDeFormato only exists for the turn closing, with the model and the agent\'s override');
  }
  return {
    provider: input.llmOverride.provider ?? padrao.provider,
    modelId: input.model,
    credentialId: input.llmOverride.credentialId ?? null,
    baseUrl: null,
    origem: 'reserva_de_formato',
    avisos: [],
  };
}

export interface RunModelCallDeps {
  registry?: ProviderRegistry;
  log?: Logger;
  /** O relógio, injetável por causa do degrau de `./prazo-do-endereco-proprio`: */
  agora?: Date;
  /**
   * A espera entre as espiadas da renovação EM CURSO (#4361). Injetável pelo
   * mesmo motivo do `agora`:
   */
  dormir?: (ms: number) => Promise<void>;
}

/**
 * O subconjunto do `GenerateTextResult` que o motor deste seam CONSUME — e a
 * régua que o ramo da assinatura tem de satisfazer campo a campo.
 */
export type ResultadoDoModeloDoSeam = Pick<
  Awaited<ReturnType<typeof generateText>>,
  'text' | 'usage' | 'response' | 'responseMessages' | 'steps' | 'toolCalls' | 'finishReason'
>;

/**
 * O `usage` cru do provedor em cada passo do laço de ferramentas — é onde mora a
 * divisão da gravação de cache por TTL.
 */
export function usosCrusDosPassos(result: { usage: { raw?: unknown }; steps?: ReadonlyArray<{ usage?: { raw?: unknown } }> }): unknown[] {
  const dosPassos = (result.steps ?? []).map((s) => s.usage?.raw).filter((r) => r !== undefined);
  return dosPassos.length > 0 ? dosPassos : [result.usage.raw];
}

/**
 * Texto do aviso de limiar. É PONTEIRO, não retrato: manda ver os números na
 * tela em vez de congelar um "80%" que envelhece no mesmo minuto em que o gasto …
 */

/** Só o que a linha de recusa em `llm_calls` grava — quem chama de fora do seam não tem mensagens. */
export type RastroDaChamada = Pick<
  RunModelCallInput,
  'tenantId' | 'leadId' | 'jobId' | 'variantId' | 'agentId' | 'previewRunId'
>;

/** O que o statement do gate devolve — uma ida ao banco, um snapshot. */
interface LinhaDoOrcamento {
  teto: number | string | null;
  modo: string | null;
  efetivo_em: Date | null;
  limiar_pct: number | string | null;
  /** `numeric` do Postgres chega como STRING no node-pg. Sempre coagir. */
  gasto: string | number | null;
  avisado_antes: boolean | null;
}

/** O GATE — lê o estado, deixa `decidirOrcamento` decidir, e executa o veredito. */
/** O que o gate recebe do seam. */
export interface EntradaDoGate {
  db: pg.Pool;
  organizationId: string;
  /** Só para o atalho de custo. A decisão usa o snapshot de `SQL_ORCAMENTO`. */
  orcamentoDaConfig: OrcamentoDaOrg;
  orcamentoIndisponivelPorque: string | null;
  chave: ChaveDeOrcamento;
  /** De QUEM é a chave carregada — o teto do plano só vincula a da instalação. */
  origemDaChave: OrigemDaChaveLlm;
  purpose: string;
  provider: string;
  model: string;
  origem: string;
  input: RastroDaChamada;
  log?: Logger;
}

/**
 * Exportado para o worker de mídia: a visão de imagem chama o provedor fora
 * deste seam (`workers/media-derive-worker.ts`) e precisa da MESMA recusa …
 */
export async function aplicarOrcamento(d: EntradaDoGate): Promise<void> {
  const comum = { organization_id: d.organizationId, purpose: d.purpose };
  const inicio = Date.now();

  // (1) A alavanca de emergência vem antes dos DOIS tetos. Decisão D-9 da
  // cobrança do revendedor:
  if (d.chave === 'off') {
    return;
  }

  // (2) O TETO DO PLANO, antes do orçamento da org: o `modo 'off'` dela não
  // desliga o que o dono da instalação vende.
  if (d.origemDaChave === 'chave_da_instalacao' && (await cobrancaLigadaComMemo(d.db))) {
    const plano = await lerTetoDoPlano(d.db, d.organizationId);
    if ('indisponivel' in plano) {
      d.log?.warn('llm: teto do plano não pôde ser lido — a chamada SEGUE sem ele', {
        ...comum,
        causa: plano.indisponivel,
      });
    } else if (
      decidirTetoDoPlano({
        tetoUsdCents: plano.tetoUsdCents,
        gastoUsdCents: plano.gastoUsdCents,
        origemDaChave: d.origemDaChave,
        purpose: d.purpose,
        chave: d.chave,
      }).acao === 'bloquear'
    ) {
      await recusarPorTeto(d, {
        refKind: 'plano',
        titulo: TITULO_TETO_DO_PLANO,
        corpo: CORPO_TETO_DO_PLANO,
        erro: new LlmBudgetExceededError(MOTIVO_TETO_DO_PLANO),
        gastoCents: plano.gastoUsdCents,
        tetoCents: plano.tetoUsdCents ?? 0,
        inicio,
      });
    }
  }

  // (3) O orçamento da ORGANIZAÇÃO — o de sempre.
  if (d.orcamentoIndisponivelPorque !== null) {
    d.log?.warn('llm: orçamento não pôde ser lido — a chamada SEGUE sem teto', {
      ...comum,
      causa: d.orcamentoIndisponivelPorque,
    });
    return;
  }
  if (d.orcamentoDaConfig.modo === 'off') {
    return;
  }

  let linha: LinhaDoOrcamento | undefined;
  try {
    const { rows } = await d.db.query<LinhaDoOrcamento>(SQL_ORCAMENTO, [
      d.organizationId,
      AVISO_TITULO,
      AVISO_CORPO,
    ]);
    linha = rows[0];
  } catch (err) {
    d.log?.warn('llm: consulta de orçamento falhou — a chamada SEGUE sem teto', {
      ...comum,
      ...normalizarErro(err),
    });
    return;
  }
  if (linha === undefined) {
    // `select` de CTEs escalares sempre devolve uma linha; zero linhas aqui é
    // um mundo que não deveria existir, e nele a resposta segue sendo a frouxa.
    d.log?.warn('llm: consulta de orçamento não devolveu linha — a chamada SEGUE', comum);
    return;
  }

  const gastoCents = Number(linha.gasto ?? 0);
  const tetoCents = Number(linha.teto ?? 0);
  const veredito = decidirOrcamento({
    modo: normalizarModoDeOrcamento(linha.modo),
    tetoCents,
    gastoCents,
    efetivoEm: linha.efetivo_em ?? null,
    agora: new Date(),
    purpose: d.purpose,
    chave: d.chave,
    limiarPct: Number(linha.limiar_pct ?? LIMIAR_PADRAO_PCT),
    avisadoNesteMes: linha.avisado_antes === true,
  });

  if (veredito.acao === 'seguir') {
    return;
  }
  if (veredito.acao === 'avisar_e_seguir') {
    // O item da Central já foi aberto pelo próprio statement (CTE `avisa`), no
    // mesmo snapshot que decidiu — aqui só sobra o log.
    d.log?.warn('llm: gasto de IA passou do aviso — a chamada SEGUE', {
      ...comum,
      porque: veredito.porque,
      gasto_cents: gastoCents,
      teto_cents: tetoCents,
    });
    return;
  }

  await recusarPorTeto(d, {
    refKind: 'ai_budget',
    titulo: BLOQUEIO_TITULO,
    corpo: corpoDoBloqueio(gastoCents, tetoCents),
    erro: new LlmBudgetExceededError(),
    gastoCents,
    tetoCents,
    inicio,
  });
}

/**
 * Executa a recusa de UM dos dois tetos: item na Central, linha de erro em
 * `llm_calls`, log e o `throw`.
 */
async function recusarPorTeto(
  d: EntradaDoGate,
  r: {
    refKind: 'ai_budget' | 'plano';
    titulo: string;
    corpo: string;
    erro: LlmBudgetExceededError;
    gastoCents: number;
    tetoCents: number;
    inicio: number;
  },
): Promise<never> {
  await d.db.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     select $1, 'budget_exceeded', 'critical', $2, $3, '${r.refKind}', $1
     where not exists (
       select 1 from agent_inbox_items
       where organization_id = $1 and kind = 'budget_exceeded' and status = 'open'
         and ref_kind = '${r.refKind}'
     )
     -- on conflict SEM ALVO pela mesma razão do statement do orçamento
     -- (SQL_ORCAMENTO): a forma com alvo exige que o índice já exista, e um
     -- clone fora de ordem falharia aqui com 42P10 — trocando a RECUSA (o erro
     -- lançado abaixo) por um erro de banco. Sem alvo, se outro processo abriu o
     -- mesmo item entre a guarda e o insert, a linha não entra e a recusa
     -- continua valendo. Cada família tem o seu índice (0540 para o orçamento
     -- da org; o da cobrança para o plano), então um não cala o outro.
     on conflict do nothing`,
    [d.organizationId, r.titulo, r.corpo],
  );
  // A recusa vira LINHA em llm_calls: a tela /app/ai/runs nasceu porque
  // "llm_calls só registrava sucesso", e o único caso em que o agente para DE …
  await registrarFalha(d.db, {
    input: d.input,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    origem: d.origem,
    latencyMs: Date.now() - r.inicio,
    erro: r.erro,
  }).catch(() => {
    // Gravar a recusa não pode impedir a recusa.
  });
  d.log?.warn(
    r.refKind === 'plano' ? 'llm: chamada recusada pelo teto de IA do plano' : 'llm: chamada recusada por orçamento',
    {
      organization_id: d.organizationId,
      purpose: d.purpose,
      provider: d.provider,
      model: d.model,
      gasto_cents: r.gastoCents,
      teto_cents: r.tetoCents,
    },
  );
  throw r.erro;
}

/**
 * Deixa o rastro da recusa por endereço da empresa com chave da instalação e
 * DEVOLVE o erro — quem chama o lança (`throw await …`), para a recusa ficar …
 */
async function registrarRecusaDeEnderecoSemChave(d: {
  db: pg.Pool;
  input: RunModelCallInput;
  purpose: string;
  provider: string;
  model: string;
  origem: string;
  baseUrl: string;
  /** `avisa` antes do prazo (a chamada segue), `recusa` depois dele. */
  degrau: 'avisa' | 'recusa';
  log?: Logger;
}): Promise<LlmEnderecoExigeChaveDaEmpresaError | null> {
  const erro = new LlmEnderecoExigeChaveDaEmpresaError();
  const comum = {
    organization_id: d.input.tenantId,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
  };

  try {
    await d.db.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body)
       select $1, 'other', 'critical', $2, $3
       where not exists (
         select 1 from agent_inbox_items
         where organization_id = $1 and kind = 'other' and title = $2 and status = 'open'
       )`,
      [
        d.input.tenantId,
        d.degrau === 'recusa' ? TITULO_ENDERECO_SEM_CHAVE_DA_EMPRESA : TITULO_ENDERECO_SEM_CHAVE_PRAZO,
        corpoDoAvisoDeEnderecoSemChave({
          purpose: d.purpose,
          provider: d.provider,
          baseUrl: d.baseUrl,
          degrau: d.degrau,
        }),
      ],
    );
  } catch (err) {
    d.log?.warn('llm: o aviso da recusa por endereço sem chave da empresa não abriu — a recusa segue', {
      ...comum,
      ...normalizarErro(err),
    });
  }

  if (d.degrau === 'avisa') {
    // A chamada SEGUE até o prazo: gravar uma linha de FALHA em `llm_calls`
    // para uma chamada que vai acontecer seria mentira na tela de Execuções …
    d.log?.warn(
      'llm: endereço da empresa com a chave da instalação — a chamada SEGUE até o prazo',
      { ...comum, recusa_a_partir_de: RECUSA_A_PARTIR_DE },
    );
    return null;
  }

  await registrarFalha(d.db, {
    input: d.input,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    origem: d.origem,
    latencyMs: 0,
    erro,
  }).catch(() => {
    // Gravar a recusa não pode impedir a recusa.
  });

  d.log?.warn('llm: chamada recusada — endereço escolhido pela empresa com a chave da instalação', comum);
  return erro;
}

/** A CAUDA DO LAÇO DE TOOLS TAMBÉM VAI PARA O CACHE (só Anthropic, só laço). */
export function cacheDaCauda(
  provider: string,
  maxSteps: number | undefined,
): { providerOptions?: { anthropic: { cacheControl: { type: 'ephemeral'; ttl: '5m' } } } } {
  if (provider !== 'anthropic' || !haLacoDeFerramentas(maxSteps)) return {};
  return { providerOptions: { anthropic: { cacheControl: { type: 'ephemeral', ttl: '5m' } } } };
}

/** A regra ÚNICA de "há laço": decide a cauda na Anthropic direta e na OpenRouter. */
export function haLacoDeFerramentas(maxSteps: number | undefined): boolean {
  return maxSteps !== undefined && maxSteps > 1;
}

/** O corpo da resposta fica no resultado SÓ na OpenRouter oficial: */
export function corpoDaOpenRouterNoResultado(
  provider: string,
  baseUrl: string | undefined,
): { include?: { responseBody: true } } {
  return provider === 'openrouter' && ehOpenRouterOficial(baseUrl) ? { include: { responseBody: true } } : {};
}

export async function runModelCall(db: pg.Pool, cfg: LlmEdgeConfig, input: RunModelCallInput, deps: RunModelCallDeps = {}) {
  // O knob do raciocínio da DeepSeek entra pela fábrica: `deepseekThinking` só é
  // lido pela fábrica `deepseek`, então os outros provedores não têm como mudar.
  const registry = deps.registry ?? createDefaultRegistry({ deepseekThinking: cfg.deepseekThinking });
  const purpose = input.purpose ?? 'agent_turn';

  // A config da org é lida ANTES da decisão porque o resolvedor precisa dela
  // como último degrau da precedência (o padrão, quando ninguém mais opinou).
  const padrao = await resolveOrgLlmConfig(db, cfg, input.tenantId, input.llmOverride);

  // O painel de provedores entra AQUI, e é o que faz `purpose` deixar de ser
  // só um rótulo de custo e virar decisão.
  const decisao = input.reservaDeFormato ? decisaoDaReservaDeFormato(input, purpose, padrao) : await decidirParaOSeam(db, {
    organizationId: input.tenantId,
    purpose,
    modeloDoCallSite: input.model,
    overrideDoAgente:
      input.llmOverride === undefined
        ? null
        : {
            provider: input.llmOverride.provider ?? padrao.provider,
            credentialId: input.llmOverride.credentialId ?? null,
            model: input.model,
          },
    padraoDaOrganizacao: { provider: padrao.provider, defaultModel: padrao.defaultModel },
    modelosHabilitados: padrao.enabledModels,
  }, deps.log ? { log: deps.log } : {});

  // Só re-resolve a credencial quando a decisão aponta para OUTRA que não a já
  // carregada — decifrar duas vezes a mesma chave é custo puro no caminho …
  const credencialJaCarregada = input.llmOverride?.credentialId ?? null;
  const precisaOutraCredencial =
    decisao.provider !== padrao.provider ||
    (decisao.credentialId !== null && decisao.credentialId !== credencialJaCarregada);

  let config = precisaOutraCredencial
    ? await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: decisao.provider,
        credentialId: decisao.credentialId,
      })
    : padrao;

  const modeloDecidido = decisao.modelId;
  if (modeloDecidido === null || modeloDecidido === undefined) {
    throw new Error(
      "LLM model not set — set the point in the providers panel, organizations.settings.llm.default_model, or pass input.model",
    );
  }
  // `model`/`origem` podem mudar UMA vez: quando o modelo econômico do
  // classificador é recusado, a chamada se repete no modelo de antes (abaixo).
  let model: string = modeloDecidido;
  let origem = decisao.origem;
  // ═══ O PAR (PROVEDOR, MODELO) ANTES DE QUALQUER BYTE ═══
  const par = validarParProvedorModelo(config.provider, model);
  if (!par.valido) {
    deps.log?.error('llm: provider+model pair refused before a single byte went out', {
      organization_id: input.tenantId,
      purpose,
      provider: config.provider,
      model,
      origem_da_escolha: decisao.origem,
      motivo: par.motivo,
    });
    throw new ParProvedorModeloInvalidoError(config.provider, model, par.motivo, purpose);
  }
  if (config.enabledModels.length > 0 && !config.enabledModels.includes(model)) {
    throw new LlmModelNotEnabledError(model);
  }
  const factory = registry[config.provider];
  if (factory === undefined) {
    throw new LlmProviderUnknownError(config.provider);
  }
  const parsedParams = paramsSchema.safeParse(config.params);
  if (!parsedParams.success) {
    throw new Error('invalid params in organizations.settings.llm.params — fix the org\'s config');
  }
  const { temperature, topP, topK, maxOutputTokens } = parsedParams.data;

  // ═══ A CHAVE DA INSTALAÇÃO NÃO VAI PARA O ENDEREÇO DA EMPRESA ═══
  if (decisao.baseUrl && config.origemDaChave === 'chave_da_instalacao') {
    const erroOuNulo = await registrarRecusaDeEnderecoSemChave({
      db,
      input,
      purpose,
      provider: config.provider,
      model,
      origem: decisao.origem,
      baseUrl: decisao.baseUrl,
      degrau: degrauDoEnderecoProprio(deps.agora ?? new Date()),
      ...(deps.log ? { log: deps.log } : {}),
    });
    if (erroOuNulo) throw erroOuNulo;
  }

  // ═══ O TETO, LOGO ANTES DE SAIR BYTE ═══
  const gateDeOrcamento = async (cfgUsada: OrgLlmConfig): Promise<void> =>
    aplicarOrcamento({
      db,
      organizationId: input.tenantId,
      orcamentoDaConfig: cfgUsada.orcamento,
      orcamentoIndisponivelPorque: cfgUsada.orcamentoIndisponivelPorque,
      // A chave EFETIVA da instalação: a linha escrita na tela de admin vence, e
      // o valor do `.env` (que veio na config) é o PISO.
      chave: chaveDeOrcamentoDaInstalacao(cfg.budgetEnforcement ?? 'on'),
      // Teto do PLANO só vale para a chave da instalação (PR 2 da cobrança): a de cada uso decide.
      origemDaChave: cfgUsada.origemDaChave,
      purpose,
      provider: cfgUsada.provider,
      model,
      origem: decisao.origem,
      input,
      ...(deps.log ? { log: deps.log } : {}),
    });
  await gateDeOrcamento(config);

  // Disciplina de cache: o prefixo estável org-wide (system do playbook + tools
  // em ordem determinística) ganha os breakpoints AQUI, no seam — call sites …
  const prefix = buildStablePrefix({
    system: input.system,
    tools: input.tools,
    cacheTtl: cfg.cacheTtl ?? '1h',
    esquemaSemPadrao: cfg.esquemaSemPadrao,
  });

  let startedAt = Date.now();
  let result: Awaited<ReturnType<typeof generateText>>;

  // A MESMA chamada, em qualquer config: separar em função é o que permite a
  // assinatura ser refeita com a reserva SEM copiar o corpo (duas cópias do …
  let baseUrlDaChamadaEfetiva: string | undefined;
  const chamarCom = async (
    cfgUsada: OrgLlmConfig,
    fabrica: (typeof factory),
    opcoes: { soOEnderecoDaCredencial?: boolean } = {},
  ) => {
    // `decisao.baseUrl` só é preenchido quando o painel apontou um endpoint
    // (gateway OpenAI-compatível, ou modelo local).
    const baseUrlDaChamada = opcoes.soOEnderecoDaCredencial
      ? (cfgUsada.baseUrl ?? undefined)
      : (decisao.baseUrl ?? cfgUsada.baseUrl ?? undefined);
    baseUrlDaChamadaEfetiva = baseUrlDaChamada;
    const opcoesBase = {
      // O 4º argumento só é lido pela fábrica `openrouter`, com o knob ligado.
      model: fabrica(cfgUsada.apiKey, model, baseUrlDaChamada, {
        ttl: cfg.cacheTtl ?? '1h',
        cauda: haLacoDeFerramentas(input.maxSteps),
        sessao: createHash('sha256')
          .update([input.tenantId, input.agentId ?? '', purpose, model].join('|'))
          .digest('hex')
          .slice(0, 32),
      }),
      system: prefix.system,
      messages: input.messages,
      abortSignal: input.abortSignal,
      tools: guardServiceTools(prefix.tools),
      // Prompt antigo que chama a ferramenta do catálogo coberta pela nativa: vai para a nativa.
      repairToolCall: chamadaPeloNomeDoCatalogo,
      stopWhen:
        input.maxSteps === undefined
          ? undefined
          : input.pararQuando === undefined
            ? stepCountIs(input.maxSteps)
            : [stepCountIs(input.maxSteps), input.pararQuando],
      ...cacheDaCauda(cfgUsada.provider, input.maxSteps),
    };

    if (cfgUsada.provider === PROVEDOR_POR_ASSINATURA) {
      // SIWC exige Responses API em streaming e store:false. A assinatura
      // também não aceita opções de amostragem/teto de saída que generateText …
      let erroOriginalDoStream: unknown = null;
      const streamed = streamText({
        ...opcoesBase,
        providerOptions: { openai: { store: false } },
        onError: ({ error }) => {
          erroOriginalDoStream = error;
        },
      });
      let text: string;
      let usage: Awaited<typeof streamed.usage>;
      let response: Awaited<typeof streamed.response>;
      let steps: Awaited<typeof streamed.steps>;
      let responseMessages: Awaited<typeof streamed.responseMessages>;
      let toolCalls: Awaited<typeof streamed.toolCalls>;
      // `finishReason` ('stop' | 'length' | 'tool-calls' | ...).
      let finishReason: Awaited<typeof streamed.finishReason>;
      try {
        [text, usage, response, steps, responseMessages, toolCalls, finishReason] = await Promise.all([
          streamed.text,
          streamed.usage,
          streamed.response,
          streamed.steps,
          streamed.responseMessages,
          // Lido por quem pede UMA ferramenta (propostas, valor da conversa).
          streamed.toolCalls,
          streamed.finishReason,
        ]);
      } catch (erroDoSdk) {
        throw erroOriginalDoStream ?? erroDoSdk;
      }
      // `responseMessages` NO NÍVEL DE CIMA, e não só dentro de `response`
      // (#2657):
      const resultadoDoStream = {
        text,
        usage,
        response: { ...response, messages: responseMessages },
        responseMessages,
        steps,
        toolCalls,
        finishReason,
      } satisfies ResultadoDoModeloDoSeam;
      return resultadoDoStream as unknown as Awaited<ReturnType<typeof generateText>>;
    }

    return generateText({
      ...opcoesBase,
      temperature,
      topP,
      topK,
      maxOutputTokens: tetoDeSaida(maxOutputTokens, input.maxOutputTokens),
      // Só aqui, e não em `opcoesBase`: o stream da assinatura não fala com a OpenRouter.
      ...corpoDaOpenRouterNoResultado(cfgUsada.provider, baseUrlDaChamada),
      // Só onde o `'none'` foi aceito pela API real (#2904). Nos de Chat Completions
      // (OpenRouter, Requesty, personalizado) o SDK manda `reasoning_effort` para …
      ...(input.reasoning !== undefined && PROVEDORES_COM_RACIOCINIO_NENHUM_MEDIDO.has(cfgUsada.provider)
        ? { reasoning: input.reasoning }
        : {}),
    });
  };

  /** O 401 DO TURNO RENOVE ANTES DE CAIR (#3371, fatia 4). */
  // Objeto e não `let`: o valor é escrito dentro do callback da renovação e lido
  // depois, no catch — e é a leitura DEPOIS que decide o aviso da Central.
  const renovacaoDoTurno: { recusa: string | null } = { recusa: null };

  // A espera do `em_curso`: a trava de banco vale `JANELA_DA_TRAVA_MS` (30 s) e
  // UMA troca de refresh_token leva poucos segundos.
  const PASSO_DA_ESPERA_EM_CURSO_MS = 1_000;
  const ESPIADAS_DA_ESPERA_EM_CURSO = 20;
  const dormir = deps.dormir ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /**
   * RELER a credencial depois da renovação (#4361), e dizer ao retry se vale
   * a pena repetir:
   */
  const relerEConfigurarDaRenovacao = async (
    cfgUsada: OrgLlmConfig,
    situacao: 'renovacao_bem_sucedida' | 'em_curso',
    releitura: { cfg: OrgLlmConfig | null },
  ): Promise<unknown> => {
    // A renovação de sucesso se prova em UMA leitura; `em_curso` precisa de
    // tentativas porque o vencedor pode estar no meio do POST agora.
    const maxEspiadas = situacao === 'em_curso' ? ESPIADAS_DA_ESPERA_EM_CURSO : 1;
    for (let espiada = 0; espiada < maxEspiadas; espiada += 1) {
      if (espiada > 0) await dormir(PASSO_DA_ESPERA_EM_CURSO_MS);
      let access_token: string | null = null;
      try {
        const tokens = await lerLoginCodex({ admin: createAdminClient(), orgId: input.tenantId });
        access_token = tokens?.access_token ?? null;
      } catch {
        // Banco mudo na releitura: o token em uso é tudo o que temos, e insistir
        // com ele seria o POST certo de 401 que o issue manda não fazer.
        access_token = null;
      }
      if (access_token !== null && access_token !== cfgUsada.apiKey) {
        releitura.cfg = { ...cfgUsada, apiKey: access_token };
        return { repetir: true };
      }
    }
    return {
      repetir: false as const,
      motivo: situacao === 'em_curso' ? 'em_curso_sem_token_novo' : 'releitura_sem_token_novo',
    };
  };
  // O par tentativa/resposta do seam. Anotado porque o genérico de
  // `chamarComRetryUnicoEm401` inferiria só o ramo de SUCESSO e recusaria o de …
  type TentativaDaAssinatura =
    | { ok: true; resultado: Awaited<ReturnType<typeof generateText>> }
    | { ok: false; erro: unknown };
  const chamarComRenovacaoNo401 = async (
    cfgUsada: OrgLlmConfig,
    fabrica: typeof factory,
  ): Promise<Awaited<ReturnType<typeof generateText>>> => {
    const releitura: { cfg: OrgLlmConfig | null } = { cfg: null };
    const { corpo, tentativas, motivoDaRenovacao } = await chamarComRetryUnicoEm401<TentativaDaAssinatura>({
      tentar: async () => {
        // A cada tentativa entra o PAR mais recente: a primeira usa o que o
        // resolvedor carregou;
        const cfgDaVez = releitura.cfg ?? cfgUsada;
        try {
          return {
            status: 200,
            corpo: { ok: true as const, resultado: await chamarCom(cfgDaVez, fabrica) },
          };
        } catch (erro) {
          // O status do provedor, e não uma classe de erro: é o 401 que decide.
          return { status: normalizarErro(erro).http_status ?? 0, corpo: { ok: false as const, erro } };
        }
      },
      renovarApos401: async () => {
        const r = await renovarAssinaturaNoTurno({
          admin: createAdminClient(),
          orgId: input.tenantId,
        });
        if (r.ok) {
          deps.log?.warn('llm: a assinatura respondeu 401 — login renovado no meio do turno', {
            organization_id: input.tenantId,
            purpose,
            provider: cfgUsada.provider,
            model,
          });
          // A RENOVAÇÃO GRAVOU no banco e o `cfgUsada` deste turno é o snapshot
          // ANTERIOR a ela.
          return await relerEConfigurarDaRenovacao(cfgUsada, 'renovacao_bem_sucedida', releitura);
        }
        const motivo = r.motivoDetalhe ? `${r.motivo}:${r.motivoDetalhe}` : r.motivo;
        // Só recusa de LOGIN vira aviso de conta desconectada. `em_curso` (outro
        // processo renovando dentro da trava) e `modulo_desligado` não dizem nada …
        if (r.motivo === 'falha' || r.motivo === 'nao_encontrada') {
          renovacaoDoTurno.recusa = motivo;
        }
        deps.log?.error('llm: the subscription responded 401 and the renewal was REFUSED', {
          organization_id: input.tenantId,
          purpose,
          provider: cfgUsada.provider,
          model,
          motivo,
        });
        if (r.motivo === 'em_curso') {
          // Quem tem a trava de 30 s ESTÁ renovando agora: a repetição na hora
          // achava o token velho e gastava o retry num 401 certo (#4361).
          return await relerEConfigurarDaRenovacao(cfgUsada, 'em_curso', releitura);
        }
        // `falha`, `nao_encontrada`, `modulo_desligado`: a renovação não mudou
        // nada no banco e não vai mudar.
        return { repetir: false as const, motivo: 'renovacao_recusada' };
      },
    });
    // A desistência SEM segundo POST tem de ter nome no log do turno — o
    // silêncio da recusa foi exatamente a marca do incidente Obralivre.
    if (motivoDaRenovacao !== undefined) {
      deps.log?.warn('llm: 401 sem repetição — a renovação não entregou token novo', {
        organization_id: input.tenantId,
        purpose,
        provider: cfgUsada.provider,
        model,
        motivo: motivoDaRenovacao,
      });
    }
    if (corpo.ok) {
      if (tentativas > 1) {
        deps.log?.warn('llm: a chamada seguiu depois de renovar o login da assinatura', {
          organization_id: input.tenantId,
          purpose,
          tentativas,
        });
      }
      return corpo.resultado;
    }
    throw corpo.erro;
  };

  /** A QUEDA DA ASSINATURA (#1639, item 3) — a metade que faltava da política. */
  const reservaParaAFalha = async (falha: unknown): Promise<OrgLlmConfig | null> => {
    // O freio do provedor está DENTRO de decidirQuedaDoProvedor: nativo que
    // falhou continua falhando como sempre.
    if (config.provider !== PROVEDOR_POR_ASSINATURA) return null;
    // Abort não é recusa de credencial: a pessoa cancelou, ou o worker parou.
    if (input.abortSignal?.aborted) return null;
    // `error_message` já vem redigida (chaves/Bearer fora) — e é só ela que a
    // classificação usa, para separar "token expirado" de "sem autorização".
    const { http_status: status, error_message: detalhe } = normalizarErro(falha);
    const temReserva = await temChaveDeReserva(db, cfg, input.tenantId);
    const decisaoDaQueda = decidirQuedaDoProvedor({
      provider: config.provider,
      status,
      detalhe,
      temChaveDeReserva: temReserva,
    });
    if (decisaoDaQueda === null || decisaoDaQueda.acao !== 'tentar_reserva') return null;
    try {
      return await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: decisaoDaQueda.provedorDeReserva,
        credentialId: null,
      });
    } catch {
      // A reserva existia na pergunta e sumiu na resolução (revogou no meio da
      // chamada). Errar com o erro ORIGINAL é dizer a verdade ao operador.
      return null;
    }
  };

  /**
   * A RESERVA DE MODELO CONFIGURADA (#4600) — o degrau que não depende de qual é
   * o provedor principal.
   */
  const chamarNaReservaDoModelo = async (
    falha: unknown,
  ): Promise<Awaited<ReturnType<typeof generateText>>> => {
    // Abort não é indisponibilidade: a pessoa cancelou, ou o worker parou.
    if (input.abortSignal?.aborted) throw falha;
    const { http_status: status, error_message: detalhe } = normalizarErro(falha);
    const decisaoDaReserva = decidirQuedaDoModeloDeReserva({
      reserva: input.llmOverride?.reservaDeModelo ?? null,
      status,
      detalhe,
      // Esta função é chamada UMA vez, no catch da chamada principal: não há
      // laço, e a política recusa a segunda tentativa se alguém a chamar de novo.
      jaCaiuParaAReserva: false,
    });
    if (decisaoDaReserva === null) throw falha;
    const fabricaDaReservaDoModelo = registry[decisaoDaReserva.provedorDeReserva];
    // Sem fábrica para a reserva (registry de teste, provedor removido): o erro
    // original é o que interessa, e ele não muda de mão.
    if (fabricaDaReservaDoModelo === undefined) throw falha;
    const parDaReserva = validarParProvedorModelo(
      decisaoDaReserva.provedorDeReserva,
      decisaoDaReserva.modeloDeReserva,
    );
    if (!parDaReserva.valido) throw falha;
    let configDaReserva: OrgLlmConfig;
    try {
      configDaReserva = await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: decisaoDaReserva.provedorDeReserva,
        credentialId: null,
      });
    } catch {
      // O provedor da reserva existe na configuração e não tem chave (revogou no
      // meio do turno). Errar com o erro ORIGINAL é dizer a verdade ao operador.
      throw falha;
    }
    // A mesma conferência que o principal passou: modelo fora da lista que a
    // empresa liberou não é chamado, nem como reserva.
    if (
      configDaReserva.enabledModels.length > 0 &&
      !configDaReserva.enabledModels.includes(decisaoDaReserva.modeloDeReserva)
    ) {
      throw falha;
    }
    // A troca ANTES da nova tentativa: se a reserva também falhar, a linha de
    // `llm_calls` grava o provedor/modelo que de fato falhou por último.
    config = configDaReserva;
    model = decisaoDaReserva.modeloDeReserva;
    origem = 'reserva_do_modelo';
    await gateDeOrcamento(configDaReserva);
    deps.log?.warn('llm: modelo principal indisponível — chamada caiu na reserva de modelo', {
      organization_id: input.tenantId,
      purpose,
      provider: configDaReserva.provider,
      modelo_principal: modeloDecidido,
      modelo_de_reserva: decisaoDaReserva.modeloDeReserva,
      motivo: decisaoDaReserva.motivo,
      origem_da_escolha: origem,
    });
    startedAt = Date.now();
    return chamarCom(configDaReserva, fabricaDaReservaDoModelo, { soOEnderecoDaCredencial: true });
  };

  /** O ERRO ORIGINAL DA ASSINATURA, preservado para o registro (#4610). */
  let erroDaAssinatura: ReturnType<typeof normalizarErro> | null = null;

  /**
   * Os campos do erro da assinatura para o log — o MESMO trio no aviso da queda
   * e no log da falha final.
   */
  const camposDaAssinaturaQueCaiu = (): Record<string, unknown> => {
    const erro = erroDaAssinatura;
    if (erro === null) return {};
    return {
      http_status_da_assinatura: erro.http_status,
      codigo_da_assinatura: erro.error_code,
      erro_da_assinatura: erro.error_message,
    };
  };

  try {
    input.abortSignal?.throwIfAborted();
    // `system` aceita SystemModelMessage (com providerOptions de cache) — igual
    // em v6 e v7 (smoke prova que o cacheControl continua virando cache_control).
    try {
      result =
        config.provider === PROVEDOR_POR_ASSINATURA
          ? await chamarComRenovacaoNo401(config, factory)
          : await chamarCom(config, factory);
    } catch (falhaDoPrincipal) {
      const reserva = await reservaParaAFalha(falhaDoPrincipal);
      const fabricaDaReserva = reserva === null ? undefined : registry[reserva.provider];
      // Sem fábrica para a reserva (registry de teste, provedor removido):
      // o erro original é o que interessa, e ele não muda de mão.
      if (reserva !== null && fabricaDaReserva !== undefined) {
        // A troca ANTES da nova tentativa: se a reserva também falhar, a linha de
        // `llm_calls` grava o provedor que de fato falhou por último, e não o que …
        config = reserva;
        await gateDeOrcamento(reserva);
        // #4610: a queda troca `config` pela reserva e a falha que sobe é a DELA;
        // o erro ORIGINAL da assinatura fica guardado para o registro.
        erroDaAssinatura = normalizarErro(falhaDoPrincipal);
        deps.log?.warn('llm: assinatura indisponível — chamada caiu na reserva', {
          organization_id: input.tenantId,
          purpose,
          provider: reserva.provider,
          model,
          origem_da_escolha: decisao.origem,
          // Os dois lados do aviso: QUEM caiu, com status e mensagem (redigida),
          // e QUEM assumiu.
          ...camposDaAssinaturaQueCaiu(),
        });
        result = await chamarCom(reserva, fabricaDaReserva);
      } else {
        // #4600: a assinatura não tem para onde cair, ou não é ela quem falhou.
        // A reserva configurada é o único degrau — e é UMA tentativa.
        result = await chamarNaReservaDoModelo(falhaDoPrincipal);
      }
    }
  } catch (err) {
    err = identificarConteudoBloqueado(err) ?? err;
    // Provedor recusou a chave, modelo não existe, conta sem saldo? A falha
    // vira linha em llm_calls ANTES de subir — a tabela que deveria explicar …
    const reservaDoModelo = decisao.reserva;
    const { error_code: codigoDaFalha, http_status: statusDaFalha } = normalizarErro(err);
    const fabricaAtual = registry[config.provider];
    const vaiParaAReservaDoModelo =
      reservaDoModelo !== undefined &&
      fabricaAtual !== undefined &&
      (codigoDaFalha === 'modelo_inexistente' || statusDaFalha === 403) &&
      !(err instanceof LlmBudgetExceededError) &&
      input.abortSignal?.aborted !== true &&
      (config.enabledModels.length === 0 || config.enabledModels.includes(reservaDoModelo.modelId));
    const origemDaFalha = vaiParaAReservaDoModelo ? 'economico_coberto_pela_reserva' : origem;
    await registrarFalha(db, {
      input,
      purpose,
      provider: config.provider,
      model,
      origem: origemDaFalha,
      latencyMs: Date.now() - startedAt,
      erro: err,
      // A assinatura caiu antes desta falha: a linha conta as DUAS, senão o
      // operador troca a chave que não era a causa (#4610).
      erroDaAssinatura,
    }).catch(() => {
      // O log da falha não pode causar uma segunda falha.
    });
    // 401 com sinal de expiração + renovação RECUSADA = a conta desconectou e
    // ninguém vai saber.
    if (
      config.provider === PROVEDOR_POR_ASSINATURA &&
      statusDaFalha === 401 &&
      renovacaoDoTurno.recusa !== null
    ) {
      await sincronizarAvisoDaAssinatura(createAdminClient(), {
        organizationId: input.tenantId,
        conectada: false,
        recusa: renovacaoDoTurno.recusa,
      }).catch(() => 'falhou');
    }
    const camposDaFalha = {
      organization_id: input.tenantId,
      purpose,
      provider: config.provider,
      model,
      origem_da_escolha: origemDaFalha,
      ...normalizarErro(err),
      // Os dois lados no log da falha final: o erro da assinatura vai em campo
      // próprio (nome legível), sem depender de ler o texto do outro lado.
      ...camposDaAssinaturaQueCaiu(),
    };
    if (!vaiParaAReservaDoModelo || reservaDoModelo === undefined || fabricaAtual === undefined) {
      deps.log?.error('llm: call failed', camposDaFalha);
      throw err;
    }
    deps.log?.warn('llm: chamada falhou', camposDaFalha);
    // Os próximos turnos desta organização param de tentar este econômico por
    // um tempo — senão cada classificação pagaria a recusa antes da reserva.
    marcarEconomicoQueFalhou(input.tenantId, config.provider, model, Date.now());
    deps.log?.warn('llm: o modelo econômico falhou — repetindo no modelo de antes', {
      organization_id: input.tenantId,
      purpose,
      modelo_economico: model,
      modelo_de_reserva: reservaDoModelo.modelId,
    });
    model = reservaDoModelo.modelId;
    origem = reservaDoModelo.origem;
    startedAt = Date.now();
    try {
      result = await chamarCom(config, fabricaAtual);
    } catch (errDaReserva) {
      errDaReserva = identificarConteudoBloqueado(errDaReserva) ?? errDaReserva;
      await registrarFalha(db, {
        input,
        purpose,
        provider: config.provider,
        model,
        origem,
        latencyMs: Date.now() - startedAt,
        erro: errDaReserva,
      }).catch(() => {});
      deps.log?.error('llm: call failed', {
        organization_id: input.tenantId,
        purpose,
        provider: config.provider,
        model,
        origem_da_escolha: origem,
        ...normalizarErro(errDaReserva),
      });
      throw errDaReserva;
    }
  }
  const latencyMs = Date.now() - startedAt;

  const cacheWriteTokens = result.usage.inputTokenDetails.cacheWriteTokens ?? 0;
  const cacheWrite1hTokens = gravacaoDeUmaHora(usosCrusDosPassos(result), cacheWriteTokens);
  const usage = {
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
    cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens ?? 0,
    cacheWriteTokens,
    ...(cacheWrite1hTokens !== undefined ? { cacheWrite1hTokens } : {}),
  };
  // A gravação de cache custa 1.25× a entrada em 5m e 2× em 1h. Quando o provedor
  // diz quanto foi de cada (`cache_creation` da Anthropic), cada parcela vai pela …
  const informado =
    config.provider === 'openrouter' && ehOpenRouterOficial(baseUrlDaChamadaEfetiva)
      ? custoInformadoPeloOpenRouter(result)
      : undefined;
  let cost = informado ?? custoTerraPorPassos(model, result) ?? costCents(model, usage, cfg.cacheTtl ?? '1h');
  let origemDoCusto: 'catalogo_da_instalacao' | 'informado_pelo_provedor' | undefined =
    informado !== undefined ? 'informado_pelo_provedor' : undefined;
  if (cost === null) {
    cost = await custoDoModeloForaDoMotor(db, {
      model,
      provider: config.provider,
      usage,
      log: deps.log,
    });
    if (cost !== null) origemDoCusto = 'catalogo_da_instalacao';
  }
  // O mesmo leitor do custo: o corpo pode chegar como objeto ou como texto JSON.
  const provedorDeOrigem = (corpoComoObjeto(result.response?.body) as { provider?: unknown } | undefined)?.provider;

  // De que é feito o pedido (migration 9105): só tamanhos e o hash do prefixo.
  const composicao = await medirComposicao({
    system: input.system,
    tools: input.tools,
    esquemaSemPadrao: cfg.esquemaSemPadrao,
    messages: input.messages,
  }).catch((e: unknown) => {
    deps.log?.warn('llm: composição do pedido não medida', {
      organization_id: input.tenantId,
      purpose,
      erro: String(e).slice(0, 120),
    });
    return null;
  });
  // `usage.inputTokens` é a SOMA dos passos; o 1º passo é a abertura sozinha.
  const passos = result.steps?.length || null;
  const entradaDoPrimeiroPasso = result.steps?.[0]?.usage?.inputTokens ?? null;

  const { rows } = await db.query<{ id: string }>(
    `insert into llm_calls
       (organization_id, contact_id, job_id, variant_id, purpose, provider, model,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_cents, latency_ms,
        status, origem_da_escolha, agent_id,
        passos, entrada_do_primeiro_passo, chars_sistema, chars_ferramentas, chars_mensagens,
        partes_de_midia, prefixo_hash, preview_run_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ok', $14, $15,
        $16, $17, $18, $19, $20, $21, $22, $23)
     returning id`,
    [
      input.tenantId,
      input.leadId ?? null,
      input.jobId ?? null,
      input.variantId ?? null,
      purpose,
      config.provider,
      model,
      usage.inputTokens,
      usage.outputTokens,
      usage.cacheReadTokens,
      usage.cacheWriteTokens,
      cost,
      latencyMs,
      origem,
      input.agentId ?? null,
      passos,
      entradaDoPrimeiroPasso,
      composicao?.charsSistema ?? null,
      composicao?.charsFerramentas ?? null,
      composicao?.charsMensagens ?? null,
      composicao?.partesDeMidia ?? null,
      composicao?.prefixoHash ?? null,
      // #4426: na prévia, o run que guarda a pergunta e a resposta do teste.
      input.previewRunId ?? null,
    ],
  );

  // Só métricas — nunca conteúdo de mensagem (PII) nem chave.
  deps.log?.info('llm: chamada concluída', {
    organization_id: input.tenantId,
    provider: config.provider,
    model,
    purpose,
    // POR QUE este modelo, e não só QUAL: é a diferença entre um log que
    // confirma o que aconteceu e um que explica uma configuração que não …
    origem_da_escolha: origem,
    ...usage,
    cost_cents: cost,
    // Só quando o preço NÃO veio da tabela estática do motor: diz de qual caminho
    // saiu o número gravado, e é o que um operador procura quando pergunta "de …
    ...(origemDoCusto !== undefined ? { custo_origem: origemDoCusto } : {}),
    // Quem atendeu de fato na OpenRouter (Anthropic, Bedrock, Vertex…): é como se
    // mede a fixação de sessão sem coluna nova. Só existe com o corpo da resposta.
    ...(typeof provedorDeOrigem === 'string' ? { provedor_de_origem: provedorDeOrigem } : {}),
    latency_ms: latencyMs,
    passos,
    entrada_do_primeiro_passo: entradaDoPrimeiroPasso,
  });
  for (const aviso of decisao.avisos) {
    deps.log?.warn('llm: configuração do ponto tem incoerência', {
      organization_id: input.tenantId,
      purpose,
      aviso,
    });
  }

  return {
    result,
    callId: rows[0]?.id ?? null,
    provider: config.provider,
    model,
    usage,
    costCents: cost,
    latencyMs,
    /** De onde veio a escolha — o painel lê isto para explicar cada ponto. */
    origem,
    avisos: decisao.avisos,
  };
}

/** Classifica o erro do provedor num vocabulário nosso. */
/** Exportada para o diagnóstico da instalação usar a MESMA régua. */
/** O status HTTP de uma falha do provedor, inclusive quando ela chega EMBRULHADA. */
function statusHttpDoErro(err: unknown, profundidade = 0): number | null {
  if (!err || typeof err !== 'object' || profundidade > 3) return null;
  const e = err as {
    statusCode?: unknown;
    status?: unknown;
    lastError?: unknown;
    errors?: unknown;
    cause?: unknown;
  };
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.status === 'number') return e.status;
  if (e.lastError) return statusHttpDoErro(e.lastError, profundidade + 1);
  if (Array.isArray(e.errors) && e.errors.length > 0) {
    return statusHttpDoErro(e.errors[e.errors.length - 1], profundidade + 1);
  }
  if (e.cause) return statusHttpDoErro(e.cause, profundidade + 1);
  return null;
}

export function normalizarErro(err: unknown): {
  error_code: string;
  error_message: string;
  http_status: number | null;
} {
  const bloqueio = identificarConteudoBloqueado(err);
  if (bloqueio) return { error_code: 'conteudo_bloqueado', error_message: bloqueio.message, http_status: bloqueio.statusCode ?? null };
  const bruto = err instanceof Error ? err.message : String(err);
  const status = statusHttpDoErro(err);

  // O único erro deste seam que NÃO vem do provedor: a recusa é NOSSA, e é
  // deliberada.
  if (err instanceof LlmBudgetExceededError) {
    return { error_code: 'orcamento_esgotado', error_message: redigirMensagemDoProvedor(bruto), http_status: null };
  }
  // A outra recusa nossa: endereço da empresa com a chave da instalação.
  if (err instanceof LlmEnderecoExigeChaveDaEmpresaError) {
    return {
      error_code: 'endereco_exige_chave_da_empresa',
      error_message: redigirMensagemDoProvedor(bruto),
      http_status: null,
    };
  }

  let codigo = 'erro_desconhecido';
  if (status === 401 || status === 403 || /unauthor|invalid.*api.?key|authentication|incorrect api key/i.test(bruto)) {
    codigo = 'credencial_recusada';
  } else if (status === 404 || /model.*not.*found|does not exist/i.test(bruto)) {
    codigo = 'modelo_inexistente';
  } else if (status === 429 || /rate.?limit|quota|insufficient.*credit|credit balance is too low|no credits remaining/i.test(bruto)) {
    // A Anthropic diz "sem crédito" com 400 ("Your credit balance is too low…"),
    // o mesmo status de um pedido malformado — só a frase distingue.
    codigo = 'limite_ou_saldo';
  } else if ((status !== null && status >= 500) || /timeout|ECONNREFUSED|fetch failed|network/i.test(bruto)) {
    codigo = 'provedor_indisponivel';
  } else if (/tool|function.?call/i.test(bruto)) {
    codigo = 'modelo_sem_ferramentas';
  }

  return {
    error_code: codigo,
    // Redigida E truncada. O comentário anterior dizia "sem
    // prompt/resposta/chave" e o único tratamento era o `slice` — a garantia …
    error_message: redigirMensagemDoProvedor(bruto),
    http_status: typeof status === 'number' ? status : null,
  };
}

/**
 * Tira da mensagem do provedor o que não pode aparecer numa tela: segredo e
 * dado do titular.
 */
export function redigirMensagemDoProvedor(bruto: string): string {
  const semSegredo = bruto
    // Chaves de API dos provedores que este produto fala: `sk-ant-…`,
    // `sk-or-v1-…`, `sk-proj-…`, `sk-…`, e as do Google (`AIza…`).
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[CHAVE]')
    .replace(/\bAIza[A-Za-z0-9_-]{10,}/g, '[CHAVE]')
    // A do Jev (`apikey_<hex>_<hex>`), que não tem `sk-` e aparece solta.
    .replace(/\bapikey_[A-Za-z0-9_]{16,}/g, '[CHAVE]')
    // O header inteiro, em qualquer caixa, com ou sem `Authorization:` na
    // frente — é assim que ele costuma aparecer ecoado num corpo de erro.
    .replace(/\b[Bb]earer\s+[A-Za-z0-9._-]{8,}/g, 'Bearer [CHAVE]')
    .replace(/\b(x-api-key|api[-_]?key|authorization)\b\s*[:=]\s*\S+/gi, '$1: [CHAVE]');
  return scrubMessage(semSegredo).slice(0, 500);
}

/**
 * Um lado da falha em uma linha: `assinatura: credencial_recusada (HTTP 401):
 * <mensagem>`.
 */
function rotuloDaFalha(
  lado: 'assinatura' | 'reserva',
  erro: { error_code: string; error_message: string; http_status: number | null },
): string {
  return `${lado}: ${erro.error_code} (HTTP ${erro.http_status ?? 'no status'}): ${erro.error_message}`;
}

/** Grava a chamada que FALHOU, na MESMA tabela do sucesso. */
async function registrarFalha(
  db: pg.Pool,
  d: {
    input: RastroDaChamada;
    purpose: string;
    provider: string;
    model: string;
    origem: string;
    latencyMs: number;
    erro: unknown;
    /**
     * A falha da ASSINATURA que abriu a queda, quando houve queda e a reserva
     * também falhou (#4610).
     */
    erroDaAssinatura?: ReturnType<typeof normalizarErro> | null;
  },
): Promise<void> {
  const { error_code, error_message, http_status } = normalizarErro(d.erro);
  const erroDaAssinatura = d.erroDaAssinatura ?? null;
  const mensagemDaLinha =
    erroDaAssinatura === null
      ? error_message
      : `${rotuloDaFalha('assinatura', erroDaAssinatura)} | ${rotuloDaFalha('reserva', { error_code, error_message, http_status })}`;
  await db.query(
    `insert into llm_calls
       (organization_id, contact_id, job_id, variant_id, purpose, provider, model,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_cents, latency_ms,
        status, error_code, error_message, http_status, origem_da_escolha, agent_id,
        preview_run_id)
     values ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, 0, null, $8, 'erro', $9, $10, $11, $12, $13, $14)`,
    [
      d.input.tenantId,
      d.input.leadId ?? null,
      d.input.jobId ?? null,
      d.input.variantId ?? null,
      d.purpose,
      d.provider,
      d.model,
      d.latencyMs,
      error_code,
      mensagemDaLinha,
      http_status,
      d.origem,
      d.input.agentId ?? null,
      // #4426: a linha de RECUSA também aponta para o run de prévia.
      d.input.previewRunId ?? null,
    ],
  );
}
