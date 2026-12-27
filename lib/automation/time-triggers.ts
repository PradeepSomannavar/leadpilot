


export const SILENCE_TRIGGER = "lead.silent_for";


export const STALLED_STAGE_TRIGGER = "lead.stage_stale";


export const SILENCE_DIRECTIONS = ["da_equipe", "do_cliente", "qualquer"] as const;
export type SilenceDirection = (typeof SILENCE_DIRECTIONS)[number];


export const MIN_DAYS = 1;
export const MAX_DAYS = 3650;


export interface SilenceConfig {

  dias: number;
  direcao: SilenceDirection;

  pipeline_id: string | null;

  proteger_pela_agenda: boolean;
}


export interface StaleStageConfig {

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


export function silenceConfig(raw: unknown): SilenceConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { dias: days, direcao: direction, pipeline_id: pipelineId, proteger_pela_agenda: protect } =
    raw as Record<string, unknown>;
  if (!Number.isInteger(days)) return null;
  const n = days as number;
  if (n < MIN_DAYS || n > MAX_DAYS) return null;
  if (typeof direction !== "string" || !(SILENCE_DIRECTIONS as readonly string[]).includes(direction)) {
    return null;
  }
  return {
    dias: n,
    direcao: direction as SilenceDirection,
    pipeline_id: textOrNull(pipelineId),
    proteger_pela_agenda: boolean(protect),
  };
}

export function staleStageConfig(raw: unknown): StaleStageConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { dias: days, pipeline_id: pipelineId, stage_id: stageId, proteger_pela_agenda: protect } =
    raw as Record<string, unknown>;
  if (!Number.isInteger(days)) return null;
  const n = days as number;
  if (n < MIN_DAYS || n > MAX_DAYS) return null;
  return {
    dias: n,
    pipeline_id: textOrNull(pipelineId),
    stage_id: textOrNull(stageId),
    proteger_pela_agenda: boolean(protect),
  };
}


export function directionColumn(direction: SilenceDirection): string {
  return direction === "da_equipe"
    ? "last_outbound_at"
    : direction === "do_cliente"
      ? "last_inbound_at"
      : "last_message_at";
}


export function silenceAnchor(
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


export function stageAnchor(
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


export function temporalTriggerKey(ruleId: string, leadId: string, anchor: string): string {
  return `${ruleId}:${leadId}:${anchor}`;
}


export function notTriggeredByTime(
  candidates: ReadonlyArray<{ leadId: string; ancora: string }>,
  alreadyIssued: ReadonlySet<string>,
  ruleId: string,
): Array<{ leadId: string; ancora: string }> {
  return candidates.filter((c) => !alreadyIssued.has(temporalTriggerKey(ruleId, c.leadId, c.ancora)));
}
