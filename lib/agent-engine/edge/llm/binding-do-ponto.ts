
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
const CATALOG_TTL_MS = 10 * 60_000;
let inMemoryCatalog: { lidoEm: number; linhas: ModeloDoCatalogoEconomico[] } | null = null;


const FAILURE_TTL_MS = 30 * 60_000;
const failedEconomicalModels = new Map<string, number>();
const failureKey = (org: string, provider: string, model: string) => `${org}|${provider}|${model}`;

export function marcarEconomicoQueFalhou(org: string, provider: string, model: string, now: number): void {
  failedEconomicalModels.set(failureKey(org, provider, model), now + FAILURE_TTL_MS);
}

function isEconomicalCoolingDown(org: string, provider: string, model: string, now: number): boolean {
  const until = failedEconomicalModels.get(failureKey(org, provider, model));
  if (until === undefined) return false;
  if (until > now) return true;
  failedEconomicalModels.delete(failureKey(org, provider, model));
  return false;
}


export function esquecerCatalogoEconomico(): void {
  inMemoryCatalog = null;
  failedEconomicalModels.clear();
}

async function economicalCatalog(db: pg.Pool, now: number): Promise<ModeloDoCatalogoEconomico[]> {
  if (inMemoryCatalog !== null && now - inMemoryCatalog.lidoEm < CATALOG_TTL_MS) {
    return inMemoryCatalog.linhas;
  }
  const { rows } = await db.query<ModeloDoCatalogoEconomico>(
    `select provider, model_id, input_price_per_million_cents, output_price_per_million_cents,
            supports_tools, supports_embedding
       from ai_models
      where deprecated_at is null`,
  );
  inMemoryCatalog = { lidoEm: now, linhas: rows };
  return rows;
}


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


export async function bindingOuNulo(
  db: pg.Pool,
  organizationId: string,
  purpose: string,
  log?: { warn: (msg: string, meta?: Record<string, unknown>) => void },
): Promise<LinhaDeBinding | null> {
  try {
    return await carregarBinding(db, organizationId, purpose);
  } catch (err) {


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

  modeloDoCallSite: string | undefined;

  overrideDoAgente: AgentePublicado | null;
  padraoDaOrganizacao: { provider: string; defaultModel: string | null };

  modelosHabilitados?: readonly string[];
}


export async function decidirParaOSeam(
  db: pg.Pool,
  input: EntradaDoSeam,
  deps: { log?: { warn: (msg: string, meta?: Record<string, unknown>) => void } } = {},
): Promise<DecisaoDeBinding> {
  const binding = await bindingOuNulo(db, input.organizationId, input.purpose, deps.log);


  let catalog: ModeloDoCatalogoEconomico[] | null = null;
  if (PONTOS_DE_TIER_ECONOMICO.has(input.purpose)) {
    try {
      catalog = await economicalCatalog(db, Date.now());
    } catch (err) {


      deps.log?.warn('llm: não consegui ler o catálogo — classificador fica no modelo herdado', {
        organization_id: input.organizationId,
        purpose: input.purpose,
        motivo: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return decidirBinding({
    pontoId: input.purpose,
    binding,
    agentePublicado: input.overrideDoAgente,


    modeloDeAmbiente: input.overrideDoAgente === null ? input.modeloDoCallSite : undefined,
    padraoDaOrganizacao: input.padraoDaOrganizacao,
    ...(catalog !== null
      ? {
          economicoDoProvedor: (provider: string, currentModel: string | null) => {
            const selected = escolherModeloEconomico(
              catalog ?? [],
              provider,
              currentModel,
              input.modelosHabilitados ?? [],
              temPrecoNoMotor,
            );
            return selected !== null &&
              isEconomicalCoolingDown(input.organizationId, provider, selected, Date.now())
              ? null
              : selected;
          },
        }
      : {}),
  });
}
