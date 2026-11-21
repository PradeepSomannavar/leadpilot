"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";

import { Robot, Gear } from "@/lib/ui/icons";
import { autorNaTela, mudadoPorAgente } from "@/lib/operacao/autoria";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

/** Quem mexeu nesta configuração por último — ao lado do estado que ele mudou. */
export function SeloDeAutoria({
  kind,
  em,
  className,
}: {
  kind: string | null;
  em: string | null;
  className?: string;
}) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const texto = autorNaTela(kind);
  if (!texto) return null;

  const doAgente = mudadoPorAgente(kind);
  const Icone = doAgente ? Robot : Gear;
  const quando = em
    ? ` ${formatDistanceToNowStrict(new Date(em), { addSuffix: true, locale: localeDaData })}`
    : "";

  return (
    <Link
      href="/app/audit"
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-sm text-xs underline-offset-2 hover:underline",
        doAgente ? "font-medium text-accent" : "text-muted-foreground",
        className,
      )}
      data-autoria={kind ?? "desconhecida"}
      title={t("View what changed in the history")}
    >
      <Icone className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        {t(texto)}
        {quando} {t("— view what changed")}
      </span>
    </Link>
  );
}
