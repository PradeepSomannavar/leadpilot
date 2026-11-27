"use client";

import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { DownloadSimple } from "@/lib/ui/icons";
import { useExportFollowupFlow } from "@/hooks/followup/useFollowupFlows";

type Props = {
  flowId: string;
  variant?: "outline" | "ghost";
  size?: "sm" | "default";
};

/** Download the flow as `.fluxo.json` — the file accepted by "Import flow" in this or another account. */
export function ExportFollowupFlowButton({ flowId, variant = "outline", size = "sm" }: Props) {
  const t = useT();
  const exportFlow = useExportFollowupFlow();

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={exportFlow.isPending}
      data-testid="export-followup-flow"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        exportFlow.mutate(flowId);
      }}
    >
      <DownloadSimple size={14} aria-hidden className="mr-1" />
      {exportFlow.isPending ? t("Exporting…") : t("Export")}
    </Button>
  );
}
