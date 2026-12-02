"use client";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DialogoDeApagarModelo, type AlvoDoApagamento } from "./DialogoDeApagarModelo";
import { FormularioDaDefinicao, type CorpoDoModelo, type ModeloEmEdicao } from "./FormularioDaDefinicao";
import {
  useSaveTemplateValues,
  useSyncTemplates,
  useTemplates,
  type TemplatePreview,
  type TemplateSlotView,
  type TemplateView,
} from "@/hooks/channels/useTemplates";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { PencilSimple, Trash } from "@/lib/ui/icons";

function statusTone(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "APPROVED") return "default";
  if (status === "REJECTED" || status === "DISABLED") return "destructive";
  if (status === "PENDING") return "secondary";
  return "outline";
}

function Preview({ preview }: { preview: TemplatePreview }) {
  const t = useT();
  const parts = preview.text.split(/(\{\{\w+\}\})/g);
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">
        {t(preview.onde)}
      </span>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">
        {parts.map((part, i) =>
          /^\{\{\w+\}\}$/.test(part) ? (
            <span
              key={i}
              className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-medium text-primary ring-1 ring-primary/20"
            >
              {part.slice(2, -2)}
            </span>
          ) : (
            <span key={i} className="text-muted-foreground">
              {part}
            </span>
          ),
        )}
      </p>
    </div>
  );
}

function isMedia(s: TemplateSlotView): boolean {
  return s.expects === "image" || s.expects === "video" || s.expects === "document";
}

function LinkOfMedia({ tpl, slot }: { tpl: TemplateView; slot: TemplateSlotView }) {
  const t = useT();
  const save = useSaveTemplateValues();
  const saved = tpl.savedValues[slot.valueKey] ?? "";
  const [valueLocal, setValue] = useState(saved);
  const clean = valueLocal.trim();
  const linkInvalid = clean !== "" && !/^https:\/\/[^\s/]+/i.test(clean);
  const id = `link:${tpl.name}:${tpl.language}:${slot.valueKey}`;

  async function saveLocal() {
    await save.mutateAsync({
      name: tpl.name,
      language: tpl.language,
      values: { [slot.valueKey]: clean },
    });
    toast.success(clean ? t("Link saved to the template.") : t("Link removed from the template."));
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs uppercase tracking-wide text-muted-foreground">
        {t(slot.onde)} · {slot.expects}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="url"
          inputMode="url"
          placeholder="https://"
          value={valueLocal}
          onChange={(e) => setValue(e.target.value)}
          disabled={save.isPending}
          data-testid="template-link-midia"
        />
        <Button
          variant="outline"
          onClick={saveLocal}
          disabled={clean === saved || linkInvalid || save.isPending}
          data-testid="btn-salvar-link"
        >
          {save.isPending
            ? t("Saving…")
            : !clean && saved
              ? t("Remove link")
              : t("Save link")}
        </Button>
      </div>
      {linkInvalid ? (
        <span className="text-xs text-destructive" role="status">
          {t("Use a public link that starts with https://")}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {saved
            ? t("Link saved: the template panel in the conversation now comes pre-filled with it.")
            : t("Public (https) link to the file. Once saved here, the template panel in the conversation comes pre-filled.")}
        </span>
      )}
    </div>
  );
}

export function TemplatesClient() {
  const t = useT();
  const { data, isPending } = useTemplates();
  const sync = useSyncTemplates();
  const qc = useQueryClient();

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ModeloEmEdicao | null>(null);
  const [deleting, setDeleting] = useState<AlvoDoApagamento | null>(null);
  const form = useRef<HTMLDivElement>(null);

  const waba = data?.data.waba ?? null;
  const templates = data?.data.templates ?? null;

  function invalidateMirror() {
    qc.invalidateQueries({ queryKey: ["channel-templates"] });
    qc.invalidateQueries({ queryKey: ["templates-da-conversa"] });
    qc.invalidateQueries({ queryKey: ["followup-modelos-aprovados"] });
  }

  const management = useMutation({
    mutationFn: (body: CorpoDoModelo) =>
      apiClient.post<{ data: Record<string, number> }>("/api/v1/channels/templates", body),
    onSuccess: (_r, bodyLocal) => {
      invalidateMirror();
      toast.success(
        bodyLocal.acao === "editar"
          ? t("Template updated and submitted for review.")
          : t("Template created and submitted for review."),
      );
      setCreating(false);
      setEditing(null);
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't reach the platform.")),
  });

  const deleteLocal = useMutation({
    mutationFn: (v: { alvo: AlvoDoApagamento; confirmado: boolean }) =>
      apiClient.post<{ data: Record<string, number> }>("/api/v1/channels/templates", {
        acao: "apagar",
        name: v.alvo.name,
        language: v.alvo.language,
        confirmado: v.confirmado,
      }),
    onSuccess: () => {
      invalidateMirror();
      toast.success(t("Template deleted."));
      setDeleting(null);
    },
    onError: (e: unknown, v) => {
      if (e instanceof ApiError && e.code === "template_in_use") {
        const usages = Array.isArray(e.details?.usos) ? (e.details.usos as string[]) : [];
        setDeleting({ ...v.alvo, usos: usages });
        return;
      }
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't reach the platform."));
    },
  });

  const openEditing = (tpl: TemplateView) => {
    setEditing({
      name: tpl.name,
      language: tpl.language,
      category: tpl.category,
      components: tpl.components ?? [],
    });
    setCreating(true);
    requestAnimationFrame(() => form.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  async function syncLocal() {
    const res = await sync.mutateAsync();
    const { inserted, updated, disabled } = res.data;
    toast.success(
      `${t("Synced:")} ${inserted} ${t("new,")} ${updated} ${t("updated,")} ${disabled} ${t("deactivated.")}`,
    );
  }

  if (isPending || templates === null) {
    return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  }

  if (!waba) {
    return (
      <Card className="p-6">
        <h2 className="font-medium">{t("Official channel not connected")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Templates live in your WhatsApp Business account (Meta) — this screen just mirrors them. Connect the official channel in")}{" "}
          <strong>{t("WhatsApp Connections")}</strong> {t("to start syncing.")}
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="templates-root">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="min-w-0 break-words text-sm text-muted-foreground">
          {t("Account mirror")} <span className="font-mono text-xs">{waba}</span> ·{" "}
          {templates.length} {t("template(s)")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={syncLocal} disabled={sync.isPending} data-testid="btn-sync">
            {sync.isPending ? t("Syncing…") : t("Sync with Meta")}
          </Button>
          <Button
            onClick={() => {
              setEditing(null);
              setCreating((v) => !v);
            }}
            data-testid="btn-criar-modelo"
          >
            {creating ? t("Cancel") : t("Create template")}
          </Button>
        </div>
      </div>

      {creating && (
        <div ref={form}>
          <FormularioDaDefinicao
            key={editing ? `${editing.name}:${editing.language}` : "novo"}
            editando={editing}
            salvando={management.isPending}
            rotaDeMidia="/api/v1/channels/templates/media"
            onEnviar={(bodyLocal2) => management.mutate(bodyLocal2)}
          />
        </div>
      )}

      {templates.length === 0 ? (
        <Card className="p-6">
          <h2 className="font-medium">{t("No templates yet")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Create the template right here in")} <strong>{t("Create template")}</strong>.{" "}
            {t("Only approved templates can be sent outside the 24-hour window.")}
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {templates.map((tpl) => (
            <Card key={`${tpl.name}:${tpl.language}`} className="p-4" data-testid="template-card">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{tpl.name}</span>
                <Badge variant="outline" className="font-mono text-xs">
                  {tpl.language}
                </Badge>
                <Badge variant={statusTone(tpl.status)}>{tpl.status}</Badge>
                {tpl.category ? (
                  <Badge variant="outline" className="text-xs">
                    {tpl.category}
                  </Badge>
                ) : null}
                <span className="ml-auto text-xs text-muted-foreground">
                  {tpl.slots.length === 0
                    ? t("no parameters")
                    : `${tpl.slots.length} ${t("parameter(s)")}`}
                </span>
              </div>

              {tpl.rejectedReason ? (
                <p className="mt-2 text-sm text-destructive">
                  {t("Rejected:")} {tpl.rejectedReason}
                </p>
              ) : null}

              {tpl.previews.length > 0 || tpl.slots.length > 0 ? (
                <div className="mt-3 flex flex-col gap-3 border-l-2 border-muted pl-3">
                  {tpl.previews.map((p, i) => (
                    <Preview key={`${p.onde}:${i}`} preview={p} />
                  ))}
                  {tpl.slots
                    .filter((s) => s.expects !== "text")
                    .map((s, i) =>
                      isMedia(s) ? (
                        <LinkOfMedia
                          key={`m:${s.valueKey}:${tpl.savedValues[s.valueKey] ?? ""}`}
                          tpl={tpl}
                          slot={s}
                        />
                      ) : (
                        <div key={`m:${s.onde}:${i}`} className="flex flex-col gap-0.5">
                          <span className="text-xs uppercase tracking-wide text-muted-foreground">
                            {t(s.onde)} · {s.expects}
                          </span>
                          <span className="text-sm text-muted-foreground">
                            {t("file of")} {s.expects} {t("sent in the campaign")}
                          </span>
                        </div>
                      ),
                    )}
                </div>
              ) : null}

              {tpl.daConexao ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => openEditing(tpl)}>
                    <PencilSimple size={14} className="mr-1.5" aria-hidden />
                    {t("Edit")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setDeleting({ name: tpl.name, language: tpl.language, usos: null })}
                  >
                    <Trash size={14} className="mr-1.5" aria-hidden />
                    {t("Delete")}
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <DialogoDeApagarModelo
        alvo={deleting}
        apagando={deleteLocal.isPending}
        onCancelar={() => setDeleting(null)}
        onConfirmar={(confirmed) => deleting && deleteLocal.mutate({ alvo: deleting, confirmado: confirmed })}
      />
    </div>
  );
}
