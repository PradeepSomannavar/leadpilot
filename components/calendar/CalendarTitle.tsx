"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";

export function CalendarTitle({ tituloInicial, podeEditar }: { tituloInicial: string | null; podeEditar: boolean }) {
  const t = useT(); const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const id = React.useId();
  return <form className="space-y-2 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); const title = String(new FormData(e.currentTarget).get("title") ?? ""); setBusy(true); setMessage(""); void apiClient.patch("/api/v1/settings/calendar-presentation", { title }).then(() => { router.refresh(); setMessage(t("Calendar title saved.")); }).catch(showApiError).finally(() => setBusy(false)); }}>
    <label htmlFor={id} className="block font-medium">{t("Calendar area title")}</label>
    <input key={tituloInicial ?? "default"} id={id} name="title" defaultValue={tituloInicial ?? ""} maxLength={80} placeholder={t("Appointments")} disabled={!podeEditar || busy} className="w-full rounded-md border border-border bg-surface-elevated p-2 text-sm"/>
    <p className="text-sm text-text-muted">{t("Optional. Leave empty to use Appointments. Services keep their own names.")}</p>
    {podeEditar && <Button type="submit" disabled={busy}>{busy ? t("Saving…") : t("Save title")}</Button>}
    {message && <p role="status">{message}</p>}
  </form>;
}
