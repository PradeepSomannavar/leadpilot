"use client";
import Link from "next/link";
import { Buildings } from "@/lib/ui/icons";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { useT } from "@/hooks/i18n/useT";

/**
 * Sticky top banner that signals the user is operating in cross-tenant
 * Platform mode.
 */
export function PlatformModeBanner() {
  const t = useT();
  return (
    <div role="region" aria-label={t("Platform mode")} className="sticky top-0 z-40 w-full bg-bg">
      <div className="flex h-10 w-full items-center justify-between border-b border-warning/35 bg-warning-bg px-4 text-warning-fg">
        <div className="flex items-center gap-2 text-sm">
          <Buildings size={18} weight="fill" aria-hidden />
          <span className="font-semibold tracking-tight">{t("PLATFORM MODE")}</span>
          <span className="hidden opacity-80 sm:inline">{t("— cross-tenant operation")}</span>
        </div>
        <div className="flex items-center gap-1">
          {/* 40px de tarja não comportam os 44px de alvo de toque do `size="icon"`.
              O mesmo já valia para o link ao lado, que é `text-xs`: quem opera o
              modo plataforma está num desktop, com cursor. */}
          <ThemeToggle className="h-7 w-7 text-warning-fg lg:h-7 lg:w-7" />
          <Link
            href="/app"
            className="rounded-md px-2 py-1 text-xs font-medium underline-offset-2 hover:underline"
          >
            {t("Exit to personal app")}
          </Link>
        </div>
      </div>
    </div>
  );
}
