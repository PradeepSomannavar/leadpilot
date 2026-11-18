"use client";

import { useEffect, useState } from "react";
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
import { apiClient } from "@/lib/api/client";
import { PencilSimple } from "@/lib/ui/icons";

export function RenomearConexao({
  channelId,
  currentName,
  onSaved,
}: {
  channelId: string;
  currentName: string | null;
  onSaved: () => void | Promise<unknown>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(currentName ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => setName(currentName ?? ""), [currentName]);

  // #2892: o `name` digitado sobrevivia ao Cancelar e reaparecia na
  // reabertura — o useEffect acima só repunha quando `currentName` MUDAVA.
  // Repor na abertura cobre as duas portas: o clique em Renomear e qualquer
  // `onOpenChange(true)`; o Cancelar (e o X, e o Escape) só fecham.
  function abrirDialogo() {
    setName(currentName ?? "");
    setOpen(true);
  }

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/channel-sessions/${channelId}/name`, {
        display_name: trimmed,
      });
      toast.success(t("Internal name updated."));
      setOpen(false);
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? t(error.message) : t("We couldn't save the name."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={abrirDialogo}>
        <PencilSimple size={14} aria-hidden />
        {t("Rename")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? abrirDialogo() : setOpen(false))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Internal connection name")}</DialogTitle>
            <DialogDescription>
              {t("Only your team sees this name. The public name at the provider doesn't change.")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`connection-name-${channelId}`}>{t("Internal name")}</Label>
            <Input
              id={`connection-name-${channelId}`}
              value={name}
              maxLength={80}
              autoFocus
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void save();
              }}
              placeholder={t("E.g.: WA | Landline 7906")}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button onClick={() => void save()} disabled={saving || !name.trim()}>
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
