"use client";
/**
 * APPOINTMENT ALERT — enable the alert, choose a destination, and verify
 * delivery by sending a test.
 */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useAvisoDeAgendamento,
  useGruposDaConexao,
  useSalvarAvisoDeAgendamento,
  useTestarAvisoDeAgendamento,
} from "@/hooks/agenda/useAvisoDeAgendamento";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { useT } from "@/hooks/i18n/useT";
import {
  SEM_GRUPO,
  conexaoQueEnviaDoRascunho,
  mudarRascunhoDoAviso,
  numeroPareceDeForaDoBrasil,
  oQueFaltaParaLigar,
  type RascunhoDoAvisoDeAgendamento,
} from "@/lib/agenda/rascunho-do-aviso-de-agendamento";
import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";
import {
  FRASE_DO_STATUS_DE_AGENDAMENTO,
  type StatusDaEntregaDeAgendamento,
} from "@/lib/agenda/vocabulario-do-aviso-de-agendamento";
import { ApiError } from "@/lib/api/types";
import { normalizarTelefoneDeAviso, telefoneDeAvisoValido } from "@/lib/escalacao/estado-do-aviso";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import { CheckCircle, PaperPlaneTilt, WarningOctagon } from "@/lib/ui/icons";

const SEND_INTERVAL_MESSAGE =
  "This number sent a message just now. WhatsApp requires an interval between them — try again in a few seconds.";

const EVENT_TITLES: Record<string, string> = {
  "appointment.created": "New appointment",
  "appointment.rescheduled": "Rescheduled",
  "appointment.cancelled": "Canceled",
};

/** Title for a delivery in the list. The pre-appointment reminder (9326) has no event. */
function deliveryTitle(deliveryType: string, event: string | null): string {
  if (deliveryType === "resumo") return "Day summary";
  if (deliveryType === "lembrete") return "Reminder before the appointment";
  return EVENT_TITLES[event ?? ""] ?? "Alert";
}

type Draft = RascunhoDoAvisoDeAgendamento;

function draftFromState(state: EstadoDaTelaDoAvisoDeAgendamento): Draft {
  if (!state.config) {
    return {
      usaNumeroDoCaso: state.aviso_de_caso !== null,
      canal: "",
      telefone: "",
      grupo: SEM_GRUPO,
      ligado: false,
      lembrarAntes: false,
    };
  }
  return {
    usaNumeroDoCaso: state.config.usa_numero_do_aviso_de_caso,
    canal: state.config.channel_session_id ?? "",
    telefone: state.config.telefone ?? "",
    grupo: state.config.grupo ?? SEM_GRUPO,
    ligado: state.config.ligado,
    lembrarAntes: state.config.lembrar_antes === true,
  };
}

export function AvisoDeAgendamento() {
  const t = useT();
  const { data: state, isLoading, error } = useAvisoDeAgendamento();

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (error || !state) {
    return (
      <Card className="flex items-start gap-3 p-4">
        <WarningOctagon className="mt-0.5 h-5 w-5 shrink-0 text-destructive" weight="duotone" />
        <p className="text-sm">
          {t(
            "Couldn't open this screen right now. Refresh the page; if it keeps happening, let whoever installed the system know.",
          )}
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <AlertForm key={state.config?.atualizado_em ?? "sem-configuracao"} estado={state} />
      <p className="text-xs text-muted-foreground">
        {t(
          "From 10 p.m. to 7 a.m. no alerts go out, so nobody gets woken up: whatever is booked during that time appears in the 7 a.m. summary. The time is the company's.",
        )}
      </p>
      <AlertDeliveries estado={state} />
    </div>
  );
}

function AlertForm({ estado: state }: { estado: EstadoDaTelaDoAvisoDeAgendamento }) {
  const t = useT();
  const saveMutation = useSalvarAvisoDeAgendamento();
  const testMutation = useTestarAvisoDeAgendamento();
  const examplePhone = useTelefoneExemplo();
  const [draft, setDraft] = useState<Draft>(() => draftFromState(state));
  const [contactConfirmation, setContactConfirmation] = useState<string | null>(null);

  const eligibleConnections = state.conexoes.filter((c) => c.aceitaMensagemLivre);
  const hasCaseAlert = state.aviso_de_caso !== null;
  const usesCaseAlert = draft.usaNumeroDoCaso && hasCaseAlert;
  const phoneValid = telefoneDeAvisoValido(draft.telefone);
  const missingRequirement = oQueFaltaParaLigar({
    usaNumeroDoCaso: usesCaseAlert,
    conexaoOferecida: eligibleConnections.some((c) => c.id === draft.canal),
    telefoneOk: phoneValid,
  });
  const destinationValid = missingRequirement === null;
  const canSave = destinationValid && !saveMutation.isPending;
  const hasSavedConfig = state.config !== null;
  const caseAlertConnection = state.conexoes.find((c) => c.id === state.aviso_de_caso?.channel_session_id);
  const sendingConnection = conexaoQueEnviaDoRascunho(draft, state.aviso_de_caso);
  const groups = useGruposDaConexao(sendingConnection);
  // Changing the sending connection clears the group, which belonged to the previous connection (R1, issue #1).
  const updateDraft = (change: Partial<Draft>) =>
    setDraft((r) => mudarRascunhoDoAviso(r, change, state.aviso_de_caso));

  async function saveAlert(confirmContact: boolean) {
    try {
      await saveMutation.mutateAsync({
        usa_numero_do_aviso_de_caso: usesCaseAlert,
        ...(usesCaseAlert ? {} : { channel_session_id: draft.canal, telefone: draft.telefone }),
        grupo: draft.grupo === SEM_GRUPO ? null : draft.grupo,
        ligado: draft.ligado,
        lembrar_antes: draft.ligado ? draft.lembrarAntes === true : false,
        ...(confirmContact ? { confirma_contato: true } : {}),
      });
      setContactConfirmation(null);
      toast.success(t("Alert saved."));
    } catch (error) {
      if (error instanceof ApiError && error.code === "aviso_numero_de_cliente") {
        setContactConfirmation(error.message);
        return;
      }
      toast.error(error instanceof ApiError ? error.message : t("Couldn't save the alert. Try again."));
    }
  }

  const reasonMessage = (code: string | undefined) =>
    code === "espacamento"
      ? t(SEND_INTERVAL_MESSAGE)
      : code && code in FRASE_DO_ERRO_DO_AVISO
        ? t(FRASE_DO_ERRO_DO_AVISO[code as keyof typeof FRASE_DO_ERRO_DO_AVISO])
        : t("The test alert didn't go out.");

  async function sendTestAlert() {
    try {
      const r = await testMutation.mutateAsync();
      if (r.enviado) {
        toast.success(
          r.grupo?.enviado
            ? t("Test alert sent to the number and the group. Check WhatsApp.")
            : t("Test alert sent. Check the WhatsApp for that number."),
        );
      } else {
        toast.error(reasonMessage(r.codigo));
        if (r.grupo?.enviado) toast.success(t("Test alert sent to the group. Check WhatsApp."));
      }
      if (r.grupo && !r.grupo.enviado) {
        toast.error(`${t("The test didn't reach the group.")} ${reasonMessage(r.grupo.codigo)}`);
      }
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : t("Couldn't send the test right now."));
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="usa-numero-do-caso"
          checked={usesCaseAlert}
          disabled={!hasCaseAlert || saveMutation.isPending}
          onCheckedChange={(v) => updateDraft({ usaNumeroDoCaso: v })}
          aria-label={t("Use the same number as the case alert")}
        />
        <div className="space-y-1">
          <Label htmlFor="usa-numero-do-caso" className="text-sm font-medium">
            {t("Use the same number as the case alert")}
          </Label>
          <p className="text-xs text-muted-foreground" data-testid="numero-do-caso">
            {hasCaseAlert
              ? `${t("Alerts go to")} ${state.aviso_de_caso?.destino_mascarado}${
                  caseAlertConnection ? `, ${t("sent by")} ${caseAlertConnection.nome}` : ""
                }. ${t("If you change that number in the case alert, these alerts follow it.")}`
              : t("The case alert doesn't have a number yet. Choose below a number just for the calendar.")}
          </p>
        </div>
      </div>

      {!usesCaseAlert ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="conexao">{t("Connection that sends alerts")}</Label>
            <Select
              value={draft.canal}
              onValueChange={(v) => updateDraft({ canal: v })}
              disabled={eligibleConnections.length === 0}
            >
              <SelectTrigger id="conexao" className="w-full sm:w-96">
                <SelectValue placeholder={t("Choose a connected number")} />
              </SelectTrigger>
              <SelectContent>
                {eligibleConnections.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {eligibleConnections.length === 0
                ? t("No connected number can send these alerts. Connect a WhatsApp in Connections.")
                : t("Only numbers that can send a message at any time appear here.")}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="telefone">{t("Number that receives alerts")}</Label>
            <Input
              id="telefone"
              inputMode="tel"
              className="w-full sm:w-72"
              placeholder={examplePhone}
              value={draft.telefone}
              onChange={(e) => setDraft((r) => ({ ...r, telefone: normalizarTelefoneDeAviso(e.target.value) }))}
              aria-invalid={draft.telefone !== "" && !phoneValid}
            />
            <p className="text-xs text-muted-foreground">
              {t("Start with the country code. A cell phone number in Brazil looks like this: +55, area code, and the number.")}
            </p>
            {draft.telefone !== "" && !phoneValid ? (
              <p className="text-xs text-destructive" data-testid="telefone-invalido">
                {t("This number isn't complete yet.")}
              </p>
            ) : null}
            {numeroPareceDeForaDoBrasil(draft.telefone, examplePhone) ? (
              <p className="text-xs text-warning-fg" data-testid="telefone-fora-do-brasil">
                {t("That number doesn't start with +55. Is it from outside Brazil? If so, go ahead; if not, start with +55 and the area code.")}
              </p>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="grupo">{t("WhatsApp group that also receives the alerts")}</Label>
        <Select
          value={draft.grupo}
          onValueChange={(v) => setDraft((r) => ({ ...r, grupo: v }))}
          disabled={!sendingConnection || groups.isLoading}
        >
          <SelectTrigger id="grupo" className="w-full sm:w-96" data-testid="grupo-do-aviso">
            <SelectValue placeholder={t("No group")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SEM_GRUPO}>{t("No group")}</SelectItem>
            {(groups.data ?? [])
              .filter((g) => g.presente || g.chatId === draft.grupo)
              .map((g) => (
                <SelectItem key={g.chatId} value={g.chatId}>
                  {g.subject ?? g.chatId}
                </SelectItem>
              ))}
            {draft.grupo !== SEM_GRUPO &&
            draft.grupo === state.config?.grupo &&
            !groups.data?.some((g) => g.chatId === draft.grupo) ? (
              <SelectItem value={draft.grupo}>{t("Group saved")}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {groups.isError
            ? t("We couldn't list this connection's groups right now. Check that it's connected.")
            : t("Optional. The team sees the same alerts and the 7 a.m. summary in the group, without anyone forwarding them.")}
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="ligado"
          checked={draft.ligado}
          disabled={!destinationValid}
          onCheckedChange={(v) => setDraft((r) => ({ ...r, ligado: v }))}
          aria-label={t("Receive appointment alerts on WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="ligado" className="text-sm font-medium">
            {t("Receive appointment alerts on WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "It includes the customer's first name, the service, the day and time, who's serving and where it came from: AI, team or Google Calendar.",
            )}
          </p>
          {missingRequirement ? (
            <p className="text-xs text-warning-fg" data-testid="o-que-falta-para-ligar">
              {missingRequirement === "conexao_e_numero"
                ? t("To turn it on, choose the connection that sends and fill in the number that receives the alerts.")
                : missingRequirement === "conexao"
                  ? t("To turn it on, choose the connection that sends the alerts.")
                  : t("To turn it on, fill in the full number that receives the alerts.")}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3" data-testid="lembrar-antes-do-horario">
        <Switch
          id="lembrar-antes"
          checked={draft.ligado && draft.lembrarAntes === true}
          disabled={!draft.ligado}
          onCheckedChange={(v) => setDraft((r) => ({ ...r, lembrarAntes: v }))}
          aria-label={t("Also remind me before each appointment")}
        />
        <div className="space-y-1">
          <Label htmlFor="lembrar-antes" className="text-sm font-medium">
            {t("Also remind me before each appointment")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "At the same times as the customer reminder, set in each appointment type (for example, 1 day and 1 hour before). If the meeting is on Google Meet, the link goes along.",
            )}
          </p>
          {!draft.ligado ? (
            <p className="text-xs text-muted-foreground">{t("Turn on the appointment alerts above to use this option.")}</p>
          ) : null}
        </div>
      </div>

      {contactConfirmation ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
          data-testid="confirmar-numero-de-cliente"
        >
          <p className="text-sm font-medium">{contactConfirmation}</p>
          <p className="text-xs text-muted-foreground">
            {t("This number becomes team-only: whatever it sends will no longer turn into a conversation.")}
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" size="sm" onClick={() => void saveAlert(true)}>
              {t("Use anyway")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setContactConfirmation(null)}>
              {t("Choose another number")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void saveAlert(false)} disabled={!canSave}>
          {saveMutation.isPending ? t("Saving…") : t("Save")}
        </Button>
        <Button variant="outline" onClick={() => void sendTestAlert()} disabled={!hasSavedConfig || testMutation.isPending}>
          <PaperPlaneTilt className="mr-2 h-4 w-4" />
          {testMutation.isPending ? t("Sending…") : t("Send test")}
        </Button>
        {testMutation.data?.enviado || testMutation.data?.grupo?.enviado ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="teste-enviado-para">
            <CheckCircle className="h-4 w-4" weight="duotone" />
            {[
              testMutation.data.enviado ? `${t("Sent to")} ${testMutation.data.destinoMascarado ?? ""}` : null,
              testMutation.data.grupo?.enviado
                ? `${testMutation.data.enviado ? t("and to the group") : t("Sent to the group")} ${
                    groups.data?.find((g) => g.chatId === state.config?.grupo)?.subject ?? ""
                  }`
                : null,
            ]
              .filter(Boolean)
              .join(" ")
              .trim()}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("The test sends a real message and counts toward that number's daily limit. Save before testing.")}
      </p>
    </Card>
  );
}

/** Use the organization's time zone; fall back to the browser's if it is invalid. */
function formatDateTime(instant: Date, timeZone: string): string {
  try {
    return instant.toLocaleString(undefined, { timeZone: timeZone, dateStyle: "short", timeStyle: "short" });
  } catch {
    return instant.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
  }
}

function AlertDeliveries({ estado: state }: { estado: EstadoDaTelaDoAvisoDeAgendamento }) {
  const t = useT();
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="entregas-do-aviso-de-agendamento">
      <h2 className="text-sm font-semibold">{t("Latest alerts")}</h2>
      {state.entregas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("No alerts yet. When an appointment is booked with the alert on, it shows up here.")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {state.entregas.map((e) => {
            const timestamp = new Date(e.enviado_em ?? e.created_at);
            const title =
              t(deliveryTitle(e.tipo, e.evento));
            const status = t(FRASE_DO_STATUS_DE_AGENDAMENTO[e.status as StatusDaEntregaDeAgendamento] ?? "Alert");
            const error =
              e.erro_codigo && e.erro_codigo in FRASE_DO_ERRO_DO_AVISO
                ? t(FRASE_DO_ERRO_DO_AVISO[e.erro_codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO])
                : null;
            return (
              <li key={e.id} className="flex flex-col gap-0.5 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{title}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(timestamp, state.fuso)}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {status}
                  {e.destino_mascarado ? ` · ${e.destino_mascarado}` : ""}
                </span>
                {error ? <span className="text-xs text-destructive">{error}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
