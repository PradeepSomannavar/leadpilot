import type { CalendarProtection } from "@/lib/calendar/protection-followup";


export type RiskBucket = "critico" | "em_risco" | "em_voo" | "em_dia";


export const RISK_COLD_HOURS = 24;
export const RISK_CRITICAL_HOURS = 72;


export interface StageWindow {
  coldHours: number;
  criticalHours: number;
}


export function resolveStageWindow(
  stage?: { expected_duration_hours?: number | null } | null,
): StageWindow {
  const configured = stage?.expected_duration_hours;
  const coldHours =
    typeof configured === "number" && configured > 0 ? configured : RISK_COLD_HOURS;
  return {
    coldHours,
    criticalHours: coldHours * (RISK_CRITICAL_HOURS / RISK_COLD_HOURS),
  };
}

export interface RiskInput {

  lastActivityAt: Date;
  now: Date;

  inFlight: boolean;
  agenda?: CalendarProtection;

  window: StageWindow;
}

export interface RiskResult {
  bucket: RiskBucket;
  hoursSinceActivity: number;

  onRadar: boolean;
}

export function classifyRisk({ lastActivityAt, now, inFlight, window, agenda: calendar }: RiskInput): RiskResult {
  const { coldHours, criticalHours } = window;
  const hoursSinceActivity = Math.max(
    0,
    (now.getTime() - lastActivityAt.getTime()) / 3_600_000,
  );
  let bucket: RiskBucket;
  if (calendar?.adiar) {
    bucket = "em_voo";
  } else if (calendar?.motivo === "presenca_vencida") {
    bucket = "critico";
  } else if (hoursSinceActivity < coldHours) {
    bucket = "em_dia";
  } else if (inFlight) {
    bucket = "em_voo";
  } else if (hoursSinceActivity >= criticalHours) {
    bucket = "critico";
  } else {
    bucket = "em_risco";
  }
  return { bucket, hoursSinceActivity, onRadar: bucket !== "em_dia" };
}


const BUCKET_RANK: Record<RiskBucket, number> = {
  critico: 0,
  em_risco: 1,
  em_voo: 2,
  em_dia: 3,
};


export function compareRisk(
  a: { bucket: RiskBucket; hoursSinceActivity: number },
  b: { bucket: RiskBucket; hoursSinceActivity: number },
): number {
  const byBucket = BUCKET_RANK[a.bucket] - BUCKET_RANK[b.bucket];
  return byBucket !== 0 ? byBucket : b.hoursSinceActivity - a.hoursSinceActivity;
}
