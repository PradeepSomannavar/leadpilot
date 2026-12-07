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
import { useT } from "@/hooks/i18n/useT";

export interface ContactWithoutEmail {
  id: string;
  rotulo: string;
}

export function AddEmailToContact({
  email,
  candidatos: candidates,
  onFeito: onDone,
  onCriarContato: onCreateContact,
  onErro: onError,
}: {
  email: string;
  candidatos: ContactWithoutEmail[];
  onFeito: () => void;
  onCriarContato: () => void;
  onErro: (message: string | null) => void;
}) {
  const t = useT();
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);

  async function merge(contactId: string) {
    setSaving(true);
    onError(null);
    const res = await fetch(`/api/v1/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const failure = await errorMessage(res, t("Couldn't save."));
    setSaving(false);
    setChoosing(false);
    if (failure) {
      onError(failure);
      return;
    }
    onDone();
  }

  if (candidates.length === 0) {
    return (
      <Button size="sm" variant="ghost" onClick={onCreateContact}>
        {t("Create contact")}
      </Button>
    );
  }

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={saving}
        onClick={() =>
          candidates.length === 1 ? void merge(candidates[0]!.id) : setChoosing(true)
        }
      >
        {saving ? t("Saving…") : t("Merge into contact")}
      </Button>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Merge the email into which contact?")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{email}</p>
          <ul className="space-y-1">
            {candidates.map((c) => (
              <li key={c.id}>
                <Button
                  variant="outline"
                  className="w-full justify-start font-mono"
                  disabled={saving}
                  onClick={() => void merge(c.id)}
                >
                  {c.rotulo}
                </Button>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setChoosing(false)}>
              {t("Cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
