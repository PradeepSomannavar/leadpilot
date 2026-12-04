"use client";
import { useMemo, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useLoseLead } from "@/hooks/kanban/useUpdateLead";
import { useMotivosDePerdaDoFunil } from "@/hooks/kanban/useMotivosDePerdaDoFunil";
import { rotuloDoMotivoDePerda } from "@/lib/schemas/leads";
import {
  OUTRO,
  motivoDePerdaAceito,
  opcoesDeMotivoDePerda,
} from "@/lib/leads/motivos-de-perda-do-funil";

interface LoseLeadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  leadId?: string;
  onConfirm?: (lostReason: string) => void | Promise<void>;
  submitting?: boolean;
  onPerdido?: () => void;
  motivos?: string[];
  leadLabel?: string;
}

const MAX_LEN = 500;

export function LoseLeadDialog({
  open,
  onOpenChange,
  leadId,
  pipelineId,
  onConfirm,
  submitting = false,
  onPerdido: onLost,
  motivos: reasons,
  leadLabel,
}: LoseLeadDialogProps) {
  const t = useT();
  const [reasonCode, setReasonCode] = useState<string>("");
  const [otherText, setOtherText] = useState("");
  const mutation = useLoseLead(pipelineId);
  const inFlight = mutation.isPending || submitting;

  const ofBoard = useMotivosDePerdaDoFunil(pipelineId);
  const registered = reasons ?? ofBoard;
  const options = useMemo(() => opcoesDeMotivoDePerda(registered), [registered]);
  const pipelineConfigured = registered.length > 0;

  const textOther = otherText.trim();
  const otherRejected =
    reasonCode === OUTRO && textOther.length > 0 && !motivoDePerdaAceito(textOther, registered);

  const finalReason = reasonCode === OUTRO ? textOther || OUTRO : reasonCode;
  const disabled =
    !reasonCode ||
    finalReason.length === 0 ||
    finalReason.length > MAX_LEN ||
    otherRejected ||
    inFlight;

  const handleSubmit = async () => {
    if (disabled) return;
    try {
      if (onConfirm) {
        await onConfirm(finalReason);
      } else if (leadId) {
        await mutation.mutateAsync({ leadId, lostReason: finalReason });
      } else {
        return;
      }
      setReasonCode("");
      setOtherText("");
      onOpenChange(false);
      onLost?.();
    } catch {
      // error already toasted
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Mark as lost")}</DialogTitle>
          <DialogDescription>
            {leadLabel && <span className="mb-1 block font-medium">{leadLabel}</span>}
            {t("Enter the reason. This information helps improve the pipeline.")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <Label>{t("Reason")}</Label>
          <div className="grid grid-cols-1 gap-1.5">
            {options.map((option) => (
              <label
                key={option.valor}
                className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent"
              >
                <input
                  type="radio"
                  name="lost-reason"
                  value={option.valor}
                  checked={reasonCode === option.valor}
                  onChange={(e) => setReasonCode(e.target.value)}
                />
                <span>{option.doFunil ? option.valor : t(rotuloDoMotivoDePerda(option.valor))}</span>
              </label>
            ))}
          </div>
          {reasonCode === OUTRO && (
            <div className="grid gap-1.5">
              <Label htmlFor="lost-reason-other">{t("Detail (optional)")}</Label>
              <Textarea
                id="lost-reason-other"
                value={otherText}
                onChange={(e) => setOtherText(e.target.value)}
                placeholder={t("E.g.: Client backed out due to X reason")}
                maxLength={MAX_LEN}
                rows={3}
              />
              <div className="text-right text-[11px] text-muted-foreground tabular-nums">
                {otherText.length}/{MAX_LEN}
              </div>
              {otherRejected && (
                <p role="alert" className="text-xs text-destructive">
                  {t(
                    "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
                  )}
                </p>
              )}
              {(pipelineConfigured || otherRejected) && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "To use a reason that isn't here, add it in CRM › See all in CRM › Pipeline stages.",
                  )}
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={inFlight}>
            {t("Cancel")}
          </Button>
          <Button onClick={handleSubmit} disabled={disabled}>
            {inFlight ? t("Saving...") : t("Confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
