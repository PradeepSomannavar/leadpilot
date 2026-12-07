"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/components/crm-b2b/BuscarEEscolher";
import { RelationshipFields, EMPTY_RELATIONSHIP, type Relationship } from "@/components/crm-b2b/CamposDoVinculo";
import { useT } from "@/hooks/i18n/useT";

export interface RelationshipBeingEdited {
  id: string;
  nome: string;
  job_title: string | null;
  is_decision_maker: boolean;
}

export function EditRelationship({
  vinculo: link,
  onFechar: onClose,
  onSalvo: onSaved,
}: {
  vinculo: RelationshipBeingEdited | null;
  onFechar: () => void;
  onSalvo: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState<Relationship>(() =>
    link
      ? { job_title: link.job_title ?? "", is_decision_maker: link.is_decision_maker }
      : EMPTY_RELATIONSHIP,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!link) return;
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/v1/company-people/${link.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        job_title: value.job_title.trim() || null,
        is_decision_maker: value.is_decision_maker,
      }),
    });
    const failure = await errorMessage(res, t("Couldn't save."));
    setSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    onSaved();
    onClose();
  }

  return (
    <Dialog open={Boolean(link)} onOpenChange={(a) => (a ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("Edit link")}
            {link ? `: ${link.nome}` : ""}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-1">
          <RelationshipFields valor={value} onChange={setValue} />
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? t("Saving…") : t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
