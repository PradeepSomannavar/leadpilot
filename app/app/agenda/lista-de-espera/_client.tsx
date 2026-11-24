"use client";
/** The waitlist: organization deadlines, enrollment, and responses to offers. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

type Config = {
  ativa: boolean;
  prazo_maximo_minutos: number;
  margem_antes_minutos: number;
  prazo_minimo_minutos: number;
};

type Enrollment = {
  id: string;
  contato: string | null;
  servico: string | null;
  status: "waiting" | "offered";
  urgencia: number;
  oferta_expira_em: string | null;
};

type WaitlistState = { config: Config | null; fila: Enrollment[] };
type EventType = { id: string; name: string };
type Contact = { id: string; name: string | null; display_name: string | null; phone_number: string | null };

const QUERY_KEY = ["agenda", "lista-de-espera"];
const DEADLINE_FIELDS = ["prazo_maximo_minutos", "margem_antes_minutos", "prazo_minimo_minutos"] as const;

function DeadlineSettings({ config }: { config: Config | null }) {
  const t = useT();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(config?.ativa ?? false);
  const [deadlines, setDeadlines] = useState<Record<string, string>>({
    prazo_maximo_minutos: config ? String(config.prazo_maximo_minutos) : "",
    margem_antes_minutos: config ? String(config.margem_antes_minutos) : "",
    prazo_minimo_minutos: config ? String(config.prazo_minimo_minutos) : "",
  });
  const missingDeadline = DEADLINE_FIELDS.some((field) => deadlines[field] === "");
  const labels = {
    prazo_maximo_minutos: t("Maximum offer deadline (minutes)"),
    margem_antes_minutos: t("Buffer before the time slot (minutes)"),
    prazo_minimo_minutos: t("Minimum lead time to offer (minutes)"),
  };

  const saveSettings = useMutation({
    mutationFn: () =>
      apiClient.patch("/api/v1/agenda/lista-de-espera", {
        ativa: enabled,
        prazo_maximo_minutos: Number(deadlines.prazo_maximo_minutos),
        margem_antes_minutos: Number(deadlines.margem_antes_minutos),
        prazo_minimo_minutos: Number(deadlines.prazo_minimo_minutos),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
    onError: (error) => showApiError(error),
  });

  return (
    <section className="max-w-xl space-y-3 rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">{t("This organization's deadlines")}</h2>
      <p className="text-sm text-text-muted">
        {t("There's no default value. The waitlist only turns on after you choose all three.")}
      </p>
      {DEADLINE_FIELDS.map((field) => (
        <div key={field} className="space-y-1">
          <Label htmlFor={field}>{labels[field]}</Label>
          <Input
            id={field}
            type="number"
            min={0}
            max={1440}
            value={deadlines[field]}
            onChange={(e) => setDeadlines({ ...deadlines, [field]: e.target.value })}
          />
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Switch id="lista_de_espera_ativa" checked={enabled} onCheckedChange={setEnabled} disabled={missingDeadline} />
        <Label htmlFor="lista_de_espera_ativa">{t("Turn on the waitlist in this organization")}</Label>
      </div>
      <Button onClick={() => saveSettings.mutate()} disabled={missingDeadline || saveSettings.isPending}>
        {saveSettings.isPending ? t("Saving…") : t("Save")}
      </Button>
    </section>
  );
}

function NewEnrollment() {
  const t = useT();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [contactId, setContactId] = useState("");
  const [eventTypeId, setEventTypeId] = useState("");
  const [consent, setConsent] = useState(false);

  const { data: eventTypes } = useQuery({
    queryKey: ["agenda", "tipos"],
    queryFn: async () => (await apiClient.get<{ data: EventType[] }>("/api/v1/agenda/tipos")).data,
  });
  const { data: contacts } = useQuery({
    queryKey: ["contatos", "lista-de-espera", search],
    enabled: search.trim().length >= 2,
    queryFn: async () =>
      (await apiClient.get<{ data: Contact[] }>(`/api/v1/contacts?search=${encodeURIComponent(search.trim())}&limit=8`)).data,
  });

  const enroll = useMutation({
    mutationFn: () =>
      apiClient.post("/api/v1/agenda/lista-de-espera", {
        contact_id: contactId,
        event_type_id: eventTypeId,
        consentimento: true,
      }),
    onSuccess: () => {
      setSearch("");
      setContactId("");
      setConsent(false);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => showApiError(error),
  });

  return (
    <section className="max-w-xl space-y-3 rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">{t("Add to the list")}</h2>
      <div className="space-y-1">
        <Label htmlFor="espera_busca">{t("Contact")}</Label>
        <Input id="espera_busca" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Name or phone")} />
        {(contacts ?? []).length > 0 ? (
          <select
            aria-label={t("Contact")}
            className="min-h-11 w-full rounded-md border border-border bg-background px-2 text-sm"
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
          >
            <option value="">{t("Choose the contact")}</option>
            {(contacts ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {nomeDoContato(c) ?? c.phone_number ?? t("Contact")}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="space-y-1">
        <Label htmlFor="espera_tipo">{t("Support")}</Label>
        <select
          id="espera_tipo"
          className="min-h-11 w-full rounded-md border border-border bg-background px-2 text-sm"
          value={eventTypeId}
          onChange={(e) => setEventTypeId(e.target.value)}
        >
          <option value="">{t("Choose the service")}</option>
          {(eventTypes ?? []).map((eventType) => (
            <option key={eventType.id} value={eventType.id}>{eventType.name}</option>
          ))}
        </select>
      </div>
      <div className="flex items-start gap-2">
        <input
          id="espera_consentimento"
          type="checkbox"
          className="mt-1 size-4"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <Label htmlFor="espera_consentimento">{t("The person agreed to be notified when a spot opens")}</Label>
      </div>
      <Button
        onClick={() => enroll.mutate()}
        disabled={!contactId || !eventTypeId || !consent || enroll.isPending}
      >
        {t("Enroll")}
      </Button>
    </section>
  );
}

export function ListaDeEspera({ podeConfigurar: canConfigure, podeOperar: canOperate }: { podeConfigurar: boolean; podeOperar: boolean }) {
  const t = useT();
  const localeTag = useTagDeIdioma();
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await apiClient.get<{ data: WaitlistState }>("/api/v1/agenda/lista-de-espera")).data,
  });

  const respond = useMutation({
    mutationFn: ({ id, acao: action }: { id: string; acao: "aceitar" | "recusar" | "sair" }) =>
      apiClient.post(`/api/v1/agenda/lista-de-espera/${id}`, { acao: action }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: QUERY_KEY }),
    onError: (error) => showApiError(error),
  });

  if (isLoading || !data) return <p className="text-sm text-text-muted">{t("Loading…")}</p>;

  return (
    <div className="flex flex-col gap-4">
      {canConfigure ? <DeadlineSettings key={JSON.stringify(data.config)} config={data.config} /> : null}
      {data.config?.ativa ? (
        <>
          {canOperate ? <NewEnrollment /> : null}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">{t("Queue")}</h2>
            {data.fila.length === 0 ? (
              <p className="text-sm text-text-muted">{t("Nobody in the queue.")}</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {data.fila.map((enrollment) => (
                  <li key={enrollment.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{enrollment.contato ?? t("Contact")}</p>
                      <p className="text-sm text-text-muted">
                        {enrollment.servico ?? t("Support")}
                        {enrollment.status === "offered" && enrollment.oferta_expira_em
                          ? ` · ${t("Offer until")} ${new Date(enrollment.oferta_expira_em).toLocaleTimeString(localeTag, { hour: "2-digit", minute: "2-digit" })}`
                          : ""}
                      </p>
                    </div>
                    {canOperate ? (
                      <div className="flex flex-wrap gap-2">
                        {enrollment.status === "offered" ? (
                          <>
                            <Button size="sm" onClick={() => respond.mutate({ id: enrollment.id, acao: "aceitar" })}>
                              {t("Accepted")}
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => respond.mutate({ id: enrollment.id, acao: "recusar" })}>
                              {t("Declined")}
                            </Button>
                          </>
                        ) : null}
                        <Button size="sm" variant="ghost" onClick={() => respond.mutate({ id: enrollment.id, acao: "sair" })}>
                          {t("Remove from the queue")}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
