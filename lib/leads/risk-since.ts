import { type RiskBucket, type StageWindow } from "@/lib/leads/risk-radar";


export function sinceDoBucket(
  bucket: RiskBucket,
  lastActivityAt: Date,
  window: StageWindow,

  now: Date,
): Date {
  const h = (hours: number): Date =>
    new Date(lastActivityAt.getTime() + hours * 3_600_000);


  const limit = (d: Date): Date => (d.getTime() > now.getTime() ? now : d);
  switch (bucket) {
    case "critico":
      return limit(h(window.criticalHours));
    case "em_risco":


    case "em_voo":
      return limit(h(window.coldHours));
    case "em_dia":

      return limit(lastActivityAt);
  }
}
