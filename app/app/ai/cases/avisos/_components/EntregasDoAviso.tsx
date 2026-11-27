"use client";
/** The latest alerts list: the delivery log's user-facing surface. */
import Link from "next/link";
import { format } from "date-fns";

import { Card } from "@/components/ui/card";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import type { EntregaNaTela } from "@/lib/escalacao/tela-do-aviso";
import type { LacoDoAviso } from "@/lib/escalacao/laco-do-aviso";
import { ArrowSquareOut } from "@/lib/ui/icons";

/** Plain-language label for each delivery status. */
const DELIVERY_STATUS = {
  pendente: "Trying to send",
  enviado: "Delivered",
  falhou: "Not sent",
  cancelado: "Canceled",
} as const;

function status(status: string): string {
  return status in DELIVERY_STATUS
    ? DELIVERY_STATUS[status as keyof typeof DELIVERY_STATUS]
    : status;
}

function errorMessage(codigo: string | null): string | null {
  if (!codigo) return null;
  return codigo in FRASE_DO_ERRO_DO_AVISO
    ? FRASE_DO_ERRO_DO_AVISO[codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO]
    : null;
}

export function EntregasDoAviso({
  entregas: deliveries,
  laco: loop,
}: {
  entregas: EntregaNaTela[];
  laco: LacoDoAviso;
}) {
  const t = useT();
  const locale = useLocaleDeData();

  return (
    <Card className="p-4">
      <div className="mb-3 space-y-1">
        <h2 className="text-sm font-semibold">{t("Latest case alerts")}</h2>
        <p className="text-xs text-muted-foreground">
          {t(
            "This list records case alerts. The result of handoff-to-human alerts appears in the corresponding item in the Alert center.",
          )}
        </p>
      </div>

      {deliveries.length === 0 ? (
        <p
          className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground"
          data-testid="entregas-vazias"
        >
          {t(
            "No case alerts in this list yet. Attempts show up here when the assistant opens a case, even if they fail.",
          )}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="lista-de-entregas">
          {deliveries.map((delivery) => {
            const frase = errorMessage(delivery.erro_codigo);
            const when = delivery.enviado_em ?? delivery.created_at;
            return (
              <li key={delivery.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {format(new Date(when), "MM/dd 'at' HH:mm", { locale })}
                </span>
                <span
                  className="text-xs font-medium"
                  data-testid={`entrega-situacao-${delivery.status}`}
                >
                  {t(status(delivery.status))}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(delivery.update_event_id ? "Client reply" : "Opening")}
                </span>
                <span className="text-xs text-muted-foreground">{delivery.destino_mascarado}</span>
                <Link
                  href={`/app/ai/cases?caso=${delivery.case_id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t("Open the conversation")}
                  <ArrowSquareOut className="h-3 w-3" />
                </Link>
                {frase ? (
                  <span className="basis-full text-xs text-muted-foreground">{t(frase)}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <FeedbackLoop laco={loop} />
    </Card>
  );
}

/**
 * "Did the alert help?"—the only question that justifies keeping this feature.
 */
function FeedbackLoop({ laco: loop }: { laco: LacoDoAviso }) {
  const t = useT();
  const hasSample = loop.comAviso.respondidos > 0 || loop.semAviso.respondidos > 0;

  return (
    <div className="mt-4 border-t pt-3" data-testid="laco-do-aviso">
      <h3 className="text-xs font-semibold">{t("Is the alert speeding up response?")}</h3>
      {!hasSample ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            "There aren't enough cases in the last 30 days to compare yet. The comparison will appear on its own once there are.",
          )}
        </p>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Metric
            titulo={t("Cases where the alert arrived")}
            casos={loop.comAviso.casos}
            respondidos={loop.comAviso.respondidos}
            minutos={loop.comAviso.medianaMinutos}
          />
          <Metric
            titulo={t("Cases without an alert")}
            casos={loop.semAviso.casos}
            respondidos={loop.semAviso.respondidos}
            minutos={loop.semAviso.medianaMinutos}
          />
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t(
          "Typical time between the assistant getting stuck and someone on the team acting, over the last 30 days. Both groups count from the same moment.",
        )}
      </p>
    </div>
  );
}

function Metric({
  titulo,
  casos: cases,
  respondidos,
  minutos: minutes,
}: {
  titulo: string;
  casos: number;
  respondidos: number;
  minutos: number | null;
}) {
  const t = useT();
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-lg font-semibold tabular-nums">
        {minutes === null ? "—" : `${minutes} min`}
      </p>
      <p className="text-[11px] text-muted-foreground">
        {respondidos}/{cases} {t("cases already had a team action")}
      </p>
    </div>
  );
}
