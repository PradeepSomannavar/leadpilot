import { localDay, organizationTimeZone } from "@/lib/automation/cron-de-data";
import { configuracaoDeRevisaoPorKm } from "@/lib/revisao-por-km/conta";
import { armarProximaRevisao, type ResultadoDaArmacao } from "@/lib/revisao-por-km/decisao";
import { revisaoPorKmLigada } from "@/lib/revisao-por-km/modulo";

export interface PortasDoCard {
  fusoDaOrganizacao: () => Promise<string | null>;
  gravarCampos: (fields: Record<string, unknown>) => Promise<boolean>;
}

export async function armarProximaRevisaoNoCard(args: {
  settings: Record<string, unknown> | null;
  camposAnteriores?: Record<string, unknown> | undefined;
  campos: Record<string, unknown>;
  portas: PortasDoCard;
  agora?: Date;
}): Promise<ResultadoDaArmacao> {
  const declared = configuracaoDeRevisaoPorKm(args.settings);
  if (!declared.ok && declared.motivo === "ausente") {
    return { status: "nenhuma_escrita", motivo: "sem_configuracao" };
  }
  if (!(await revisaoPorKmLigada())) {
    return { status: "nenhuma_escrita", motivo: "modulo_desligado" };
  }

  let timezone: string | null = null;
  try {
    timezone = await args.portas.fusoDaOrganizacao();
  } catch {
    timezone = null;
  }

  return armarProximaRevisao(
    {
      settings: args.settings,
      campos: args.campos,
      camposAnteriores: args.camposAnteriores,
      hoje: localDay(args.agora ?? new Date(), organizationTimeZone(timezone)),
    },
    args.portas.gravarCampos,
  );
}
