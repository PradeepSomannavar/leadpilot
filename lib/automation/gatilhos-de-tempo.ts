


export const GATILHO_SILENCIO = "lead.silent_for";


export const GATILHO_ETAPA_PARADA = "lead.stage_stale";


export const DIRECOES_DO_SILENCIO = ["da_equipe", "do_cliente", "qualquer"] as const;
export type DirecaoDoSilencio = (typeof DIRECOES_DO_SILENCIO)[number];


export const DIAS_MIN = 1;
export const DIAS_MAX = 3650;


export interface ConfigDoSilencio {

  dias: number;
  direcao: DirecaoDoSilencio;

  pipeline_id: string | null;

  proteger_pela_agenda: boolean;
}


export interface ConfigDaEtapaParada {

  dias: number;
  pipeline_id: string | null;

  stage_id: string | null;
  proteger_pela_agenda: boolean;
}

function textOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function boolean(v: unknown, defaultValue = false): boolean {
  return typeof v === "boolean" ? v : defaultValue;
}


export function configDoSilencio(raw: unknown): ConfigDoSilencio | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { dias: days, direcao: direction, pipeline_id: pipelineId, proteger_pela_agenda: protect } =
    raw as Record<string, unknown>;
  if (!Number.isInteger(days)) return null;
  const n = days as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;
  if (typeof direction !== "string" || !(DIRECOES_DO_SILENCIO as readonly string[]).includes(direction)) {
    return null;
  }
  return {
    dias: n,
    direcao: direction as DirecaoDoSilencio,
    pipeline_id: textOrNull(pipelineId),
    proteger_pela_agenda: boolean(protect),
  };
}

export function configDaEtapaParada(raw: unknown): ConfigDaEtapaParada | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { dias: days, pipeline_id: pipelineId, stage_id: stageId, proteger_pela_agenda: protect } =
    raw as Record<string, unknown>;
  if (!Number.isInteger(days)) return null;
  const n = days as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;
  return {
    dias: n,
    pipeline_id: textOrNull(pipelineId),
    stage_id: textOrNull(stageId),
    proteger_pela_agenda: boolean(protect),
  };
}


export function colunaDaDirecao(direction: DirecaoDoSilencio): string {
  return direction === "da_equipe"
    ? "last_outbound_at"
    : direction === "do_cliente"
      ? "last_inbound_at"
      : "last_message_at";
}


export function ancoraDoSilencio(
  lastMessage: string | null,
  createdAt: string,
  now: Date,
  days: number,
): string | null {
  const reference = Date.parse(lastMessage ?? "") || Date.parse(createdAt);
  if (Number.isNaN(reference)) return null;
  if (now.getTime() - reference < days * 86_400_000) return null;
  return new Date(reference).toISOString();
}


export function ancoraDaEtapa(
  stageChangedAt: string | null,
  now: Date,
  days: number,
): string | null {
  if (!stageChangedAt) return null;
  const entry = Date.parse(stageChangedAt);
  if (Number.isNaN(entry)) return null;
  if (now.getTime() - entry < days * 86_400_000) return null;
  return new Date(entry).toISOString();
}


export function chaveDeDisparoTemporal(ruleId: string, leadId: string, anchor: string): string {
  return `${ruleId}:${leadId}:${anchor}`;
}


export function naoDisparadosTemporais(
  candidates: ReadonlyArray<{ leadId: string; ancora: string }>,
  alreadyIssued: ReadonlySet<string>,
  ruleId: string,
): Array<{ leadId: string; ancora: string }> {
  return candidates.filter((c) => !alreadyIssued.has(chaveDeDisparoTemporal(ruleId, c.leadId, c.ancora)));
}
