"use client";

import { useState, type FormEvent } from "react";

import { RelationshipFields, EMPTY_RELATIONSHIP, type Relationship } from "@/components/crm-b2b/CamposDoVinculo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { countryProfile } from "@/lib/legal/perfil-do-pais";

interface Props {
  empresaId: string;
  onSalvo: () => void;
  rotuloSecundario: string;
  onSecundario: () => void;
  onSalvandoChange?: (saving: boolean) => void;
}

export function PersonWithContactForm({
  empresaId: companyId,
  onSalvo: onSaved,
  rotuloSecundario: labelSecondary,
  onSecundario: onSecondary,
  onSalvandoChange: onSavingChange,
}: Props) {
  const t = useT();
  const profile = countryProfile(useActiveOrg()?.country);
  const [name, setName] = useState("");
  const [link, setLink] = useState<Relationship>(EMPTY_RELATIONSHIP);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [savingLocal, setSaving] = useState(false);
  const [errorLocal, setError] = useState<string | null>(null);

  function changesSaving(v: boolean) {
    setSaving(v);
    onSavingChange?.(v);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (savingLocal || !name.trim()) return;
    changesSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/companies/${companyId}/contatos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: name.trim(),
          job_title: link.job_title.trim() || null,
          is_decision_maker: link.is_decision_maker,
          phone_number: phone.trim() || undefined,
          email: email.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        const field = json?.error?.details?.issues?.[0]?.message as string | undefined;
        const ofServer = field || json?.error?.message;
        const translated: Record<string, string> = {
          "E-mail inválido.": t("Invalid email."),
          "Já existe um contato com este telefone.": t("A contact with this phone number already exists."),
        };
        setError(ofServer ? (translated[ofServer] ?? ofServer) : t("Couldn't save."));
        return;
      }
      onSaved();
    } finally {
      changesSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="pc-nome">{t("Name")}</Label>
        <Input
          id="pc-nome"
          autoFocus
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <RelationshipFields valor={link} onChange={setLink} />
      <div className="grid gap-1.5">
        <Label htmlFor="pc-telefone">{t("Phone / WhatsApp")}</Label>
        <Input
          id="pc-telefone"
          inputMode="tel"
          placeholder={profile.telefoneExemplo}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="pc-email">{t("Email")}</Label>
        <Input
          id="pc-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Without a phone or email, only the person is registered, linked to the company.")}
      </p>
      {errorLocal ? (
        <p className="text-sm text-destructive" role="alert">
          {errorLocal}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onSecondary} disabled={savingLocal}>
          {labelSecondary}
        </Button>
        <Button type="submit" disabled={savingLocal || !name.trim()}>
          {savingLocal ? t("Saving…") : t("Save")}
        </Button>
      </div>
    </form>
  );
}
