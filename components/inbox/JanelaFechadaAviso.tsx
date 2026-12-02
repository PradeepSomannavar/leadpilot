"use client";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";

import { Button } from "@/components/ui/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { PreviaDoModelo } from "@/components/channels/PreviaDoModelo";
import { renderTemplatePreview } from "@/lib/channels/meta/render-template";
import { fonteDeTemplates, rotaDeTemplates } from "@/lib/channels/templates-fonte";
import { lerConteudo } from "@/lib/channels/template-conteudo";
import { cn } from "@/lib/utils";

interface Slot {
  key: string;
  /** `image` | `video` | `document` | `text` | `url_suffix` | `coupon_code`. */
  expects: string;
  onde: string;
  valueKey: string;
}

function labelOfSlot(slot: Slot, t: (s: string) => string): string {
  const oThat =
    slot.expects === "image"
      ? t("image link")
      : slot.expects === "video"
        ? t("video link")
        : slot.expects === "document"
          ? t("document link")
          : slot.expects === "url_suffix"
            ? t("URL suffix")
            : slot.expects === "coupon_code"
              ? t("coupon code")
              : `{{${slot.key}}}`;
  return `${slot.onde} — ${oThat}`;
}

function isMedia(slot: Slot): boolean {
  return slot.expects === "image" || slot.expects === "video" || slot.expects === "document";
}

interface TemplateApproved {
  name: string;
  language: string;
  status: string;
  slots?: Slot[];
  components?: unknown[];
  savedValues?: Record<string, string>;
}

function textOfTemplate(template: TemplateApproved): string {
  return lerConteudo(template.components ?? []).body?.trim() || template.name;
}

export function JanelaFechadaAviso({
  conversationId,
  provider,
  motivo: reason,
}: {
  conversationId: string;
  provider: string | null;
  motivo: string;
}) {
  const t = useT();
  const send = useSendMessage();
  const [chosen, setChosen] = useState("");
  const [valuesLocal, setValues] = useState<Record<string, string>>({});
  const [save, setSave] = useState<Record<string, boolean>>({});
  const qc = useQueryClient();

  const fonte = fonteDeTemplates(provider);
  const { data } = useQuery({
    queryKey: ["templates-da-conversa", fonte],
    enabled: fonte !== null,
    queryFn: async () =>
      apiClient.get<{ data: { templates: TemplateApproved[] } }>(rotaDeTemplates(fonte!)),
    staleTime: 30_000,
  });

  const approvedItems = useMemo(
    () => (data?.data.templates ?? []).filter((tpl) => tpl.status?.toUpperCase() === "APPROVED"),
    [data],
  );

  const current = approvedItems.find((tpl) => `${tpl.name}|${tpl.language}` === chosen) ?? null;
  const slots = current?.slots ?? [];
  const missing = slots.filter((s) => !(valuesLocal[s.valueKey] ?? "").trim());

  const preview = current
    ? renderTemplatePreview(current.components ?? [], valuesLocal, {
        name: current.name,
        language: current.language,
      })
    : null;

  function choose(valueLocal: string) {
    setChosen(valueLocal);
    const templateLocal = approvedItems.find((tpl) => `${tpl.name}|${tpl.language}` === valueLocal);
    setValues({ ...(templateLocal?.savedValues ?? {}) });
    setSave({});
  }

  function saveInTemplate(templateLocal2: TemplateApproved, sentItems: Record<string, string>) {
    const aSave = Object.fromEntries(
      Object.keys(save)
        .filter((keyLocal) => save[keyLocal])
        .map((keyLocal2) => [keyLocal2, sentItems[keyLocal2] ?? ""]),
    );
    if (Object.keys(aSave).length === 0) return;
    apiClient
      .patch(rotaDeTemplates(fonte!), {
        name: templateLocal2.name,
        language: templateLocal2.language,
        values: aSave,
      })
      .then(() => qc.invalidateQueries({ queryKey: ["templates-da-conversa", fonte] }))
      .catch(() => toast.error(t("The template was sent, but I couldn't save the link to it.")));
  }

  function sendLocal() {
    if (!current) return;
    const templateLocal3 = current;
    const sentItemsLocal = valuesLocal;
    send.mutate(
      {
        conversation_id: conversationId,
        type: "template",
        template_name: current.name,
        template_language: current.language,
        body: textOfTemplate(current),
        template_values: valuesLocal,
      },
      {
        onSuccess: (res) => {
          const sent = res.data;
          if (sent?.status === "failed") {
            toast.error(t("Couldn't send the template."), { description: motivoDaFalhaDaMensagem(sent, t) });
            return;
          }
          saveInTemplate(templateLocal3, sentItemsLocal);
          setChosen("");
          setValues({});
          setSave({});
          toast.success(t("Template sent — the window reopens when the client replies."));
        },
        onError: (e: unknown) =>
          toast.error(e instanceof Error ? e.message : t("Couldn't send the template.")),
      },
    );
  }

  if (!fonte) return <p role="status" className="border-t px-4 py-3 text-sm text-muted-foreground">{reason}</p>;

  return (
    <div className="border-t border-amber-300 bg-amber-50/60 px-4 py-3 dark:border-amber-800/60 dark:bg-amber-950/30">
      <p className="mb-2 text-xs text-amber-900 dark:text-amber-200">{reason}</p>

      {approvedItems.length === 0 ? (
        <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
          {t("No approved template yet. Create one in")} <strong>{t("Connections → Templates")}</strong>{" "}
          {t("and send it once the platform approves it.")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={chosen}
            onChange={(e) => choose(e.target.value)}
            disabled={send.isPending}
            aria-label={t("Approved template")}
            className={cn(
              "h-11 min-w-[16rem] flex-1 rounded-md border border-input bg-background px-2 text-base md:text-sm lg:h-9",
              "focus:outline-hidden focus:ring-1 focus:ring-ring",
            )}
          >
            <option value="">{t("Choose an approved template…")}</option>
            {approvedItems.map((tpl) => (
              <option key={`${tpl.name}|${tpl.language}`} value={`${tpl.name}|${tpl.language}`}>
                {tpl.name} ({tpl.language})
                {(tpl.slots?.length ?? 0) > 0 ? ` · ${tpl.slots!.length} ${t("parameter(s)")}` : ""}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            onClick={sendLocal}
            disabled={!current || missing.length > 0 || send.isPending}
          >
            {send.isPending ? t("Sending…") : t("Send template")}
          </Button>
        </div>
      )}

      {preview && <PreviaDoModelo previa={preview} />}

      {slots.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {slots.map((slot) => (
            <label key={slot.valueKey} className="flex flex-col gap-1">
              <span className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                {labelOfSlot(slot, t)}
              </span>
              <input
                type={isMedia(slot) ? "url" : "text"}
                value={valuesLocal[slot.valueKey] ?? ""}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [slot.valueKey]: e.target.value }))
                }
                disabled={send.isPending}
                placeholder={isMedia(slot) ? "https://…" : ""}
                className={cn(
                  "h-11 rounded-md border border-input bg-background px-2 text-base md:text-sm lg:h-9",
                  "focus:outline-hidden focus:ring-1 focus:ring-ring",
                )}
              />
              {isMedia(slot) && current?.savedValues !== undefined && (
                <span className="flex items-center gap-1.5 text-[11px] text-amber-900/80 dark:text-amber-200/80">
                  <input
                    type="checkbox"
                    checked={save[slot.valueKey] ?? false}
                    onChange={(e) =>
                      setSave((v) => ({ ...v, [slot.valueKey]: e.target.checked }))
                    }
                    disabled={send.isPending}
                    aria-label={t("Save this link to the template")}
                  />
                  {t("Save this link to the template")}
                  {current.savedValues[slot.valueKey] ? ` · ${t("there's already a saved link")}` : ""}
                </span>
              )}
            </label>
          ))}
          {slots.some(isMedia) && (
            <p className="text-[11px] text-amber-900/70 dark:text-amber-200/70">
              {t("The template's media comes in through a public link — the platform downloads the file when it's sent.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
