"use client";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { CheckCircle, Clock, Pause, PaperPlaneTilt, Warning, X } from "@/lib/ui/icons";
import type { StatusDaCampanha } from "@/lib/campanhas/tipos";

type Variant = "default" | "neutral" | "success" | "warning" | "error" | "info";

const APPEARANCE: Record<
  StatusDaCampanha,
  { rotulo: string; variante: Variant; Icone: typeof Clock }
> = {
  draft: { rotulo: "Draft", variante: "neutral", Icone: Clock },
  preparing: { rotulo: "Montando a lista", variante: "info", Icone: Clock },
  ready: { rotulo: "Ready to start", variante: "info", Icone: CheckCircle },
  scheduled: { rotulo: "Scheduled", variante: "info", Icone: Clock },
  running: { rotulo: "Sending", variante: "success", Icone: PaperPlaneTilt },
  paused: { rotulo: "Paused", variante: "warning", Icone: Pause },
  completed: { rotulo: "Completed", variante: "success", Icone: CheckCircle },
  cancelled: { rotulo: "Canceled", variante: "neutral", Icone: X },
  failed: { rotulo: "Failed", variante: "error", Icone: Warning },
};

export function EstadoDaCampanha({ status }: { status: StatusDaCampanha }) {
  const t = useT();
  const a = APPEARANCE[status];
  if (!a) return <Badge variant="neutral">{status}</Badge>;
  const { Icone: Icon } = a;
  return (
    <Badge variant={a.variante}>
      <Icon size={12} weight="bold" aria-hidden />
      {t(a.rotulo)}
    </Badge>
  );
}

export function rotuloDoEstado(status: StatusDaCampanha): string {
  return APPEARANCE[status]?.rotulo ?? status;
}
