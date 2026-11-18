"use client";
import { useState } from "react";
import { z } from "zod";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useReactivateTenant } from "@/hooks/useReactivateTenant";
import { useT } from "@/hooks/i18n/useT";

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const reasonSchema = z.string().min(10, "Minimum 10 characters").max(500, "Maximum 500 characters");

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ReactivateDialogProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  /**
   * O nome do tenant, para o diálogo dizer QUEM volta a ter acesso. Mesmo
   * motivo do SuspenderDialog (#2778): a reativação sai da listagem, em um
   * clique, e o alvo tem de estar escrito. Opcional pela mesma razão.
   */
  displayName?: string;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ReactivateDialog({
  open,
  onClose,
  organizationId,
  displayName,
}: ReactivateDialogProps) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const reactivate = useReactivateTenant();
  const validation = reasonSchema.safeParse(reason);
  const isValid = validation.success;

  function handleConfirm() {
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      setError(t(parsed.error.issues[0]?.message ?? "Invalid reason"));
      return;
    }
    reactivate.mutate(
      { id: organizationId, reason: parsed.data },
      {
        onSuccess: () => {
          setReason("");
          setError(null);
          onClose();
        },
      },
    );
  }

  function handleClose() {
    setReason("");
    setError(null);
    onClose();
  }

  return (
    <AlertDialog open={open} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Reactivate tenant")}
            {/* O alvo da reativação, escrito na linha de cima (#2778). */}
            {displayName ? <span className="font-normal"> {displayName}</span> : null}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "Reactivation restores this tenant’s users’ access to the platform. Provide the reason for the reactivation for the audit log.",
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-2 py-2">
          <Label htmlFor="reactivate-reason">
            {t("Reason for reactivation")}{" "}
            <span className="text-muted-foreground text-xs font-normal">
              ({reason.length}/500)
            </span>
          </Label>
          <Textarea
            id="reactivate-reason"
            placeholder={t("Describe the reason for the reactivation (minimum 10 characters)...")}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
            rows={4}
            maxLength={500}
            aria-describedby={error ? "reactivate-reason-error" : undefined}
          />
          {error && (
            <p id="reactivate-reason-error" className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={handleClose}>{t("Cancel")}</AlertDialogCancel>
          <Button
            variant="default"
            onClick={handleConfirm}
            disabled={!isValid || reactivate.isPending}
          >
            {reactivate.isPending ? t("Reactivating...") : t("Confirm reactivation")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
