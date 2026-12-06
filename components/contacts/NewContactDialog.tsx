"use client";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { roleAtLeast } from "@/lib/auth/types";
import { DEFAULT_COUNTRY, countryProfile } from "@/lib/legal/perfil-do-pais";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeTags } from "@/lib/contacts/tag-normalizada";
import { contactCreateSchemaForCountry, type ContactCreate } from "@/lib/schemas/contacts";
import type { Contact } from "@/lib/types/contacts";
import { useCreateContact } from "@/hooks/contacts/useCreateContact";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useDefinirCorDaEtiqueta } from "@/hooks/tags/useDefinirCorDaEtiqueta";
import { AbrirConversaAposSalvar } from "@/components/channels/AbrirConversaAposSalvar";
import type { AlvoDeConversa } from "@/components/channels/SeletorDeCanalParaConversa";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import { pipelineFields, fieldsByScope } from "@/lib/leads/campos-do-funil";
import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";
import { EtiquetasDoContato } from "@/components/contacts/EtiquetasDoContato";
import { CamposDeEndereco } from "@/components/contacts/CamposDeEndereco";
import {
  ADDRESS_FIELDS,
  EMPTY_ADDRESS,
  type ContactAddress,
} from "@/lib/contacts/endereco-por-cep";


interface FormShape {
  custom_fields?: Record<string, unknown>;
  name?: string;
  email?: string;
  phone_number?: string;
  cpf?: string;
  tags?: string[];
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  nomeInicial?: string;
  dadosIniciais?: { email?: string; phone_number?: string; tags?: string[] };
  leadId?: string;
  referenciaDoCard?: string | null;
  onCriado?: (contactLocal: Contact) => void;
  permitirIniciarConversa?: boolean;
}

export function NewContactDialog({
  open,
  onOpenChange,
  nomeInicial: nameInitial,
  dadosIniciais: dataInitials,
  leadId,
  referenciaDoCard: referenceOfCard,
  onCriado: onCreated,
  permitirIniciarConversa: allowStartConversation = true,
}: Props) {
  const t = useT();
  const org = useActiveOrg();
  const profile = countryProfile(org?.country);
  const create = useCreateContact(leadId);
  const pipeline = useDefaultPipeline(open && Boolean(org));
  const fieldsLocal = fieldsByScope(pipelineFields(pipeline.data?.pipeline?.settings), "contato");
  const [conversationOnSave, setConversationOnSave] = useState<AlvoDeConversa | null>(null);
  const vocabulary = useContactTagVocabulary(org?.orgId ?? null);
  const [searchOfTag, setSearchOfTag] = useState("");
  const searchInVocabulary = useContactTagVocabulary(org?.orgId ?? null, searchOfTag.trim());
  const { definirCor: setColor } = useDefinirCorDaEtiqueta();
  const canSetColor = roleAtLeast(org?.role, "manager");
  const [serverError, setServerError] = useState<string | null>(null);
  const [tagPending, setTagPending] = useState<string | null>(null);
  const [address, setAddress] = useState<ContactAddress>(EMPTY_ADDRESS);

  const [openBefore, setOpenBefore] = useState(open);
  if (open !== openBefore) {
    setOpenBefore(open);
    if (!open) {
      setTagPending(null);
      setAddress(EMPTY_ADDRESS);
    }
  }

  const form = useForm<FormShape>({
    mode: "onTouched",
    defaultValues: {
      name: nameInitial ?? "",
      email: dataInitials?.email ?? "",
      phone_number: dataInitials?.phone_number ?? "",
      cpf: "",
      tags: dataInitials?.tags ?? [],
      custom_fields: {},
    },
  });

  const customFields = useWatch({ control: form.control, name: "custom_fields" }) ?? {};
  const cpfError = form.formState.errors.cpf;
  const documentInvalid = Boolean(cpfError);
  const tags = useWatch({ control: form.control, name: "tags" }) ?? [];

  async function onSubmit(values: FormShape) {
    await save(values, false);
  }

  async function save(values: FormShape, openLocal: boolean) {
    setServerError(null);
    const tags = normalizeTags([
      ...(values.tags ?? []),
      ...(tagPending ? [tagPending] : []),
    ]);

    const payload: Record<string, unknown> = { source: "manual" };
    if (values.name?.trim()) payload.name = values.name.trim();
    if (values.email?.trim()) payload.email = values.email.trim();
    if (values.phone_number?.trim()) payload.phone_number = values.phone_number.trim();
    if (values.cpf?.trim()) payload.cpf = values.cpf.trim();
    if (tags.length) payload.tags = tags;
    if (Object.keys(values.custom_fields ?? {}).length) payload.custom_fields = values.custom_fields;
    for (const field of ADDRESS_FIELDS) {
      const valueLocal = address[field]?.trim();
      if (valueLocal) payload[field] = valueLocal;
    }

    const parsed = contactCreateSchemaForCountry(profile).safeParse(payload);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      setServerError(first?.message ?? t("Invalid data"));
      return;
    }

    let contactLocal2: Contact | undefined;
    try {
      const response = await create.mutateAsync(parsed.data as ContactCreate);
      contactLocal2 = response?.data?.contact;
    } catch {
      return;
    }

    toast.success(t("Contact created"));
    form.reset();
    setTagPending(null);
    setAddress(EMPTY_ADDRESS);
    onOpenChange(false);
    if (!contactLocal2) return;
    onCreated?.(contactLocal2);
    if (!openLocal || !allowStartConversation) return;
    if (!contactLocal2.phone_number) {
      toast.info(t("Contact saved. Add a phone to open the conversation."));
      return;
    }
    setConversationOnSave({ contact_id: contactLocal2.id, phone_number: contactLocal2.phone_number });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("New contact")}</DialogTitle>
          <DialogDescription>
            {t("Fill in at least one identifier (email or phone).")}
          </DialogDescription>
        </DialogHeader>
        {referenceOfCard && (
          <details className="text-xs text-text-muted">
            <summary>{t("Deal details for review")}</summary>
            <p className="max-h-36 overflow-auto whitespace-pre-wrap">{referenceOfCard}</p>
          </details>
        )}
        <form
          onSubmit={(event) => {
            event.stopPropagation();
            void form.handleSubmit(onSubmit)(event);
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="name">{t("Name")}</Label>
            <Input id="name" {...form.register("name")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">{t("Email")}</Label>
            <Input id="email" type="email" {...form.register("email")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone_number">
              {profile.codigo === DEFAULT_COUNTRY ? t("Phone (area code + number)") : t("Phone (E.164)")}
            </Label>
            <Input
              id="phone_number"
              placeholder={profile.telefoneExemplo}
              {...form.register("phone_number")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="cpf">
              {profile.documento.rotulo} ({t("optional")})
            </Label>
            <Input
              id="cpf"
              placeholder={profile.documento.exemplo}
              aria-invalid={cpfError ? true : undefined}
              aria-describedby={cpfError ? "cpf-erro" : undefined}
              {...form.register("cpf", {
                validate: (valueLocal2) => {
                  const text = (valueLocal2 ?? "").trim();
                  if (text.length === 0) return true;
                  return profile.documento.valida(text) || profile.documento.mensagemInvalido;
                },
              })}
            />
            {cpfError && (
              <p id="cpf-erro" role="alert" className="text-sm text-error-fg">
                {cpfError.message}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <span className="text-sm font-medium">{t("Address")}</span>
            <CamposDeEndereco
              idPrefix="nc"
              valores={address}
              onCampo={(fieldLocal, valueLocal3) =>
                setAddress((current) => ({ ...current, [fieldLocal]: valueLocal3 }))
              }
              consultarCep={profile.codigo === DEFAULT_COUNTRY}
              disabled={create.isPending}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-tags">{t("Tags")}</Label>
            <EtiquetasDoContato
              inputId="new-tags"
              value={tags}
              onChange={(next) => form.setValue("tags", next, { shouldDirty: true })}
              vocabulario={vocabulary.data}
              disabled={create.isPending}
              onPendente={setTagPending}
              onDefinirCor={canSetColor ? (tag, color) => void setColor(tag, color) : undefined}
              encontradas={searchInVocabulary.data}
              onDigitar={setSearchOfTag}
              erroNoVocabulario={vocabulary.isError || searchInVocabulary.isError}
            />
          </div>
          {fieldsLocal.length > 0 && (
            <div className="space-y-3 rounded-md border border-border p-3">
              <h3 className="text-sm font-medium">{t("Custom fields")}</h3>
              <CustomFieldsEditor
                fields={fieldsLocal}
                mode="contact"
                value={customFields}
                onChange={(next) => form.setValue("custom_fields", next, { shouldDirty: true })}
              />
            </div>
          )}
          {serverError && (
            <p className="text-sm text-error-fg">{serverError}</p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={create.isPending}
            >
              {t("Cancel")}
            </Button>
            {allowStartConversation && (
              <Button
                type="button"
                variant="secondary"
                disabled={create.isPending || documentInvalid}
                onClick={form.handleSubmit((values) => void save(values, true))}
              >
                {t("Save and start conversation")}
              </Button>
            )}
            <Button type="submit" disabled={create.isPending || documentInvalid}>
              {create.isPending ? t("Creating…") : t("Create contact")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {conversationOnSave && <AbrirConversaAposSalvar alvo={conversationOnSave} />}
    </Dialog>
  );
}
