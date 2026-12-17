"use client";
import Link from "next/link";
import { Warning } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

/** O SINAL PERSISTENTE DE "SEM SMTP" NO PAINEL DO ADMIN (#2755, item 3). */
export function MissingSmtpNotice() {
  const t = useT();
  return (
    <div role="status" aria-label={t("Warning: no SMTP in the installation")} className="sticky top-10 z-30 w-full bg-bg">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/35 bg-warning-bg px-4 py-2 text-sm text-warning-fg">
        <span className="flex items-center gap-2">
          <Warning size={18} weight="fill" aria-hidden />
          <span className="font-semibold tracking-tight">{t("No SMTP configured")}</span>
        </span>
        <span className="opacity-80">
          {t("Invitations, password recovery and email alerts don't go out over SMTP until you set it up here.")}
        </span>
        <Link
          href="/admin/email"
          className="rounded-md px-2 py-1 font-medium underline underline-offset-2"
        >
          {t("Set up in /admin/email")}
        </Link>
      </div>
    </div>
  );
}
