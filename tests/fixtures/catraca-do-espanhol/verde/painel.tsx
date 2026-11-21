import { ROTULO_DA_ETAPA } from "./rotulos";

const t = (texto: string) => texto;

export function PainelDaEtapa({ etapa }: { etapa: keyof typeof ROTULO_DA_ETAPA }) {
  return <p>{t(ROTULO_DA_ETAPA[etapa])}</p>;
}
