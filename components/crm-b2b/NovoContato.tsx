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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { mensagemDeErro } from "@/components/crm-b2b/BuscarEEscolher";
import { telefoneOuEmail } from "@/components/crm-b2b/telefone-ou-email";
import { useT } from "@/hooks/i18n/useT";

export interface ContatoInicial {
  telefone: string;
  email: string;
}

export function NovoContato({
  inicial: initial,
  personId,
  nome: nameLocal,
  onFechar: onClose,
  onCriado: onCreated,
}: {
  inicial: ContatoInicial | null;
  personId: string;
  nome: string;
  onFechar: () => void;
  onCriado: () => void;
}) {
  const t = useT();
  const [phone, setPhone] = useState(initial?.telefone ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    const phoneLocal = phone.trim() ? telefoneOuEmail(phone) : null;
    const mail = email.trim() ? telefoneOuEmail(email) : null;
    if (phone.trim() && !(phoneLocal && "phone_number" in phoneLocal)) {
      setError(t("Invalid phone: use area code and number."));
      return;
    }
    if (email.trim() && !(mail && "email" in mail)) {
      setError(t("Invalid email."));
      return;
    }
    if (!phoneLocal && !mail) {
      setError(t("Enter a phone with area code or an email."));
      return;
    }

    setSaving(true);
    setError(null);
    const res = await fetch("/api/v1/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nameLocal, ...phoneLocal, ...mail, source: "manual" }),
    });
    let failure = await mensagemDeErro(res, t("Couldn't save."));
    if (!failure) {
      const json = await res.json().catch(() => null);
      const newId = json?.data?.contact?.id as string | undefined;
      if (!newId) {
        failure = t("Couldn't save.");
      } else {
        const enables = await fetch(`/api/v1/contacts/${newId}/person`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ person_id: personId }),
        });
        failure = await mensagemDeErro(enables, t("Couldn't save."));
        onCreated();
      }
    }
    setSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    onClose();
  }

  return (
    <Dialog open={Boolean(initial)} onOpenChange={(a) => (a ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("New contact")}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-1">
          <div className="grid gap-1.5">
            <Label htmlFor="novo-contato-telefone">{t("Phone")}</Label>
            <Input
              id="novo-contato-telefone"
              value={phone}
              inputMode="tel"
              placeholder="(16) 99999-0001"
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="novo-contato-email">{t("Email")}</Label>
            <Input
              id="novo-contato-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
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
          <Button disabled={saving} onClick={() => void create()}>
            {saving ? t("Saving…") : t("Create contact")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
