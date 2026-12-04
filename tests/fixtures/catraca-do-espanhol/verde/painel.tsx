import { ROTULO_DA_ETAPA } from "./rotulos";

const t = (text: string) => text;

export function PainelDaEtapa({ etapa: stage }: { etapa: keyof typeof ROTULO_DA_ETAPA }) {
  return <p>{t(ROTULO_DA_ETAPA[stage])}</p>;
}
