"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { useAdicionarTelefone } from "@/hooks/contacts/useAdicionarTelefone";
import { useEditarTelefone } from "@/hooks/contacts/useEditarTelefone";
import { useEditarTelefonePrincipal } from "@/hooks/contacts/useEditarTelefonePrincipal";
import { useRemoverTelefone } from "@/hooks/contacts/useRemoverTelefone";
import { useTornarTelefonePrincipal } from "@/hooks/contacts/useTornarTelefonePrincipal";
import { ApiError } from "@/lib/api/types";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import type {
  Contact,
  TelefoneExtra,
  TipoDeTelefone,
  WhatsappDoTelefone,
} from "@/lib/types/contacts";

export type TelefoneExtraDaFicha = TelefoneExtra & { id: string };

export function textoDoTipoDoTelefone(
  typeLocal: string | null | undefined,
  t: (text: string) => string,
): string | null {
  if (typeLocal === "fixo") return t("Flat");
  if (typeLocal === "celular") return t("Mobile");
  if (typeLocal === "outro") return t("Other");
  return null;
}

export function textoDoWhatsappDoTelefone(
  whatsapp: string | null | undefined,
  t: (textLocal: string) => string,
): string | null {
  if (whatsapp === "sim") return t("Has WhatsApp");
  if (whatsapp === "nao") return t("No WhatsApp");
  if (whatsapp === "nao_sei") return t("WhatsApp: unknown");
  return null;
}

export function mensagemDeErro(err: unknown, t: (textLocal2: string) => string): string {
  if (err instanceof ApiError) {
    const ofServer = err.message?.trim();
    if (ofServer && ofServer !== err.code) return ofServer;
    if (err.code === "phone_in_use") return t("This number is already on another record.");
    if (err.code === "primary_phone_has_extras")
      return t("Make another number primary before removing this one.");
    if (err.code === "invalid_phone")
      return t("Invalid number. Enter the phone in E.164 format, with the country code.");
    return t("Unexpected error. Please try again.");
  }
  return t("Unexpected error. Please try again.");
}

type Editing = { modo: "adicionar" } | { modo: "principal" } | { modo: "extra"; id: string };

interface Draft {
  numero: string;
  tipo: TipoDeTelefone;
  whatsapp: WhatsappDoTelefone;
  rotulo: string;
}

const DRAFT_EMPTY: Draft = { numero: "", tipo: "celular", whatsapp: "nao_sei", rotulo: "" };

function SelectorOfType({
  id,
  valor: valueLocal,
  onChange,
}: {
  id: string;
  valor: TipoDeTelefone;
  onChange: (v: TipoDeTelefone) => void;
}) {
  const t = useT();
  return (
    <Select value={valueLocal} onValueChange={(v) => onChange(v as TipoDeTelefone)}>
      <SelectTrigger id={id} aria-label={t("Type")} className="w-full sm:w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="celular">{t("Mobile")}</SelectItem>
        <SelectItem value="fixo">{t("Flat")}</SelectItem>
        <SelectItem value="outro">{t("Other")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function SelectorOfWhatsapp({
  id,
  valor: valueLocal2,
  onChange,
}: {
  id: string;
  valor: WhatsappDoTelefone;
  onChange: (v: WhatsappDoTelefone) => void;
}) {
  const t = useT();
  return (
    <Select value={valueLocal2} onValueChange={(v) => onChange(v as WhatsappDoTelefone)}>
      <SelectTrigger id={id} aria-label={t("WhatsApp")} className="w-full sm:w-52">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="sim">{t("Has WhatsApp")}</SelectItem>
        <SelectItem value="nao">{t("No WhatsApp")}</SelectItem>
        <SelectItem value="nao_sei">{t("WhatsApp: unknown")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

export function TelefonesDaFicha({
  contato: contact,
  podeEditar: canEdit,
}: {
  contato: Contact;
  podeEditar: boolean;
}) {
  const t = useT();
  const contactId = contact.id;
  const extras = (contact.additional_phones ?? []) as TelefoneExtraDaFicha[];
  const hasExtra = extras.length > 0;

  const add = useAdicionarTelefone(contactId);
  const editExtra = useEditarTelefone(contactId);
  const editPrimary = useEditarTelefonePrincipal(contactId);
  const removeExtra = useRemoverTelefone(contactId);
  const makePrimary = useTornarTelefonePrincipal(contactId);

  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState<Draft>(DRAFT_EMPTY);
  const [error, setError] = useState<string | null>(null);

  const busy =
    add.isPending ||
    editExtra.isPending ||
    editPrimary.isPending ||
    removeExtra.isPending ||
    makePrimary.isPending;

  function closeEditing() {
    setEditing(null);
    setDraft(DRAFT_EMPTY);
    setError(null);
  }

  function openAdd() {
    setError(null);
    setDraft(DRAFT_EMPTY);
    setEditing({ modo: "adicionar" });
  }

  function openEditingOfPrimary() {
    setError(null);
    setDraft({
      numero: "",
      tipo: (contact.phone_type ?? "celular") as TipoDeTelefone,
      whatsapp: (contact.phone_whatsapp ?? "nao_sei") as WhatsappDoTelefone,
      rotulo: "",
    });
    setEditing({ modo: "principal" });
  }

  function openEditingOfExtra(extra: TelefoneExtraDaFicha) {
    setError(null);
    setDraft({
      numero: "",
      tipo: extra.type,
      whatsapp: extra.whatsapp,
      rotulo: extra.label ?? "",
    });
    setEditing({ modo: "extra", id: extra.id });
  }

  async function save() {
    if (!editing) return;
    setError(null);
    try {
      if (editing.modo === "adicionar") {
        if (!draft.numero.trim()) {
          setError(t("Enter the phone number."));
          return;
        }
        await add.mutateAsync({
          phone_number: draft.numero.trim(),
          type: draft.tipo,
          whatsapp: draft.whatsapp,
          label: draft.rotulo.trim() || undefined,
        });
      } else if (editing.modo === "extra") {
        await editExtra.mutateAsync({
          phoneId: editing.id,
          type: draft.tipo,
          whatsapp: draft.whatsapp,
          label: draft.rotulo.trim() || null,
        });
      } else {
        await editPrimary.mutateAsync({
          phone_type: draft.tipo,
          phone_whatsapp: draft.whatsapp,
        });
      }
      closeEditing();
    } catch (err) {
      setError(mensagemDeErro(err, t));
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await removeExtra.mutateAsync(id);
    } catch (err) {
      setError(mensagemDeErro(err, t));
    }
  }

  async function makePrimaryOfExtra(id: string) {
    setError(null);
    try {
      await makePrimary.mutateAsync(id);
    } catch (err) {
      setError(mensagemDeErro(err, t));
    }
  }

  function form(mode: Editing["modo"]) {
    const withLabel = mode !== "principal";
    return (
      <div className="mt-2 flex w-full flex-col gap-3 rounded-md border border-border p-3">
        {mode === "adicionar" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="telefone-novo-numero">{t("Number")}</Label>
            <Input
              id="telefone-novo-numero"
              type="tel"
              autoComplete="tel"
              value={draft.numero}
              onChange={(e) => setDraft({ ...draft, numero: e.target.value })}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="telefone-tipo">{t("Type")}</Label>
            <SelectorOfType
              id="telefone-tipo"
              valor={draft.tipo}
              onChange={(typeLocal2) => setDraft({ ...draft, tipo: typeLocal2 })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="telefone-whatsapp">{t("WhatsApp")}</Label>
            <SelectorOfWhatsapp
              id="telefone-whatsapp"
              valor={draft.whatsapp}
              onChange={(whatsapp) => setDraft({ ...draft, whatsapp })}
            />
          </div>
        </div>
        {withLabel && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="telefone-rotulo">{t("Label (optional)")}</Label>
            <Input
              id="telefone-rotulo"
              maxLength={60}
              value={draft.rotulo}
              onChange={(e) => setDraft({ ...draft, rotulo: e.target.value })}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={save} disabled={busy}>
            {t("Save")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={closeEditing} disabled={busy}>
            {t("Cancel")}
          </Button>
        </div>
      </div>
    );
  }

  const titleOfBlock = hasExtra ? t("Phone numbers") : t("Phone");

  return (
    <div className="md:col-span-2">
      <dt className="text-xs uppercase text-muted-foreground">{titleOfBlock}</dt>
      <dd className="mt-1">
        <ul className="flex flex-col gap-2">
          {contact.phone_number && (
            <li className="flex flex-wrap items-center gap-2">
              <span>{phoneForDisplay(contact.phone_number)}</span>
              {hasExtra && <Badge variant="secondary">{t("Primary")}</Badge>}
              {textoDoTipoDoTelefone(contact.phone_type, t) && (
                <span className="text-xs text-muted-foreground">
                  {textoDoTipoDoTelefone(contact.phone_type, t)}
                </span>
              )}
              {textoDoWhatsappDoTelefone(contact.phone_whatsapp, t) && (
                <span className="text-xs text-muted-foreground">
                  {textoDoWhatsappDoTelefone(contact.phone_whatsapp, t)}
                </span>
              )}
              {contact.phone_label && (
                <span className="text-xs text-muted-foreground">{contact.phone_label}</span>
              )}
              {canEdit && editing?.modo !== "principal" && (
                <Button type="button" size="sm" variant="ghost" onClick={openEditingOfPrimary} disabled={busy}>
                  {t("Edit")}
                </Button>
              )}
              {canEdit && hasExtra && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled
                    title={t("Make another number primary before removing this one.")}
                  >
                    {t("Remove")}
                  </Button>
                  <p className="w-full text-xs text-muted-foreground">
                    {t("Make another number primary before removing this one.")}
                  </p>
                </>
              )}
              {editing?.modo === "principal" && form("principal")}
            </li>
          )}
          {extras.map((extra) => (
            <li key={extra.id} className="flex flex-wrap items-center gap-2">
              <span>{phoneForDisplay(extra.phone_number)}</span>
              {textoDoTipoDoTelefone(extra.type, t) && (
                <span className="text-xs text-muted-foreground">
                  {textoDoTipoDoTelefone(extra.type, t)}
                </span>
              )}
              {textoDoWhatsappDoTelefone(extra.whatsapp, t) && (
                <span className="text-xs text-muted-foreground">
                  {textoDoWhatsappDoTelefone(extra.whatsapp, t)}
                </span>
              )}
              {extra.label && <span className="text-xs text-muted-foreground">{extra.label}</span>}
              {extra.origin === "fusao" && (
                <span className="text-xs text-muted-foreground">{t("Came from merging records")}</span>
              )}
              {canEdit && editing?.modo !== "extra" && (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={() => openEditingOfExtra(extra)} disabled={busy}>
                    {t("Edit")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => makePrimaryOfExtra(extra.id)} disabled={busy}>
                    {t("Make primary")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => remove(extra.id)} disabled={busy}>
                    {t("Remove")}
                  </Button>
                </>
              )}
              {editing?.modo === "extra" && editing.id === extra.id && form("extra")}
            </li>
          ))}
        </ul>
        {!contact.phone_number && !hasExtra && <span>—</span>}

        {canEdit && editing?.modo !== "adicionar" && (
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={openAdd} disabled={busy}>
            {t("Add phone")}
          </Button>
        )}
        {editing?.modo === "adicionar" && form("adicionar")}

        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </dd>
    </div>
  );
}
