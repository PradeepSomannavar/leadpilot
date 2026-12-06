"use client";
import { useEffect, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { normalizeTags } from "@/lib/contacts/tag-normalizada";
import {
  ADDRESS_FIELDS,
  type ContactAddress,
} from "@/lib/contacts/endereco-por-cep";
import { fieldsThatChanged, rejectionMessage, patternRejections } from "@/lib/leads/padrao-do-campo";
import {
  contactPatchSchemaForCountry,
  CONTACT_TYPES,
  type ContactPatch,
  type ContactType,
} from "@/lib/schemas/contacts";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { CustomFieldsEditor, type CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";
import { CamposDeEndereco } from "@/components/contacts/CamposDeEndereco";

import { EtiquetasDoContato } from "@/components/contacts/EtiquetasDoContato";
import { useDefinirCorDaEtiqueta } from "@/hooks/tags/useDefinirCorDaEtiqueta";
import type { Contact } from "@/lib/types/contacts";
import { phoneForDisplay } from "@/lib/channels/phone-variants";

interface FormShape {
  name?: string;
  email?: string;
  phone_number?: string;
  birthdate?: string;
  zip_code?: string;
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  contact_type?: ContactType;
  tags?: string[];
  custom_fields?: Record<string, unknown>;
}

const LABEL_OF_TYPE: Record<ContactType, string> = {
  cliente: "Client",
  fornecedor: "Supplier",
};

interface Props {
  contact: Contact;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customFieldDefs?: CustomFieldDef[];
  vocabulario?: readonly string[] | null;
  canonicalTags?: readonly string[] | null;
}

export function EditContactDialog({
  contact,
  open,
  onOpenChange,
  customFieldDefs = [],
  vocabulario: vocabulary,
  canonicalTags,
}: Props) {
  const t = useT();
  const org = useActiveOrg();
  const profile = countryProfile(org?.country);
  const update = useUpdateContact(contact.id);
  const { definirCor: setColor } = useDefinirCorDaEtiqueta();
  const canSetColor = roleAtLeast(org?.role, "manager");
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<FormShape>({
    defaultValues: {
      name: contact.name ?? "",
      email: contact.email ?? "",
      phone_number: contact.phone_number ? phoneForDisplay(contact.phone_number) : "",
      birthdate: contact.birthdate ?? "",
      zip_code: contact.zip_code ?? "",
      street: contact.street ?? "",
      number: contact.number ?? "",
      complement: contact.complement ?? "",
      district: contact.district ?? "",
      city: contact.city ?? "",
      state: contact.state ?? "",
      contact_type: contact.contact_type ?? "cliente",
      tags: contact.tags,
      custom_fields: contact.custom_fields ?? {},
    },
  });

  const customFields = useWatch({ control: form.control, name: "custom_fields" });
  const tags = useWatch({ control: form.control, name: "tags" }) ?? [];
  const typeOfContact = useWatch({ control: form.control, name: "contact_type" }) ?? "cliente";
  const [zipCode, street, number, complement, district, city, state] =
    useWatch({ control: form.control, name: ADDRESS_FIELDS }) ?? [];
  const address: ContactAddress = {
    zip_code: zipCode ?? "",
    street: street ?? "",
    number: number ?? "",
    complement: complement ?? "",
    district: district ?? "",
    city: city ?? "",
    state: state ?? "",
  };

  const [tagPending, setTagPending] = useState<string | null>(null);
  const [searchOfTag, setSearchOfTag] = useState("");
  const searchInVocabulary = useContactTagVocabulary(
    org?.orgId ?? null,
    searchOfTag.trim(),
  );
  const errorInVocabulary = searchInVocabulary.isError;

  useEffect(() => {
    if (open) {
      form.reset({
        name: contact.name ?? "",
        email: contact.email ?? "",
        phone_number: contact.phone_number ? phoneForDisplay(contact.phone_number) : "",
        birthdate: contact.birthdate ?? "",
        zip_code: contact.zip_code ?? "",
        street: contact.street ?? "",
        number: contact.number ?? "",
        complement: contact.complement ?? "",
        district: contact.district ?? "",
        city: contact.city ?? "",
        state: contact.state ?? "",
        contact_type: contact.contact_type ?? "cliente",
        tags: contact.tags,
        custom_fields: contact.custom_fields ?? {},
      });
    }
  }, [open, contact, form]);

  function changeOpening(v: boolean) {
    if (!v) {
      setTagPending(null);
      setSearchOfTag("");
    }
    onOpenChange(v);
  }

  async function onSubmit(values: FormShape) {
    setServerError(null);

    const rejections = patternRejections(
      customFieldDefs,
      fieldsThatChanged(values.custom_fields, contact.custom_fields),
    );
    if (rejections.length > 0) {
      setServerError(rejectionMessage(rejections[0]!, t));
      return;
    }

    const tags = normalizeTags([
      ...(values.tags ?? []),
      ...(tagPending ? [tagPending] : []),
    ]);

    const payload: Record<string, unknown> = {};
    if (values.name?.trim()) payload.name = values.name.trim();
    if (values.email?.trim()) payload.email = values.email.trim();
    if (values.phone_number?.trim()) payload.phone_number = values.phone_number.trim();
    if (values.birthdate?.trim()) payload.birthdate = values.birthdate.trim();
    for (const field of ADDRESS_FIELDS) {
      const valueLocal = values[field]?.trim();
      if (valueLocal) payload[field] = valueLocal;
      else if (contact[field]) payload[field] = null;
    }
    payload.contact_type = values.contact_type ?? "cliente";
    payload.tags = tags;
    payload.custom_fields = values.custom_fields ?? {};

    const parsed = contactPatchSchemaForCountry(profile).safeParse(payload);
    if (!parsed.success) {
      setServerError(parsed.error.issues[0]?.message ?? t("Invalid data"));
      return;
    }
    try {
      await update.mutateAsync(parsed.data as ContactPatch);
      toast.success(t("Contact updated"));
      changeOpening(false);
    } catch {
      // hook handles toast
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpening}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Edit contact")}</DialogTitle>
          <DialogDescription>{t("Update this contact's information.")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ec-name">{t("Name")}</Label>
            <Input id="ec-name" {...form.register("name")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ec-email">Email</Label>
            <Input id="ec-email" type="email" {...form.register("email")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ec-phone">
              {profile.codigo === DEFAULT_COUNTRY
                ? t("Phone (area code + number)")
                : t("Phone (E.164)")}
            </Label>
            <Input id="ec-phone" {...form.register("phone_number")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ec-birthdate">{t("Date of birth")}</Label>
            <Input id="ec-birthdate" type="date" {...form.register("birthdate")} />
          </div>
          <CamposDeEndereco
            idPrefix="ec"
            valores={address}
            onCampo={(fieldLocal, valueLocal2) => form.setValue(fieldLocal, valueLocal2, { shouldDirty: true })}
            consultarCep={profile.codigo === DEFAULT_COUNTRY}
            disabled={update.isPending}
          />
          <div className="space-y-2">
            <Label htmlFor="ec-contact-type">{t("Contact type")}</Label>
            <Select
              value={typeOfContact}
              onValueChange={(nextLocal) =>
                form.setValue("contact_type", nextLocal as ContactType, { shouldDirty: true })
              }
              disabled={update.isPending}
            >
              <SelectTrigger id="ec-contact-type" aria-label={t("Contact type")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTACT_TYPES.map((typeLocal) => (
                  <SelectItem key={typeLocal} value={typeLocal}>
                    {t(LABEL_OF_TYPE[typeLocal])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t("A supplier converses normally — the type changes the panel, not the sending.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ec-tags">{t("Tags")}</Label>
            <EtiquetasDoContato
              inputId="ec-tags"
              value={tags}
              onPendente={setTagPending}
              onChange={(next) => form.setValue("tags", next, { shouldDirty: true })}
              vocabulario={vocabulary}
              canonicalTags={canonicalTags}
              disabled={update.isPending}
              onDefinirCor={
                canSetColor ? (tag, color) => void setColor(tag, color) : undefined
              }
              encontradas={searchInVocabulary.data}
              onDigitar={setSearchOfTag}
              erroNoVocabulario={errorInVocabulary}
            />
          </div>
          {customFieldDefs.length > 0 && (
            <div className="space-y-3 rounded-md border border-border p-3">
              <div>
                <h3 className="text-sm font-medium">{t("Custom fields")}</h3>
                <p className="text-xs text-muted-foreground">
                  {t("Fields defined in the organization's default pipeline.")}
                </p>
              </div>
              <CustomFieldsEditor
                fields={customFieldDefs}
                mode="contact"
                value={customFields ?? {}}
                onChange={(next) => form.setValue("custom_fields", next, { shouldDirty: true })}
              />
            </div>
          )}
          {serverError && (
            <p role="alert" className="text-sm text-error-fg">
              {serverError}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => changeOpening(false)}
              disabled={update.isPending}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
