"use client";

import { useState } from "react";
import { CalendarClock, History, Plus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { PencilSimple, Trash } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { scheduledMessageOutcome, type Outcome } from "@/lib/agendamento-mensagem/desfecho";

interface Appointment {
  id: string;
  title: string | null;
  body: string;
  scheduled_at: string;
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  se_desconectado: "esperar" | "cancelar";
  motivo: string | null;
  mensagem: { status: string } | null;
  contato?: { name: string | null; phone_number: string | null } | null;
}

const SIZE_OF_PAGE = 20;

function labelOfOutcome(d: Outcome, t: (text: string) => string): string {
  switch (d) {
    case "enviada":
      return t("Sent");
    case "falhou":
      return t("Failed");
    case "cancelada":
      return t("Canceled");
    case "na_fila":
      return t("In the send queue");
  }
}

function labelOfContact(contact: Appointment["contato"], t: (textLocal: string) => string): string {
  const nameLocal = contact?.name?.trim();
  if (nameLocal) return nameLocal;
  return contact?.phone_number || t("Unnamed contact");
}

function labelOfReason(reason: string | null, t: (textLocal2: string) => string): string | null {
  switch (reason) {
    case "cancelada_pelo_atendente":
      return t("canceled in the conversation");
    case "numero_desconectado":
      return t("the number was disconnected");
    case "sem_acesso":
      return t("whoever scheduled it no longer has access");
    case "contato_anonimizado":
      return t("anonymized contact");
    default:
      return reason;
  }
}

const keyLocal = (conversationId: string) => ["mensagens-agendadas", conversationId] as const;
const keyOfCompany = (page: number) => ["mensagens-agendadas-todos", page] as const;

/**
 * "Exibir todos": uma página de envios da empresa inteira, mas só das conversas
 * que a sessão enxerga — a régua é a RLS da conversa, no servidor.
 */
function useAppointmentsOfCompany(pageLocal: number, active: boolean) {
  return useQuery({
    queryKey: keyOfCompany(pageLocal),
    queryFn: () =>
      apiClient.get<{ data: Appointment[]; meta?: { total?: number | null; has_more?: boolean } }>(
        `/api/v1/mensagens-agendadas?limit=${SIZE_OF_PAGE}&offset=${pageLocal * SIZE_OF_PAGE}`,
      ),
    enabled: active,
    staleTime: 0,
    retry: 3,
    refetchOnWindowFocus: true,
  });
}

function useAppointments(conversationId: string) {
  return useQuery({
    queryKey: keyLocal(conversationId),
    queryFn: () =>
      apiClient.get<{ data: Appointment[] }>(
        `/api/v1/mensagens-agendadas?conversation_id=${encodeURIComponent(conversationId)}`,
      ),
    staleTime: 0,
    retry: 3,
    refetchOnWindowFocus: true,
  });
}

export function ScheduledMessagesButton({
  conversationId,
  textoInicial: textInitial,
  aberto: openLocal,
  onAbertoChange: onOpenChangeLocal,
}: {
  conversationId: string;
  textoInicial?: string;
  aberto: boolean;
  onAbertoChange: (v: boolean) => void;
}) {
  const t = useT();
  const query = useAppointments(conversationId);
  const pendingItems = (query.data?.data ?? []).filter((a) => a.status === "agendada").length;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="relative hidden shrink-0 @min-[28rem]:inline-flex"
        onClick={() => onOpenChangeLocal(true)}
        aria-label={t("Scheduled messages")}
        title={t("Scheduled messages")}
        data-testid="botao-mensagens-agendadas"
      >
        <CalendarClock className="size-5" aria-hidden />
        {pendingItems ? (
          <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">
            {pendingItems}
          </span>
        ) : null}
      </Button>
      {openLocal && (
        <MessagesScheduledDialog conversationId={conversationId} textoInicial={textInitial ?? ""} onOpenChange={onOpenChangeLocal} />
      )}
    </>
  );
}

function MessagesScheduledDialog({
  conversationId,
  textoInicial: textInitialLocal,
  onOpenChange,
}: {
  conversationId: string;
  textoInicial: string;
  onOpenChange: (v: boolean) => void;
}) {
  const t = useT();
  const tag = useLanguageTag();
  const qc = useQueryClient();
  const queryLocal = useAppointments(conversationId);
  const [report, setReport] = useState(false);
  const [editing, setEditing] = useState<Appointment | "novo" | null>(null);
  const [seeAll, setSeeAll] = useState(false);
  const [pageLocal2, setPage] = useState(0);
  const company = useAppointmentsOfCompany(pageLocal2, seeAll && !editing);
  const listOfCompany = company.data?.data ?? [];

  const all = queryLocal.data?.data ?? [];
  const pendingItemsLocal = all.filter((a) => a.status === "agendada");
  const history = all.filter((a) => a.status !== "agendada");
  const when = (iso: string) => new Date(iso).toLocaleString(tag, { dateStyle: "short", timeStyle: "short" });
  const update = () => qc.invalidateQueries({ queryKey: keyLocal(conversationId) });

  async function cancel(id: string) {
    try {
      await apiClient.delete(`/api/v1/mensagens-agendadas/${id}`);
      toast.success(t("Scheduled message canceled."));
      await update();
    } catch {
      toast.error(t("I couldn't cancel the schedule."));
    }
  }

  const titleLocal = editing
    ? editing === "novo"
      ? t("Create schedule")
      : t("Edit schedule")
    : seeAll
      ? t("Sends for all customers")
      : report
        ? t("Report")
        : t("Scheduled messages");

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{titleLocal}</DialogTitle>
        </DialogHeader>

        {editing ? (
          <FormOfAppointment
            key={editing === "novo" ? "novo" : editing.id}
            inicial={editing === "novo" ? undefined : editing}
            conversationId={conversationId}
            textoInicial={textInitialLocal}
            onCancelar={() => setEditing(null)}
            onSalvo={async () => {
              setEditing(null);
              await update();
            }}
          />
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant={seeAll ? "secondary" : "outline"}
                size="sm"
                aria-pressed={seeAll}
                onClick={() => {
                  setReport(false);
                  setPage(0);
                  setSeeAll((v) => !v);
                }}
                data-testid="agendadas-exibir-todos"
              >
                <Users className="mr-1 size-4" aria-hidden />
                {seeAll ? t("This conversation only") : t("Show all")}
              </Button>
              <Button
                type="button"
                variant={report ? "secondary" : "outline"}
                size="sm"
                aria-pressed={report}
                onClick={() => {
                  setSeeAll(false);
                  setReport((r) => !r);
                }}
              >
                <History className="mr-1 size-4" aria-hidden />
                {report ? t("Hide") : t("Report")}
              </Button>
            </div>

            {seeAll ? (
              <>
                {company.isPending ? (
                  <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
                ) : company.isError ? (
                  <p className="text-sm text-muted-foreground">{t("I couldn't load the sends.")}</p>
                ) : listOfCompany.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("No scheduled sends in the conversations you can see.")}
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {listOfCompany.map((a) => {
                      const d = scheduledMessageOutcome(a);
                      return (
                        <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{a.title || a.body}</p>
                            <p className="text-xs text-muted-foreground">
                              {labelOfContact(a.contato, t)} · {when(a.scheduled_at)}
                            </p>
                          </div>
                          <Badge variant={a.status === "agendada" ? "info" : d.tom}>
                            {a.status === "agendada" ? t("Scheduled") : labelOfOutcome(d.desfecho, t)}
                          </Badge>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    {t("Page")} {pageLocal2 + 1}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pageLocal2 === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      {t("Previous")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!company.data?.meta?.has_more}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      {t("Next")}
                    </Button>
                  </div>
                </div>
              </>
            ) : queryLocal.isPending ? (
              <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
            ) : report ? (
              history.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("No scheduled send has gone out from this conversation yet.")}</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {history.map((a) => {
                    const d = scheduledMessageOutcome(a);
                    const reasonLocal = labelOfReason(a.motivo, t);
                    return (
                      <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{a.title || a.body}</p>
                          <p className="text-xs text-muted-foreground">
                            {when(a.scheduled_at)}
                            {reasonLocal ? ` · ${reasonLocal}` : ""}
                          </p>
                        </div>
                        <Badge variant={d.tom}>{labelOfOutcome(d.desfecho, t)}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : pendingItemsLocal.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("No scheduled messages in this conversation.")}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {pendingItemsLocal.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{a.title || a.body}</p>
                      <p className="text-xs text-muted-foreground">
                        {when(a.scheduled_at)}
                        {a.se_desconectado === "cancelar" ? ` · ${t("cancels if the number is disconnected")}` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("Edit schedule")}
                      title={t("Edit schedule")}
                      onClick={() => setEditing(a)}
                    >
                      <PencilSimple size={16} weight="regular" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("Cancel scheduled message")}
                      title={t("Cancel scheduled message")}
                      onClick={() => void cancel(a.id)}
                    >
                      <Trash size={16} weight="regular" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {!report && !seeAll && (
              <div className="flex justify-end">
                <Button type="button" onClick={() => setEditing("novo")}>
                  <Plus className="mr-1 size-4" aria-hidden /> {t("Add")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function partsLocal(iso: string): { data: string; hora: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

function FormOfAppointment({
  inicial: initial,
  conversationId,
  textoInicial: textInitialLocal2,
  onCancelar: onCancel,
  onSalvo: onSaved,
}: {
  inicial?: Appointment;
  conversationId: string;
  textoInicial: string;
  onCancelar: () => void;
  onSalvo: () => Promise<void>;
}) {
  const t = useT();
  const start = initial ? partsLocal(initial.scheduled_at) : { data: "", hora: "" };
  const [titleLocal2, setTitle] = useState(initial?.title ?? "");
  const [textLocal3, setText] = useState(initial ? initial.body : textInitialLocal2);
  const [data, setData] = useState(start.data);
  const [time, setTime] = useState(start.hora);
  const [ifDisconnected, setIfDisconnected] = useState<"esperar" | "cancelar">(initial?.se_desconectado ?? "esperar");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!textLocal3.trim()) return toast.error(t("Write the message."));
    if (!data || !time) return toast.error(t("Choose the date and time."));
    const whenLocal = new Date(`${data}T${time}`);
    if (whenLocal.getTime() <= Date.now()) return toast.error(t("Choose a time in the future."));

    setSaving(true);
    const bodyLocal = {
      title: titleLocal2.trim() || null,
      body: textLocal3,
      scheduled_at: whenLocal.toISOString(),
      se_desconectado: ifDisconnected,
    };
    try {
      if (initial) {
        await apiClient.patch(`/api/v1/mensagens-agendadas/${initial.id}`, bodyLocal);
        toast.success(t("Schedule updated."));
      } else {
        await apiClient.post("/api/v1/mensagens-agendadas", { ...bodyLocal, conversation_id: conversationId });
        toast.success(t("Message scheduled."));
      }
      await onSaved();
    } catch {
      toast.error(initial ? t("I couldn't save the edit. Check the fields.") : t("I couldn't create the schedule. Check the fields."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Label htmlFor="ag-titulo">{t("Title (optional)")}</Label>
        <Input id="ag-titulo" value={titleLocal2} onChange={(e) => setTitle(e.target.value)} placeholder={t("Enter the title here")} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="ag-texto">{t("Message")}</Label>
        <Textarea id="ag-texto" value={textLocal3} onChange={(e) => setText(e.target.value)} placeholder={t("Enter your message")} rows={4} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="ag-data">{t("Date")}</Label>
          <Input id="ag-data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ag-hora">{t("Time")}</Label>
          <Input id="ag-hora" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="ag-desconectado">{t("If WhatsApp is disconnected at that time")}</Label>
        <select
          id="ag-desconectado"
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={ifDisconnected}
          onChange={(e) => setIfDisconnected(e.target.value === "cancelar" ? "cancelar" : "esperar")}
        >
          <option value="esperar">{t("Wait for reconnection and send")}</option>
          <option value="cancelar">{t("Cancel this send")}</option>
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          <X className="mr-1 size-4" aria-hidden /> {t("Cancel")}
        </Button>
        <Button type="button" onClick={() => void save()} disabled={saving}>
          {saving ? t("Saving…") : initial ? t("Save") : t("Create")}
        </Button>
      </div>
    </div>
  );
}
