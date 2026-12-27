"use client";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRenameFollowupFlow } from "@/hooks/followup/useFollowupFlow";

interface Props {
  flowId: string;
  flowName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function RenameForm({
  flowId,
  flowName,
  onClose,
}: {
  flowId: string;
  flowName: string;
  onClose: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(flowName);
  const [error, setError] = useState<string | null>(null);
  const rename = useRenameFollowupFlow();

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    rename.mutate(
      { id: flowId, name: name.trim() },
      {
        onSuccess: () => {
          setError(null);
          onClose();
        },
        onError: (err: unknown) => {
          setError(
            err instanceof Error && err.message
              ? t(err.message)
              : t("Couldn't rename the flow. Try again."),
          );
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="rename-flow-name">{t("Name")}</Label>
        <Input
          id="rename-flow-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
          autoFocus
        />
      </div>
      {error && (
        <p role="alert" data-testid="rename-flow-error" className="text-sm text-error-fg">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={rename.isPending}>
          {t("Cancel")}
        </Button>
        <Button
          type="submit"
          disabled={rename.isPending || name.trim().length === 0 || name.trim() === flowName}
        >
          {rename.isPending ? t("Saving…") : t("Save")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameFollowupFlowDialog({ flowId, flowName, open, onOpenChange }: Props) {
  const t = useT();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{t("Rename flow")}</DialogTitle>
          <DialogDescription>
            {t("Only the internal name changes. Enrollments and the published version stay the same.")}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <RenameForm flowId={flowId} flowName={flowName} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
