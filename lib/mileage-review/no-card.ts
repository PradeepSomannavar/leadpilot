import { localDay, organizationTimeZone } from "@/lib/automation/cron-de-data";
import { mileageReviewConfiguration } from "@/lib/mileage-review/account";
import { scheduleNextReview, type SchedulingResult } from "@/lib/mileage-review/decision";
import { isMileageReviewEnabled } from "@/lib/mileage-review/module";

export interface CardPorts {
  fusoDaOrganizacao: () => Promise<string | null>;
  gravarCampos: (fields: Record<string, unknown>) => Promise<boolean>;
}

export async function scheduleNextReviewOnCard(args: {
  settings: Record<string, unknown> | null;
  camposAnteriores?: Record<string, unknown> | undefined;
  campos: Record<string, unknown>;
  portas: CardPorts;
  agora?: Date;
}): Promise<SchedulingResult> {
  const declared = mileageReviewConfiguration(args.settings);
  if (!declared.ok && declared.motivo === "ausente") {
    return { status: "nenhuma_escrita", motivo: "sem_configuracao" };
  }
  if (!(await isMileageReviewEnabled())) {
    return { status: "nenhuma_escrita", motivo: "modulo_desligado" };
  }

  let timezone: string | null = null;
  try {
    timezone = await args.portas.fusoDaOrganizacao();
  } catch {
    timezone = null;
  }

  return scheduleNextReview(
    {
      settings: args.settings,
      campos: args.campos,
      camposAnteriores: args.camposAnteriores,
      hoje: localDay(args.agora ?? new Date(), organizationTimeZone(timezone)),
    },
    args.portas.gravarCampos,
  );
}
