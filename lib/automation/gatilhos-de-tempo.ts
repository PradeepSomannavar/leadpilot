/**
 * Os dois gatilhos por TEMPO (issue #1540): "N dias sem mensagem" e "N dias na
 * mesma etapa".
 */

/** O nome do gatilho de silêncio no `event_log`, na regra e no rótulo da tela. */
export const GATILHO_SILENCIO = "lead.silent_for";

/** O nome do gatilho de etapa parada no `event_log`, na regra e no rótulo. */
export const GATILHO_ETAPA_PARADA = "lead.stage_stale";

/**
 * As três direções do silêncio, na pergunta que o operador faz: silêncio de
 * QUEM?
 */
export const DIRECOES_DO_SILENCIO = ["da_equipe", "do_cliente", "qualquer"] as const;
export type DirecaoDoSilencio = (typeof DIRECOES_DO_SILENCIO)[number];

/** Dez anos de silêncio é dedo no teclado, não regra. Abaixo de 1 dia é flood. */
export const DIAS_MIN = 1;
export const DIAS_MAX = 3650;

/** O que a regra guarda em `automation_rules.trigger_config` — silêncio. */
export interface ConfigDoSilencio {
  /** Dias sem mensagem na direção escolhida. */
  dias: number;
  direcao: DirecaoDoSilencio;
  /** Recorte de funil. `null` = todos os funis da organização. */
  pipeline_id: string | null;
  /**
   * Lead com compromisso futuro não gera lembrete (mesma proteção que as ações
   * de mensagem já aplicam — `lib/agenda/protecao-followup.ts`).
   */
  proteger_pela_agenda: boolean;
}

/** O que a regra guarda em `automation_rules.trigger_config` — etapa parada. */
export interface ConfigDaEtapaParada {
  /** Dias na MESMA etapa. */
  dias: number;
  pipeline_id: string | null;
  /** Recorte de etapa. `null` = qualquer etapa. */
  stage_id: string | null;
  proteger_pela_agenda: boolean;
}

function textoOuNulo(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function booleano(v: unknown, padrao = false): boolean {
  return typeof v === "boolean" ? v : padrao;
}

/** Lê a configuração do gatilho como ela veio do banco (jsonb) ou da tela. */
export function configDoSilencio(bruto: unknown): ConfigDoSilencio | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const { dias, direcao, pipeline_id: pipelineId, proteger_pela_agenda: proteger } =
    bruto as Record<string, unknown>;
  if (!Number.isInteger(dias)) return null;
  const n = dias as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;
  if (typeof direcao !== "string" || !(DIRECOES_DO_SILENCIO as readonly string[]).includes(direcao)) {
    return null;
  }
  return {
    dias: n,
    direcao: direcao as DirecaoDoSilencio,
    pipeline_id: textoOuNulo(pipelineId),
    proteger_pela_agenda: booleano(proteger),
  };
}

export function configDaEtapaParada(bruto: unknown): ConfigDaEtapaParada | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const { dias, pipeline_id: pipelineId, stage_id: stageId, proteger_pela_agenda: proteger } =
    bruto as Record<string, unknown>;
  if (!Number.isInteger(dias)) return null;
  const n = dias as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;
  return {
    dias: n,
    pipeline_id: textoOuNulo(pipelineId),
    stage_id: textoOuNulo(stageId),
    proteger_pela_agenda: booleano(proteger),
  };
}

/** A coluna de `conversations` que responde pela direção escolhida. */
export function colunaDaDirecao(direcao: DirecaoDoSilencio): string {
  return direcao === "da_equipe"
    ? "last_outbound_at"
    : direcao === "do_cliente"
      ? "last_inbound_at"
      : "last_message_at";
}

/** A âncora do silêncio, ou `null` quando ainda não se passaram N dias. */
export function ancoraDoSilencio(
  ultimaMensagem: string | null,
  nascidoEm: string,
  agora: Date,
  dias: number,
): string | null {
  const referencia = Date.parse(ultimaMensagem ?? "") || Date.parse(nascidoEm);
  if (Number.isNaN(referencia)) return null;
  if (agora.getTime() - referencia < dias * 86_400_000) return null;
  return new Date(referencia).toISOString();
}

/**
 * A âncora da etapa parada, ou `null` quando o negócio está na etapa há menos
 * de N dias.
 */
export function ancoraDaEtapa(
  stageChangedAt: string | null,
  agora: Date,
  dias: number,
): string | null {
  if (!stageChangedAt) return null;
  const entrada = Date.parse(stageChangedAt);
  if (Number.isNaN(entrada)) return null;
  if (agora.getTime() - entrada < dias * 86_400_000) return null;
  return new Date(entrada).toISOString();
}

/** A chave do "já disparei": regra + negócio + ÂNCORA. */
export function chaveDeDisparoTemporal(regraId: string, leadId: string, ancora: string): string {
  return `${regraId}:${leadId}:${ancora}`;
}

/** Tira do lote quem já disparou ESTA regra com a MESMA âncora. */
export function naoDisparadosTemporais(
  candidatos: ReadonlyArray<{ leadId: string; ancora: string }>,
  jaEmitidos: ReadonlySet<string>,
  regraId: string,
): Array<{ leadId: string; ancora: string }> {
  return candidatos.filter((c) => !jaEmitidos.has(chaveDeDisparoTemporal(regraId, c.leadId, c.ancora)));
}
