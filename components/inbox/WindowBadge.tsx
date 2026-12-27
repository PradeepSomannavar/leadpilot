"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";

import { templateSource } from "@/lib/channels/templates-source";
import { Badge } from "@/components/ui/badge";
import {
  windowState,
  formatElapsed,
  formatRemaining,
  URGENT_THRESHOLD_MS,
} from "@/lib/channels/window";
import { cn } from "@/lib/utils";

export function WindowBadge({
  provider,
  lastInboundAt,
}: {
  provider: string | null | undefined;
  lastInboundAt: string | null;
}) {
  const t = useT();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const usesTemplates = templateSource(provider) !== null;
  const state = windowState(provider, lastInboundAt, now);
  if (state.tipo === "sem_restricao") return null;

  if (state.tipo === "fechada") {
    const amount =
      state.fechadaHaMs === null
        ? t("The client never wrote")
        : `${t("Window closed")} ${formatElapsed(state.fechadaHaMs)}`;
    return (
      <Badge
        variant="outline"
        className="h-4 border-amber-400 px-1.5 text-[10px] text-amber-700 dark:border-amber-700 dark:text-amber-300"
        title={usesTemplates ? t(
          "24h have passed since the client's last message. Only an approved template can go out from here — free text is rejected by the platform.",
        ) : t("Wait for a new message from the client to reopen support on this network.")}
      >
        {amount} · {usesTemplates ? t("template only") : t("waiting for the client")}
      </Badge>
    );
  }

  const urgent = state.restanteMs <= URGENT_THRESHOLD_MS;
  return (
    <Badge
      variant="outline"
      className={cn(
        "h-4 px-1.5 text-[10px]",
        urgent && "border-amber-400 text-amber-700 dark:border-amber-700 dark:text-amber-300",
      )}
      title={usesTemplates ? t("Time left to write free text. After that, only an approved template.") : t("Time left to reply. A new message from the client reopens the window.")}
    >
      {t("Window")} {formatRemaining(state.restanteMs)}
    </Badge>
  );
}
