/** AS CAMADAS DE SEGURANÇA QUE SÃO ESCOLHA DA ORGANIZAÇÃO. */
import type pg from 'pg';

/** O vocabulário vive AQUI, não num CHECK do banco. */
export const CAMADAS_SEMANTICAS = ['promessa_semantica', 'jailbreak', 'afirmacao_clinica'] as const;

export type CamadaSemantica = (typeof CAMADAS_SEMANTICAS)[number];

/**
 * A quarta escolha: valores e negociação só com a equipe (#2877). Não custa nada,
 * não tem variável de ambiente e nasce desligada.
 */
export const CAMADA_RESTRICAO_COMERCIAL = 'restricao_comercial' as const;

/** Tudo que a tela de Segurança deixa ligar ou desligar — o que a rota aceita. */
export const CAMADAS_CONFIGURAVEIS = [...CAMADAS_SEMANTICAS, CAMADA_RESTRICAO_COMERCIAL] as const;

export type CamadaConfiguravel = (typeof CAMADAS_CONFIGURAVEIS)[number];

/** O que a organização escolheu. `null` = não escolheu; vale o ambiente. */
export type EscolhaDeCamadas = Record<CamadaSemantica, boolean | null>;

/** Nenhuma escolha — o estado de toda organização antes de alguém clicar. */
export const SEM_ESCOLHA: EscolhaDeCamadas = {
  promessa_semantica: null,
  jailbreak: null,
  afirmacao_clinica: null,
};

/** A precedência, isolada em função pura para ser testável sem banco. */
export function camadaLigada(escolhaDaOrg: boolean | null, padraoDoAmbiente: boolean): boolean {
  return escolhaDaOrg ?? padraoDoAmbiente;
}

/** Lê a escolha da organização. Uma query por turno, com as duas camadas juntas. */
export async function lerCamadasDaOrg(db: pg.Pool, organizationId: string): Promise<EscolhaDeCamadas> {
  try {
    const { rows } = await db.query<{ layer: string; enabled: boolean }>(
      `select layer, enabled from org_guardrail_layers where organization_id = $1`,
      [organizationId],
    );
    return escolhaDasLinhas(rows);
  } catch {
    return { ...SEM_ESCOLHA };
  }
}

/** As linhas de `org_guardrail_layers` de UMA organização, como escolha. */
export function escolhaDasLinhas(rows: ReadonlyArray<{ layer: string; enabled: boolean }>): EscolhaDeCamadas {
  const escolha: EscolhaDeCamadas = { ...SEM_ESCOLHA };
  for (const r of rows) {
    // Linha com camada que este build não conhece é ignorada, não é erro:
    if ((CAMADAS_SEMANTICAS as readonly string[]).includes(r.layer)) {
      escolha[r.layer as CamadaSemantica] = r.enabled;
    }
  }
  return escolha;
}

/**
 * O padrão do AMBIENTE de cada camada, para quem está FORA do worker (as rotas e
 * telas do servidor web) dizer o que o motor faz.
 */
export function padraoDasCamadasNoAmbiente(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<CamadaConfiguravel, boolean> {
  return {
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED === 'true',
    jailbreak: true,
    afirmacao_clinica: false,
    // Sem variável de ambiente: proibir a IA de falar de preço é decisão do negócio.
    restricao_comercial: false,
  };
}

/** O que vale para a organização, fora do worker: a escolha dela, ou o padrão do ambiente. */
export function camadasEfetivas(
  rows: ReadonlyArray<{ layer: string; enabled: boolean }>,
  padrao: Record<CamadaSemantica, boolean> = padraoDasCamadasNoAmbiente(),
): Record<CamadaSemantica, boolean> {
  const escolha = escolhaDasLinhas(rows);
  return {
    promessa_semantica: camadaLigada(escolha.promessa_semantica, padrao.promessa_semantica),
    jailbreak: camadaLigada(escolha.jailbreak, padrao.jailbreak),
    afirmacao_clinica: camadaLigada(escolha.afirmacao_clinica, padrao.afirmacao_clinica),
  };
}
