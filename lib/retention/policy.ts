
export const DEFAULT_QUEUE_RETENTION_DAYS = 90;
export const MIN_QUEUE_RETENTION_DAYS = 7;
export const DEFAULT_AUDIT_RETENTION_DAYS = 1825;
export const MIN_AUDIT_RETENTION_DAYS = 90;
export const DEFAULT_CALENDAR_MIRROR_RETENTION_DAYS = 90;

export const MIN_CALENDAR_MIRROR_RETENTION_DAYS = 7;

export const DEFAULT_LEAD_CAPTURE_RETENTION_DAYS = 365;
export const MIN_LEAD_CAPTURE_RETENTION_DAYS = 30;

export const DEFAULT_CASE_CONVERSATION_RETENTION_DAYS = 365;
export const MIN_CASE_CONVERSATION_RETENTION_DAYS = 90;

export const DEFAULT_HANDOFF_RETENTION_DAYS = 1825;
export const MIN_HANDOFF_RETENTION_DAYS = 90;

export const DEFAULT_CASE_NOTICE_RETENTION_DAYS = 180;
export const MIN_CASE_NOTICE_RETENTION_DAYS = 30;

export const DEFAULT_PROSPECTING_RETENTION_DAYS = 365;
export const MIN_PROSPECTING_RETENTION_DAYS = 90;

export const DEFAULT_JEV_OBSERVATION_RETENTION_DAYS = 90;
export const MIN_JEV_OBSERVATION_RETENTION_DAYS = 30;

export const DEFAULT_DRAFT_RETENTION_DAYS = 30;
export const MIN_DRAFT_RETENTION_DAYS = 7;

export const DEFAULT_GOLDEN_CANDIDATE_RETENTION_DAYS = 90;
export const MIN_GOLDEN_CANDIDATE_RETENTION_DAYS = 30;

export const DEFAULT_MEDIA_RETENTION_DAYS = 365;
export const MIN_MEDIA_RETENTION_DAYS = 30;

export const DEFAULT_AI_TELEMETRY_RETENTION_DAYS = 400;
export const MIN_AI_TELEMETRY_RETENTION_DAYS = 100;

export const DEFAULT_SEND_PACE_RETENTION_DAYS = 2;
export const MIN_SEND_PACE_RETENTION_DAYS = 2;

export const DEFAULT_SENT_COPY_RETENTION_DAYS = 30;
export const MIN_SENT_COPY_RETENTION_DAYS = 7;

export const DEFAULT_CHECKPOINT_RETENTION_DAYS = 180;
export const MIN_CHECKPOINT_RETENTION_DAYS = 30;

export const MAX_RETENTION_DAYS = 36500;

export interface ParsedRetention {
  readonly dias: number;
  readonly aviso: string | null;
}

export function parseRetention(
  raw: string | undefined,
  options: { readonly chave: string; readonly padrao: number; readonly piso: number },
): ParsedRetention {
  const text = (raw ?? "").trim();
  if (text === "") return { dias: options.padrao, aviso: null };

  const number = Number(text);
  if (!Number.isFinite(number) || !Number.isInteger(number) || number <= 0) {
    return {
      dias: options.padrao,
      aviso:
        `${options.chave}="${text}" isn't a whole number of days — using the default of ${options.padrao} days.`,
    };
  }

  if (number < options.piso) {
    return {
      dias: options.piso,
      aviso:
        `${options.chave}=${number} is below the floor of ${options.piso} days — using ${options.piso}.`,
    };
  }

  if (number > MAX_RETENTION_DAYS) {
    return {
      dias: MAX_RETENTION_DAYS,
      aviso:
        `${options.chave}=${number} is above the cap of ${MAX_RETENTION_DAYS} days — using ${MAX_RETENTION_DAYS}.`,
    };
  }

  return { dias: number, aviso: null };
}
