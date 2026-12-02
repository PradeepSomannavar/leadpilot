"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useT } from "@/hooks/i18n/useT";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";

interface ResumeAsNewDealDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  stageId: string;
  pipelineId: string;
}

export function RetomarComoNovoNegocioDialog({
  open,
  onOpenChange,
  leadId,
  stageId,
  pipelineId,
}: ResumeAsNewDealDialogProps) {
  const t = useT();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);

  const handleSubmit = async () => {
    if (creating) return;
    setCreating(true);
    try {
      await apiClient.post(`/api/v1/leads/${leadId}/retomar`, { stage_id: stageId });
      await qc.invalidateQueries({ queryKey: ["board", pipelineId] });
      onOpenChange(false);
    } catch (error) {
      if (error instanceof ApiError) showApiError(error);
      else throw error;
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Resume as a new deal")}</DialogTitle>
          <DialogDescription>
            {t(
              "This pipeline doesn't reopen closed deals. Resuming creates a new deal with the same contact, copying fields and tags, and keeps a link to this one — the original deal stays intact, with its reason.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={creating}>
            {creating ? t("Resuming…") : t("Resume")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
