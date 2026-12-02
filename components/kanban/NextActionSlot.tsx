"use client";
import type { MouseEvent } from "react";

import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import { useDecidirProximaAcao } from "@/hooks/kanban/useNextAction";

interface NextActionSlotProps {
  label: string;
  leadId: string;
  approvedSeq: number;
  pipelineId: string;
}

export function NextActionSlot({
  label,
  leadId,
  approvedSeq,
  pipelineId,
}: NextActionSlotProps) {
  const t = useT();
  const decideLocal = useDecidirProximaAcao(pipelineId);

  const decide = (e: MouseEvent<HTMLButtonElement>, decision: "approve" | "dismiss") => {
    e.stopPropagation();
    decideLocal.mutate({ leadId, decision, approvedSeq });
  };

  return (
    <>
      <span className="min-w-0 flex-1 truncate text-accent" title={label}>
        {t("Proposes:")} {label}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={decideLocal.isPending}
          onClick={(e) => decide(e, "approve")}
          aria-label={`${t("Approve:")} ${label}`}
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors",
            "bg-accent/10 text-accent hover:bg-accent/20",
            "disabled:opacity-50",
          )}
        >
          {t("Approve")}
        </button>
        <button
          type="button"
          disabled={decideLocal.isPending}
          onClick={(e) => decide(e, "dismiss")}
          aria-label={`${t("Ignore:")} ${label}`}
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
            "text-text-muted hover:bg-surface-elevated hover:text-text",
            "disabled:opacity-50",
          )}
        >
          {t("Ignore")}
        </button>
      </span>
    </>
  );
}
