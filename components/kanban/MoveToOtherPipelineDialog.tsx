"use client";
import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useMoveLeadToPipeline } from "@/hooks/kanban/useUpdateLead";
import {
  openDestinationStages,
  usePipelineDestinations,
} from "@/hooks/kanban/usePipelineDestinations";

interface MoveToOtherPipelineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  pipelineId: string;
}

export function MoveToOtherPipelineDialog({
  open,
  onOpenChange,
  leadId,
  pipelineId,
}: MoveToOtherPipelineDialogProps) {
  const t = useT();
  const [targetPipelineId, setTargetPipelineId] = useState("");
  const [targetStageId, setTargetStageId] = useState("");
  const mutation = useMoveLeadToPipeline(pipelineId);
  const destinations = usePipelineDestinations(leadId, open);

  const destination = (destinations.data ?? []).find((p) => p.id === targetPipelineId);
  const stages = openDestinationStages(destination);
  const pipelineWithoutStageOpen = !!destination && stages.length === 0;

  const disabled = !targetPipelineId || pipelineWithoutStageOpen || mutation.isPending;

  const handleSubmit = async () => {
    if (disabled) return;
    try {
      await mutation.mutateAsync({
        leadId,
        targetPipelineId,
        targetStageId: targetStageId || null,
      });
      setTargetPipelineId("");
      setTargetStageId("");
      onOpenChange(false);
    } catch {
      // error already toasted
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setTargetPipelineId("");
          setTargetStageId("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Move to another pipeline")}</DialogTitle>
          <DialogDescription>
            {t(
              'The deal is recreated in the chosen pipeline and this one closes as lost, with the reason "Moved to another pipeline" — the history on both sides is recorded in the timeline.',
            )}
          </DialogDescription>
        </DialogHeader>

        {destinations.data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("This is the only pipeline. Create another pipeline to be able to move the deal to it.")}
          </p>
        ) : (
          <Select
            value={targetPipelineId}
            onValueChange={(next) => {
              setTargetPipelineId(next);
              setTargetStageId("");
            }}
          >
            <SelectTrigger aria-label={t("Destination pipeline")}>
              <SelectValue placeholder={t("Choose the destination pipeline")} />
            </SelectTrigger>
            <SelectContent>
              {(destinations.data ?? []).map((pipeline) => (
                <SelectItem key={pipeline.id} value={pipeline.id}>
                  {pipeline.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {pipelineWithoutStageOpen ? (
          <p className="text-sm text-destructive" role="alert">
            {t(
              "This pipeline has no open stage to receive the deal. Choose another pipeline.",
            )}
          </p>
        ) : destination ? (
          <div className="space-y-1">
            <Select value={targetStageId} onValueChange={setTargetStageId}>
              <SelectTrigger aria-label={t("Entry stage")}>
                <SelectValue placeholder={t("First open stage (default)")} />
              </SelectTrigger>
              <SelectContent>
                {stages.map((stage) => (
                  <SelectItem key={stage.id} value={stage.id}>
                    {stage.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t("With no choice, the deal enters the pipeline's first open stage.")}
            </p>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            {t("Cancel")}
          </Button>
          <Button onClick={handleSubmit} disabled={disabled}>
            {mutation.isPending ? t("Saving...") : t("Confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
