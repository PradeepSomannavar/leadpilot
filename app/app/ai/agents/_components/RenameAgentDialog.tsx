"use client";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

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
import { useT } from "@/hooks/i18n/useT";
import { renameAgentAction } from "../_actions";
import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  NOME_DE_AGENTE_EM_USO,
} from "@/lib/ai/agents/nome-repetido";
import type { AgentRow } from "@/hooks/ai/useAgent";
import { useRecarregarListaDeAgentes } from "@/hooks/ai/useAgents";

interface Props {
  agent: AgentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RenameAgentDialog({ agent, open, onOpenChange }: Props) {
  const t = useT();
  const reloadList = useRecarregarListaDeAgentes();
  const [name, setName] = useState(agent.name);
  const [isPending, startTransition] = useTransition();
// Name already used in the organization (#3952): the message stays in the field, and the dialog
// remains open with the entered name so the person can change it.
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(agent.name);
      setNameError(null);
    }
  }, [open, agent.name]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await renameAgentAction(agent.id, name);
      if (res.ok) {
        toast.success(t("Renamed."));
        onOpenChange(false);
        await reloadList();
      } else if (res.error === CODIGO_NOME_DE_AGENTE_EM_USO) {
        setNameError(t(NOME_DE_AGENTE_EM_USO));
      } else {
        toast.error(res.message ?? `${t("Error")}: ${res.error}`);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Rename agent")}</DialogTitle>
          <DialogDescription>
            {t("Only the internal name changes. Published versions and history are kept.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="agent-name">{t("Name")}</Label>
            <Input
              id="agent-name"
              value={name}
              onChange={(e) => {
                setNameError(null);
                setName(e.target.value);
              }}
              maxLength={120}
              required
              autoFocus
              aria-invalid={!!nameError}
              aria-describedby={nameError ? "erro-do-nome-renomear" : undefined}
            />
            {nameError ? (
              <p id="erro-do-nome-renomear" role="alert" className="text-xs text-destructive">
                {nameError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={isPending || name.trim().length === 0}>
              {t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
