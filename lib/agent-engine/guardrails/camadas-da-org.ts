/** AS CAMADAS DE SEGURANÇA QUE SÃO ESCOLHA DA ORGANIZAÇÃO. */
import type pg from 'pg';


export const CAMADAS_SEMANTICAS = ['promessa_semantica', 'jailbreak', 'afirmacao_clinica'] as const;

export type CamadaSemantica = (typeof CAMADAS_SEMANTICAS)[number];


export const CAMADA_RESTRICAO_COMERCIAL = 'restricao_comercial' as const;

/** Tudo que a tela de Segurança deixa ligar ou desligar — o que a rota aceita. */
export const CAMADAS_CONFIGURAVEIS = [...CAMADAS_SEMANTICAS, CAMADA_RESTRICAO_COMERCIAL] as const;

export type CamadaConfiguravel = (typeof CAMADAS_CONFIGURAVEIS)[number];


export type EscolhaDeCamadas = Record<CamadaSemantica, boolean | null>;


export const SEM_ESCOLHA: EscolhaDeCamadas = {
  promessa_semantica: null,
  jailbreak: null,
  afirmacao_clinica: null,
};


export function camadaLigada(orgChoice: boolean | null, environmentDefault: boolean): boolean {
  return orgChoice ?? environmentDefault;
}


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


export function escolhaDasLinhas(rows: ReadonlyArray<{ layer: string; enabled: boolean }>): EscolhaDeCamadas {
  const choice: EscolhaDeCamadas = { ...SEM_ESCOLHA };
  for (const r of rows) {

    if ((CAMADAS_SEMANTICAS as readonly string[]).includes(r.layer)) {
      choice[r.layer as CamadaSemantica] = r.enabled;
    }
  }
  return choice;
}


export function padraoDasCamadasNoAmbiente(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<CamadaConfiguravel, boolean> {
  return {
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED === 'true',
    jailbreak: true,
    afirmacao_clinica: false,

    restricao_comercial: false,
  };
}


export function camadasEfetivas(
  rows: ReadonlyArray<{ layer: string; enabled: boolean }>,
  defaultValue: Record<CamadaSemantica, boolean> = padraoDasCamadasNoAmbiente(),
): Record<CamadaSemantica, boolean> {
  const choice = escolhaDasLinhas(rows);
  return {
    promessa_semantica: camadaLigada(choice.promessa_semantica, defaultValue.promessa_semantica),
    jailbreak: camadaLigada(choice.jailbreak, defaultValue.jailbreak),
    afirmacao_clinica: camadaLigada(choice.afirmacao_clinica, defaultValue.afirmacao_clinica),
  };
}
