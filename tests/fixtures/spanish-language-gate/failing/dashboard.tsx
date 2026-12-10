import { STAGE_LABEL } from "./labels";

const t = (text: string) => text;

export function StageDashboard({ etapa: stage }: { etapa: keyof typeof STAGE_LABEL }) {
  return <p>{t(STAGE_LABEL[stage])}</p>;
}
