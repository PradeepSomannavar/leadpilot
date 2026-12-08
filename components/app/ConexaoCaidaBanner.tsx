"use client";
import Link from "next/link";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { ROLE_RANK } from "@/lib/auth/types";
import type { DisconnectedConnection } from "@/lib/channels/health";

export function ConnectionDownBanner({ caidas: dropped }: { caidas: DisconnectedConnection[] }) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  if (dropped.length === 0) return null;

  const canOpenConnections = (user.is_platform_admin && !user.support)
    || (activeOrg !== null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin);
  const one = dropped.length === 1 ? dropped[0] : null;
  const needsScan = dropped.some((c) => c.status === "SCAN_QR_CODE");

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-red-300 bg-red-100/95 px-4 py-2 text-sm text-red-950 backdrop-blur dark:border-red-800/60 dark:bg-red-950/70 dark:text-red-50"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden>🔌</span>
        <span>
          {one ? (
            <>
              WhatsApp <strong className="font-semibold">{one.apelido}</strong>{" "}
              {t("is disconnected")}
            </>
          ) : (
            <>
              <strong className="font-semibold">
                {dropped.length} {t("connections")}
              </strong>{" "}
              {t("of WhatsApp are disconnected")}
            </>
          )}
          {` — ${t("no messages come in or go out.")}`}
        </span>
      </div>
      {canOpenConnections ? <Link
        href="/app/connections"
        className="rounded-md border border-red-400 bg-white/70 px-3 py-1 font-medium max-md:inline-flex max-md:min-h-11 max-md:items-center text-red-950 hover:bg-white dark:border-red-700 dark:bg-red-900/40 dark:text-red-50 dark:hover:bg-red-900/70"
      >
        {needsScan ? t("Scan the QR code") : t("View connections")}
      </Link> : <span>{t("Ask an administrator to review the WhatsApp connection.")}</span>}
    </div>
  );
}
