"use client";
import type { MouseEvent } from "react";

import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import { useDecideReactivation } from "@/hooks/kanban/useReactivation";

interface ReactivationSlotProps {
  leadId: string;
  proposalId: string;
  pipelineId: string;
  expiresAt: string;
}

function amountMissing(
  iso: string,
  t: (text: string) => string,
  nowLocal = Date.now(),
): string {
  const ms = new Date(iso).getTime() - nowLocal;
  if (ms <= 0) return t("due soon");
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))}min`;
  if (h < 24) return `${Math.round(h)}h`;
  return `${Math.round(h / 24)}d`;
}

export function ReactivationSlot({
  leadId,
  proposalId,
  pipelineId,
  expiresAt,
}: ReactivationSlotProps) {
  const t = useT();
  const decideLocal = useDecideReactivation(pipelineId);

  const decide = (e: MouseEvent<HTMLButtonElement>, decision: "accept" | "dismiss") => {
    e.stopPropagation();
    decideLocal.mutate({ leadId, decision, proposalId });
  };

  const remaining = amountMissing(expiresAt, t);

  return (
    <>
      <span
        className="min-w-0 flex-1 truncate text-warning-fg"
        title={t("This deal stopped responding")}
      >
        {t("Resume contact?")}{" "}
        <span className="text-text-muted" title={`${t("The suggestion expires in")} ${remaining}`}>
          · {remaining}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={decideLocal.isPending}
          onClick={(e) => decide(e, "accept")}
          aria-label={t("Resume contact with this deal")}
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors",
            "bg-warning-fg/10 text-warning-fg hover:bg-warning-fg/20",
            "disabled:opacity-50",
          )}
        >
          {t("Resume")}
        </button>
        <button
          type="button"
          disabled={decideLocal.isPending}
          onClick={(e) => decide(e, "dismiss")}
          aria-label={t("Close: don't resume this deal")}
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
            "text-text-muted hover:bg-surface-elevated hover:text-text",
            "disabled:opacity-50",
          )}
        >
          {t("Close")}
        </button>
      </span>
    </>
  );
}
