"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { fraseDaFaixa } from "@/lib/cobranca/faixa";

export function FaixaDoTesteGratis({ dias: days }: { dias: number }) {
  const t = useT();
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-2 border-b border-sky-300 bg-sky-50 px-4 py-2 text-sm text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/60 dark:text-sky-50"
    >
      <span>{t(fraseDaFaixa(days)).replace("{n}", String(days))}</span>
      <Link href="/app/settings/billing" className="font-medium underline">
        {t("View the plan")}
      </Link>
    </div>
  );
}
