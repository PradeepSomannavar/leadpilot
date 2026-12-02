"use client";

import Link from "next/link";

import { FaixaDoTesteGratis } from "@/components/cobranca/FaixaDoTesteGratis";
import { useT } from "@/hooks/i18n/useT";
import type { FaixaDaCobranca as Faixa } from "@/lib/cobranca/faixa";
import { formatadorDeData } from "@/lib/cobranca/fuso";
import { linkDePagamentoSeguro } from "@/lib/cobranca/link";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";

const PANEL = "/app/settings/billing";

export function FaixaDaCobranca({ faixa: banner, fuso: timezone = null }: { faixa: Exclude<Faixa, null>; fuso?: string | null }) {
  const t = useT();
  const language = useIdioma();
  const dayLocal = (v: string | null) => (v ? formatadorDeData(language, timezone, { day: "2-digit", month: "2-digit" }).format(new Date(v)) : "");
  if (banner.tipo === "teste") return <FaixaDoTesteGratis dias={banner.dias} />;

  const urgent = banner.tipo === "atraso" || banner.tipo === "teste_acabou" || banner.tipo === "avise_o_admin";
  const style = urgent || banner.tipo === "cancelada" ? "border-error-fg/30 bg-error-bg text-error-fg" : "border-info-fg/30 bg-info-bg text-info-fg";
  const text =
    banner.tipo === "atraso"
      ? banner.desde
        ? t("We haven't detected the payment for {data}.").replace("{data}", dayLocal(banner.desde))
        : t("There's an open payment.")
      : banner.tipo === "teste_acabou"
        ? t("Your free trial ended on {data}. Subscribe to keep using it.").replace("{data}", dayLocal(banner.desde))
        : banner.tipo === "avise_o_admin"
          ? t("There's a pending payment for this company. Let whoever manages it know to avoid suspension.")
          : banner.tipo === "cancelamento"
            ? t("Your subscription ends on {data}.").replace("{data}", dayLocal(banner.ate))
            : t("Your subscription was canceled.");
  const linkSafe = banner.tipo === "atraso" ? linkDePagamentoSeguro(banner.link) : null;
  const action =
    banner.tipo === "avise_o_admin" ? null : linkSafe ? (
      <a href={linkSafe} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
        {t("Pay now")}
      </a>
    ) : (
      <Link href={PANEL} className="font-semibold underline">
        {t(banner.tipo === "atraso" ? "Pay now" : banner.tipo === "teste_acabou" ? "Subscribe" : "Subscribe again")}
      </Link>
    );

  return (
    <div role={urgent ? "alert" : "status"} className={`flex flex-wrap items-center justify-center gap-3 border-b px-4 py-2 text-sm ${style}`}>
      <span>{text}</span>
      {action}
    </div>
  );
}
