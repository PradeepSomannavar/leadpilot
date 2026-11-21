/** A ponte entre o painel de provedores e o seam de chamada de modelo. */
import type pg from 'pg';

import {
  decidirBinding,
  escolherModeloEconomico,
  PONTOS_DE_TIER_ECONOMICO,
  type AgentePublicado,
  type DecisaoDeBinding,
  type LinhaDeBinding,
  type ModeloDoCatalogoEconomico,
} from '../../../ai/pontos/resolver';
import { temPrecoNoMotor } from './pricing';

/**
 * O catálogo é da INSTALAÇÃO (sem `organization_id`) e só muda por migration
 * ou pelo cron diário de sincronização — relê-lo a cada classificação seria …
 */
const TTL_DO_CATALOGO_MS = 10 * 60_000;
let catalogoEmMemoria: { lidoEm: number; linhas: ModeloDoCatalogoEconomico[] } | null = null;

/**
 * O econômico que FALHOU nesta organização, por um tempo. Sem isto, um modelo
 * que a chave não alcança (acesso bloqueado no projeto, região) seria tentado …
 */
const TTL_DA_FALHA_MS = 30 * 60_000;
const economicosQueFalharam = new Map<string, number>();
const chaveDaFalha = (org: string, provider: string, modelo: string) => `${org}|${provider}|${modelo}`;

export function marcarEconomicoQueFalhou(org: string, provider: string, modelo: string, agora: number): void {
  economicosQueFalharam.set(chaveDaFalha(org, provider, modelo), agora + TTL_DA_FALHA_MS);
}

function economicoEstaDeCastigo(org: string, provider: string, modelo: string, agora: number): boolean {
  const ate = economicosQueFalharam.get(chaveDaFalha(org, provider, modelo));
  if (ate === undefined) return false;
  if (ate > agora) return true;
  economicosQueFalharam.delete(chaveDaFalha(org, provider, modelo));
  return false;
}

/** Só para teste — zera os memos entre casos. */
export function esquecerCatalogoEconomico(): void {
  catalogoEmMemoria = null;
  economicosQueFalharam.clear();
}

async function catalogoEconomico(db: pg.Pool, agora: number): Promise<ModeloDoCatalogoEconomico[]> {
  if (catalogoEmMemoria !== null && agora - catalogoEmMemoria.lidoEm < TTL_DO_CATALOGO_MS) {
    return catalogoEmMemoria.linhas;
  }
  const { rows } = await db.query<ModeloDoCatalogoEconomico>(
    `select provider, model_id, input_price_per_million_cents, output_price_per_million_cents,
            supports_tools, supports_embedding
       from ai_models
      where deprecated_at is null`,
  );
  catalogoEmMemoria = { lidoEm: agora, linhas: rows };
  return rows;
}

/** Lê o binding de um ponto. `null` = o operador não configurou este ponto. */
export async function carregarBinding(
  db: pg.Pool,
  organizationId: string,
  purpose: string,
): Promise<LinhaDeBinding | null> {
  const { rows } = await db.query<LinhaDeBinding>(
    `select purpose, provider, credential_id, model_id, base_url, is_enabled
       from ai_purpose_bindings
      where organization_id = $1 and purpose = $2 and is_enabled
      limit 1`,
    [organizationId, purpose],
  );
  return rows[0] ?? null;
}

/** O binding do ponto, ou `null` — NUNCA lança. */
export async function bindingOuNulo(
  db: pg.Pool,
  organizationId: string,
  purpose: string,
  log?: { warn: (msg: string, meta?: Record<string, unknown>) => void },
): Promise<LinhaDeBinding | null> {
  try {
    return await carregarBinding(db, organizationId, purpose);
  } catch (err) {
    // Segue o caminho de antes desta frente — indisponibilidade da tabela não
    // pode virar cliente sem resposta.
    log?.warn('llm: não consegui ler o binding do ponto — usando o padrão', {
      organization_id: organizationId,
      purpose,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export interface EntradaDoSeam {
  organizationId: string;
  purpose: string;
  /**
   * O modelo que o call site passou. Hoje ele carrega DUAS coisas distintas —
   * o knob de ambiente do ponto e o modelo herdado do agente publicado — e …
   */
  modeloDoCallSite: string | undefined;
  /** Preenchido apenas quando a origem é a versão publicada do agente. */
  overrideDoAgente: AgentePublicado | null;
  padraoDaOrganizacao: { provider: string; defaultModel: string | null };
  /** `organizations.settings.llm.enabled_models` — vazio = todos. */
  modelosHabilitados?: readonly string[];
}

/**
 * Decide o que vale para esta chamada. Devolve a decisão inteira — provider,
 * modelo, credencial e ORIGEM — para o seam aplicar e para o log registrar por …
 */
export async function decidirParaOSeam(
  db: pg.Pool,
  entrada: EntradaDoSeam,
  deps: { log?: { warn: (msg: string, meta?: Record<string, unknown>) => void } } = {},
): Promise<DecisaoDeBinding> {
  const binding = await bindingOuNulo(db, entrada.organizationId, entrada.purpose, deps.log);

  // Só os classificadores consultam o catálogo; os demais pontos não pagam a leitura.
  let catalogo: ModeloDoCatalogoEconomico[] | null = null;
  if (PONTOS_DE_TIER_ECONOMICO.has(entrada.purpose)) {
    try {
      catalogo = await catalogoEconomico(db, Date.now());
    } catch (err) {
      // Sem catálogo, o classificador fica no modelo de antes — mais caro,
      // nunca quebrado. Avisado, pelo mesmo motivo do binding acima.
      deps.log?.warn('llm: não consegui ler o catálogo — classificador fica no modelo herdado', {
        organization_id: entrada.organizationId,
        purpose: entrada.purpose,
        motivo: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return decidirBinding({
    pontoId: entrada.purpose,
    binding,
    agentePublicado: entrada.overrideDoAgente,
    // Quando o override do agente está presente, o modelo do call site É o do
    // agente e já viaja em `agentePublicado.model` — repeti-lo aqui faria o …
    modeloDeAmbiente: entrada.overrideDoAgente === null ? entrada.modeloDoCallSite : undefined,
    padraoDaOrganizacao: entrada.padraoDaOrganizacao,
    ...(catalogo !== null
      ? {
          economicoDoProvedor: (provider: string, modeloAtual: string | null) => {
            const escolhido = escolherModeloEconomico(
              catalogo ?? [],
              provider,
              modeloAtual,
              entrada.modelosHabilitados ?? [],
              temPrecoNoMotor,
            );
            return escolhido !== null &&
              economicoEstaDeCastigo(entrada.organizationId, provider, escolhido, Date.now())
              ? null
              : escolhido;
          },
        }
      : {}),
  });
}
