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
import { useCreateFollowupFlow } from "@/hooks/followup/useFollowupFlows";
import type { FollowupFlowSurface } from "@/lib/followup/api-schemas";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
/** Surface of the created flow. Omitted = 'followup' (database default). */
  surface?: FollowupFlowSurface;
}

export function NewFlowDialog({ open, onOpenChange, surface }: Props) {
  const t = useT();
  const [name, setName] = useState("");
  const create = useCreateFollowupFlow();
  const fromServiceFlow = surface === "atendimento";

  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate(
      { name: name.trim(), ...(surface ? { surface } : {}) },
      {
      onSuccess: () => {
        setName("");
        setError(null);
        onOpenChange(false);
      },
// Without this, a failed POST left the dialog open without any message:
// the user could click "Create flow" again, thinking the first click did not work.
      onError: (err: unknown) => {
        setError(
          err instanceof Error && err.message
            ? t(err.message)
            : t("Couldn't create the flow. Try again."),
        );
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setName("");
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {fromServiceFlow ? t("New support flow") : t("New follow-up flow")}
          </DialogTitle>
          <DialogDescription>
            {fromServiceFlow
              ? t("Starts as a draft. You add the questions and the closing step in the editor next.")
              : t("It starts as a draft. You'll build the stages in the visual editor next.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="flow-name">{t("Name")}</Label>
            <Input
              id="flow-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("E.g.: Abandoned cart recovery")}
              maxLength={80}
              required
              autoFocus
            />
          </div>
          {error && (
            <p role="alert" data-testid="new-flow-error" className="text-sm text-error-fg">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={create.isPending}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending || name.trim().length === 0}>
              {create.isPending ? t("Creating…") : t("Create flow")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
