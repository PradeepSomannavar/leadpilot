"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { CheckCircle } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useApproveLgpdRequest } from "@/hooks/useApproveLgpdRequest";
import type { LgpdRequestType } from "@/hooks/useLgpdRequests";

interface ApproveButtonProps {
  requestId: string;
  requestType: LgpdRequestType;
  status: string;
  /** Nome e destino do envio: quem aprova confere a pessoa ANTES de o dado sair (doc 134). */
  titular?: { nome: string | null; email_destino: string | null };
}

const VARIANT_LABELS: Record<LgpdRequestType, { button: string; title: string; description: string }> = {
  data_request: {
    button: "Approve export",
    title: "Approve data export",
    description:
      "Once confirmed, the data subject's data is exported and sent to the email below. Check it is the right person: the delivery cannot be undone.",
  },
  redact: {
    button: "Approve anonymization",
    title: "Approve contact anonymization",
    description:
      "Once confirmed, all of the data subject's personal data will be anonymized (irreversible). The timestamp history is preserved.",
  },
  store_redact: {
    button: "Approve anonymization (tenant)",
    title: "Approve tenant anonymization",
    description:
      "Once confirmed, all of the tenant's personal data will be anonymized (irreversible). This action affects all of the tenant's contacts.",
  },
};

export function ApproveButton({ requestId, requestType, status, titular }: ApproveButtonProps) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const { mutate, isPending } = useApproveLgpdRequest();

  // Only show if status is 'received'
  if (status !== "received") return null;

  const labels = VARIANT_LABELS[requestType];
  const isValid = reason.trim().length >= 10;

  function handleConfirm() {
    if (!isValid) return;
    mutate(
      { id: requestId, approved_reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t("Approval recorded — request moved to processing"));
          setOpen(false);
          setReason("");
        },
        onError: () => {
          toast.error(t("Failed to approve the request. Try again."));
        },
      },
    );
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button size="sm" className="gap-2">
          <CheckCircle size={16} aria-hidden />
          {t(labels.button)}
        </Button>
      </AlertDialogTrigger>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(labels.title)}</AlertDialogTitle>
          <AlertDialogDescription>{t(labels.description)}</AlertDialogDescription>
        </AlertDialogHeader>

        {requestType === "data_request" && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
            <dt className="text-muted-foreground">{t("Data subject")}</dt>
            <dd className="font-medium break-words">
              {titular?.nome ?? t("No name on record")}
            </dd>
            <dt className="text-muted-foreground">{t("Send to")}</dt>
            <dd className="font-medium break-all">
              {titular?.email_destino ?? t("No email: the file is kept for manual delivery")}
            </dd>
          </dl>
        )}

        <div className="space-y-2 py-2">
          <Label htmlFor="approved_reason">
            {t("Justification")}{" "}
            <span className="text-muted-foreground text-xs">({t("minimum 10 characters")})</span>
          </Label>
          <Textarea
            id="approved_reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("Describe the reason for manually approving this request…")}
            rows={3}
            maxLength={500}
            className="resize-none"
            aria-describedby="approved_reason_hint"
          />
          <p id="approved_reason_hint" className="text-xs text-muted-foreground">
            {reason.trim().length}/500 {t("characters")}
          </p>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              handleConfirm();
            }}
            disabled={!isValid || isPending}
          >
            {isPending ? t("Approving…") : t("Confirm approval")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
