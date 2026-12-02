"use client";

import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateLead } from "@/hooks/kanban/useCreateLead";
import type { RespostaCriacaoDeLead } from "@/hooks/kanban/useCreateLead";
import type { Stage } from "@/lib/kanban/types";
import {
  AVISO_NEGOCIO_ABERTO_EXISTENTE,
  negocioAbertoNoQuadro,
  type NegocioAbertoExistente,
} from "@/lib/leads/negocio-aberto-duplicado";
import type { Lead } from "@/lib/types/leads";
import { createLeadSchema, type CreateLeadInput } from "@/lib/schemas/leads";
import { camposExigidosNoDestino, validaCamposExigidos } from "@/lib/leads/campos-exigidos";
import { lerRecorrenciaDoFormulario } from "@/lib/leads/valor-recorrente";
import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";
import { MOEDA_PADRAO, parseReaisToCents, simboloDaMoeda } from "@/lib/money";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { Contact } from "@/lib/types/contacts";
import { AbrirConversaAposSalvar } from "@/components/channels/AbrirConversaAposSalvar";
import type { AlvoDeConversa } from "@/components/channels/SeletorDeCanalParaConversa";
import { EcoDoValor } from "./EcoDoValor";
import { SeletorDeContato } from "./SeletorDeContato";

interface FormShape {
  title: string;
  description: string;
  stage_id: string;
  valueReais: string;
  valorRecorrenteReais: string;
  recorrenciaMeses: string;
  tagsRaw: string;
  expected_close_date: string;
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  pipelineId: string;
  stages: Stage[];
  contactId?: string | null;
  onCreated?: () => void;
  leads?: Lead[];
  settings?: Record<string, unknown> | null;
}

function defaultStageId(stages: Stage[]): string {
  const open = stages.find((s) => !s.is_won && !s.is_lost && !s.is_archived);
  return open?.id ?? stages[0]?.id ?? "";
}

export function NewLeadDialog({
  open,
  onOpenChange,
  pipelineId,
  stages,
  contactId,
  leads,
  settings,
  onCreated,
}: Props) {
  const t = useT();
  const org = useActiveOrg();
  const currencyOfValue = org?.currency ?? MOEDA_PADRAO;
  const create = useCreateLead(pipelineId);
  const [conversationOnCreate, setConversationOnCreate] = useState<AlvoDeConversa | null>(null);
  const initialStage = useMemo(() => defaultStageId(stages), [stages]);
  const [contact, setContact] = useState<Contact | null>(null);
  const [fieldsOfDeal, setFieldsOfDeal] = useState<Record<string, unknown>>({});
  const [notice, setNotice] = useState<{
    existente: NegocioAbertoExistente;
    valores: FormShape;
    abrir: boolean;
  } | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setContact(null);
      setNotice(null);
      setFieldsOfDeal({});
    }
  }

  const form = useForm<FormShape>({
    defaultValues: {
      title: "",
      description: "",
      stage_id: initialStage,
      valueReais: "",
      valorRecorrenteReais: "",
      recorrenciaMeses: "",
      tagsRaw: "",
      expected_close_date: "",
    },
  });

  // Reset stage_id default if stages change while dialog mounted.
  useEffect(() => {
    if (!form.getValues("stage_id") && initialStage) {
      form.setValue("stage_id", initialStage);
    }
  }, [initialStage, form]);

  const stageId = form.watch("stage_id");

  const fieldsRequired = useMemo(
    () => camposExigidosNoDestino(settings, { stageId, desfecho: null }),
    [settings, stageId],
  );

  const missingInStage = useMemo(
    () =>
      validaCamposExigidos({
        lead: { custom_fields: fieldsOfDeal },
        settingsDoFunil: settings,
        destino: { stageId, desfecho: null },
        motivoDeGanho: null,
        semAnexosAinda: true,
      }).faltando,
    [settings, stageId, fieldsOfDeal],
  );

  async function onSubmit(values: FormShape) {
    await askBeforeOfSave(values, false);
  }

  async function onSubmitStartingConversation(values: FormShape) {
    await askBeforeOfSave(values, true);
  }

  async function askBeforeOfSave(values: FormShape, openLocal: boolean) {
    const idOfContact = contactId ?? contact?.id ?? null;
    const existing = negocioAbertoNoQuadro(leads ?? [], {
      pipelineId,
      contactId: idOfContact,
    });
    if (existing) {
      setNotice({ existente: existing, valores: values, abrir: openLocal });
      return;
    }
    await save(values, false, openLocal);
  }

  async function confirmNotice() {
    if (!notice) return;
    const { valores: valuesLocal, abrir: openLocal2 } = notice;
    setNotice(null);
    await save(valuesLocal, true, openLocal2);
  }

  async function save(values: FormShape, noticeAlreadyShown: boolean, openLocal3: boolean) {
    if (missingInStage.length > 0) return;

    const tags = values.tagsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const reais = values.valueReais.trim();
    let valueCents: number | null = null;
    if (reais.length > 0) {
      valueCents = parseReaisToCents(reais, currencyOfValue);
      if (valueCents === null) {
        form.setError("valueReais", { message: t("Invalid value") });
        return;
      }
    }

    const read = lerRecorrenciaDoFormulario(
      values.valorRecorrenteReais,
      values.recorrenciaMeses,
      currencyOfValue,
    );
    if (!read.ok) {
      form.setError(read.campo === "valor" ? "valorRecorrenteReais" : "recorrenciaMeses", {
        message:
          read.motivo === "valor_invalido"
            ? t("Invalid value")
            : read.motivo === "duracao_invalida"
              ? t("Invalid duration")
              : t("Enter the monthly fee to use the duration"),
      });
      return;
    }

    const payload: Record<string, unknown> = {
      pipeline_id: pipelineId,
      stage_id: values.stage_id,
      title: values.title.trim(),
      source: "manual",
      tags,
    };
    const idOfContactLocal = contactId ?? contact?.id ?? null;
    if (idOfContactLocal) payload.contact_id = idOfContactLocal;
    if (values.description.trim()) payload.description = values.description.trim();
    if (valueCents !== null) payload.value_cents = valueCents;
    if (read.trio.recurring_value_cents !== null) {
      payload.recurring_value_cents = read.trio.recurring_value_cents;
      payload.recurring_period = read.trio.recurring_period;
      if (read.trio.recurring_months !== null) {
        payload.recurring_months = read.trio.recurring_months;
      }
    }
    if (values.expected_close_date) payload.expected_close_date = values.expected_close_date;
    if (Object.keys(fieldsOfDeal).length > 0) payload.custom_fields = fieldsOfDeal;

    const parsed = createLeadSchema.safeParse(payload);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      toast.error(first?.message ?? t("Invalid data"));
      return;
    }

    try {
      const response = await create.mutateAsync(parsed.data as CreateLeadInput);
      const meta = (response as RespostaCriacaoDeLead | null | undefined)?.meta;
      const notices = meta?.avisos ?? [];
      if (!noticeAlreadyShown && notices.includes(AVISO_NEGOCIO_ABERTO_EXISTENTE)) {
        const existingLocal = meta?.negocio_aberto_existente;
        toast.warning(t("This contact already has an open deal in this pipeline."), {
          description: existingLocal ? (
            <a
              href={`/app/pipelines/${pipelineId}?lead=${existingLocal.id}`}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              {existingLocal.title}
            </a>
          ) : undefined,
        });
      }
      toast.success(t("Deal created"));
      onCreated?.();
      form.reset({
        title: "",
        description: "",
        stage_id: initialStage,
        valueReais: "",
        valorRecorrenteReais: "",
        recorrenciaMeses: "",
        tagsRaw: "",
        expected_close_date: "",
      });
      setContact(null);
      setNotice(null);
      setFieldsOfDeal({});
      onOpenChange(false);
    } catch {
      return;
    }

    if (!openLocal3 || !idOfContactLocal) return;
    setConversationOnCreate({ contact_id: idOfContactLocal });
  }

  const missingContact = !contactId && !contact;

  const withoutPhoneInContact = Boolean(contact) && !contact?.phone_number?.trim();
  const canStartConversation = !missingContact && !withoutPhoneInContact;
  const reasonWithoutConversation = missingContact
    ? t("Choose a contact to open the conversation.")
    : withoutPhoneInContact
      ? t("No phone on the contact: add a phone to open the conversation.")
      : null;

  function chooseContact(chosen: Contact | null) {
    setContact(chosen);
    if (chosen && !form.getValues("title").trim()) {
      form.setValue("title", rotuloDoContato(chosen, t));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("New deal")}</DialogTitle>
          <DialogDescription>
            {t("Open a deal for a contact in this pipeline.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          {!contactId && (
            <>
              <SeletorDeContato escolhido={contact} onEscolher={chooseContact} />
              {missingContact && (
                <p className="text-xs text-muted-foreground">
                  {t("Without a contact, this deal won't receive WhatsApp messages or enter automations.")}
                </p>
              )}
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="title">{t("Title")}</Label>
            <Input
              id="title"
              placeholder={t("E.g.: Maria's order — gift combo")}
              {...form.register("title", { required: true, minLength: 2 })}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">{t("Description")}</Label>
            <Textarea
              id="description"
              rows={3}
              placeholder={t("Context, notes, links…")}
              {...form.register("description")}
            />
          </div>

          <div className="space-y-2">
            <Label>{t("Stage")}</Label>
            <Select
              value={stageId}
              onValueChange={(v) => form.setValue("stage_id", v)}
            >
              <SelectTrigger>
                <SelectValue placeholder={t("Select the stage")} />
              </SelectTrigger>
              <SelectContent>
                {stages
                  .filter((s) => !s.is_archived)
                  .map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="valueReais">{t("Value")} ({simboloDaMoeda(currencyOfValue)})</Label>
              <Input
                id="valueReais"
                inputMode="decimal"
                placeholder="0,00"
                {...form.register("valueReais")}
              />
              <EcoDoValor control={form.control} moeda={currencyOfValue} />
              {form.formState.errors.valueReais && (
                <p className="text-xs text-error-fg">
                  {form.formState.errors.valueReais.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="expected_close_date">{t("Expected close date")}</Label>
              <Input
                id="expected_close_date"
                type="date"
                {...form.register("expected_close_date")}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="valorRecorrenteReais">
                {t("Recurring value (monthly)")} ({simboloDaMoeda(currencyOfValue)})
              </Label>
              <Input
                id="valorRecorrenteReais"
                inputMode="decimal"
                placeholder="0,00"
                {...form.register("valorRecorrenteReais")}
              />
              <EcoDoValor
                control={form.control}
                moeda={currencyOfValue}
                campo="valorRecorrenteReais"
              />
              {form.formState.errors.valorRecorrenteReais && (
                <p className="text-xs text-error-fg">
                  {form.formState.errors.valorRecorrenteReais.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="recorrenciaMeses">{t("Duration (months)")}</Label>
              <Input
                id="recorrenciaMeses"
                inputMode="numeric"
                placeholder={t("no end date")}
                {...form.register("recorrenciaMeses")}
              />
              {form.formState.errors.recorrenciaMeses && (
                <p className="text-xs text-error-fg">
                  {form.formState.errors.recorrenciaMeses.message}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="tagsRaw">{t("Tags (comma-separated)")}</Label>
            <Input
              id="tagsRaw"
              placeholder="vip, recompra"
              {...form.register("tagsRaw")}
            />
          </div>

          {fieldsRequired.length > 0 && (
            <div className="space-y-3 rounded-md border border-border p-3">
              <p className="text-sm font-medium">
                {t("The chosen stage requires some data. Fill it in to continue.")}
              </p>
              <CustomFieldsEditor
                fields={fieldsRequired}
                value={fieldsOfDeal}
                onChange={setFieldsOfDeal}
                mode="lead"
              />
              {missingInStage.length > 0 && (
                <p role="alert" className="text-xs text-error-fg">
                  {t("Fill in the required fields before continuing: {campos}.").replace(
                    "{campos}",
                    missingInStage.map((field) => field.rotulo).join(", "),
                  )}
                </p>
              )}
            </div>
          )}

          {notice && (
            <div
              role="alert"
              className="rounded-md border border-amber-300 bg-amber-100 p-3 text-sm text-amber-950"
            >
              <p className="font-medium">
                {t("This contact already has an open deal in this pipeline.")}
              </p>
              <p className="mt-1">{t("Open one anyway?")}</p>
              <a
                href={`/app/pipelines/${pipelineId}?lead=${notice.existente.id}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block underline"
              >
                {notice.existente.title}
              </a>
              <div className="mt-3 flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setNotice(null)}>
                  {t("Don't create")}
                </Button>
                <Button type="button" onClick={() => void confirmNotice()}>
                  {t("Create anyway")}
                </Button>
              </div>
            </div>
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
            <Button
              type="button"
              variant="secondary"
              disabled={create.isPending || !stageId || !canStartConversation}
              title={reasonWithoutConversation ?? undefined}
              onClick={form.handleSubmit((values) => void onSubmitStartingConversation(values))}
            >
              {t("Save and start conversation")}
            </Button>
            <Button type="submit" disabled={create.isPending || !stageId}>
              {create.isPending ? t("Creating…") : t("Create deal")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {conversationOnCreate && <AbrirConversaAposSalvar alvo={conversationOnCreate} />}
    </Dialog>
  );
}
