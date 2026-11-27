"use client";
/**
 * "WHATSAPP ALERT"—the screen to enable the feature, verify it works, and
 * explain when it will NOT be sent.
 */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { usePaisDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import {
  useAvisoDeCaso,
  useRemoverAvisoDeCaso,
  useSalvarAvisoDeCaso,
  useTestarAvisoDeCaso,
  type EstadoDoAviso,
} from "@/hooks/ai/useAvisoDeCaso";
import { ApiError } from "@/lib/api/types";
import {
  conexaoServeParaAviso,
  normalizarTelefoneDeAviso,
  telefoneDeAvisoValido,
  type ConexaoParaAviso,
  type MembroDoAvisoNaTela,
} from "@/lib/escalacao/estado-do-aviso";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import { CheckCircle, PaperPlaneTilt, WarningOctagon } from "@/lib/ui/icons";

import { AlertasDoAviso } from "./AlertasDoAviso";
import { EntregasDoAviso } from "./EntregasDoAviso";

/** The two test refusals that are NOT delivery error codes. */
const FRASE_EXTRA_DO_TESTE = {
  espacamento:
    "This number sent a message just now. WhatsApp requires an interval between them — try again in a few seconds.",
} as const;

const EMPTY_DRAFT = {
  canal: "",
  telefone: "",
  rotulo: "",
  ligado: false,
  respostaWhatsappHabilitada: false,
  /** How to choose the recipient (#3803). `fixo` preserves the existing behavior. */
  destinoModo: "fixo" as "fixo" | "responsavel",
  /** `user_id` → draft WhatsApp number. Missing means "unchanged." */
  whatsapps: {} as Record<string, string>,
  /** Approved template used to send alerts through template-only connections. */
  modelo: "",
};
type Draft = typeof EMPTY_DRAFT;

function draftFromState(state: EstadoDoAviso | undefined): Draft {
  /** Always load team numbers, whether or not saved configuration exists. */
  const whatsapps = draftWhatsapps(state);
  if (!state?.config) return { ...EMPTY_DRAFT, whatsapps };
  return {
    canal: state.config.channel_session_id ?? "",
    telefone: state.config.telefone,
    rotulo: state.config.rotulo ?? "",
    ligado: state.config.ligado,
    respostaWhatsappHabilitada: state.config.resposta_whatsapp_habilitada,
    destinoModo: state.config.destino_modo ?? "fixo",
    whatsapps,
    modelo: state.config.modelo_id ?? "",
  };
}

/**
 * Draft team numbers come from saved values, not the screen. People without a
 * saved number appear with an empty field; saving without entering a value ...
 */
function draftWhatsapps(state: EstadoDoAviso | undefined): Record<string, string> {
  const byUserId: Record<string, string> = {};
  // `?? []`: cached state from before this version may not have `equipe`.
  // Do not let an old JS bundle in someone's browser break the screen.
  for (const member of state?.equipe ?? []) byUserId[member.user_id] = member.whatsapp ?? "";
  return byUserId;
}

/** Team-number data sent to the database. */
function draftAssignees(
  team: MembroDoAvisoNaTela[],
  whatsapps: Record<string, string>,
): Array<{ user_id: string; whatsapp?: string | null }> {
  return team
    .filter((member) => Object.prototype.hasOwnProperty.call(whatsapps, member.user_id))
    .map((member) => {
      const bruto = (whatsapps[member.user_id] ?? "").trim();
      return {
        user_id: member.user_id,
        whatsapp: bruto === "" ? null : normalizarTelefoneDeAviso(bruto),
      };
    });
}

/**
 * Template selected when the connection changes: choose it automatically
 * only when there is exactly one option, saving a click without making a
 * decision for the operator. ...
 */
function templateOnConnectionChange(connection: ConexaoParaAviso | undefined): string {
  if (!connection || connection.aceitaMensagemLivre) return "";
  const templates = connection.modelos ?? [];
  return templates.length === 1 ? templates[0]!.id : "";
}

export function AvisoNoWhatsApp() {
  const t = useT();
  const { data: state, isLoading, error } = useAvisoDeCaso();

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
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
      <AlertasDoAviso avisos={state.avisos} />

      {/* ⚠️ Use `key`, not `useEffect`: this is a CONTROLLED form, and filling
          it from an effect causes cascading `setState` (correctly flagged by
          ESLint). The key initializes it from server data and remounts it
          after the server confirms a save—the exact moment to discard the
          draft. Until then, refetches never overwrite what the operator is
          typing. */}
      <AlertForm key={state.config?.atualizado_em ?? "sem-configuracao"} estado={state} />

      {/* Review item F1: explain when an alert is and is NOT sent. Without this,
          the team may think alerts stopped when a customer replies and lose
          trust in incoming alerts. Since migration 9240, a customer reply
          triggers an alert; it is suppressed if the case is stale. */}
      <p className="text-xs text-muted-foreground">
        {t(
          "The alert goes out when the assistant opens the case and again when it records the client's reply to what the team asked. If the conversation was reopened or the next step changed in the meantime, this second alert doesn't go out: the case goes back to waiting for you and follow-up continues in the Notification center.",
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          "On handoffs to human support, there's one alert attempt per episode, without a conversation summary. After automatic support resumes, a new handoff can trigger another alert. Check the result in the Alert center; reply to the customer through the CRM.",
        )}
      </p>

      <EntregasDoAviso entregas={state.entregas} laco={state.laco} />
    </div>
  );
}

/**
 * The form is mounted only when state is available and reset by `key` after
 * every confirmed save. See the comment on the key above.
 */
function AlertForm({ estado: state }: { estado: EstadoDoAviso }) {
  const t = useT();
  const examplePhone = useTelefoneExemplo();
  const isBrazil = perfilDoPais(usePaisDaOrgAtiva()).codigo === "BR";
  const save = useSalvarAvisoDeCaso();
  const test = useTestarAvisoDeCaso();
  const remove = useRemoverAvisoDeCaso();

  const [draft, setDraft] = useState<Draft>(() => draftFromState(state));
  /** Whether the number belongs to an existing customer. `null` means unasked. */
  const [confirmContact, setConfirmContact] = useState<string | null>(null);
  /** Removal confirmation, separate from `confirmarContato`. */
  const [confirmRemoval, setConfirmRemoval] = useState(false);

  // Keep the SAVED connection in the list even if it no longer qualifies
  // (its template has returned to review).
  const savedConnection = state.config?.channel_session_id ?? null;
  const availableConnections = state.conexoes.filter((c) => conexaoServeParaAviso(c) || c.id === savedConnection);
  const phoneValid = telefoneDeAvisoValido(draft.telefone);
  /**
   * Team numbers: empty values are ACCEPTED (the person did not configure one,
   * so routing falls through to the next option).
   */
  const teamNumbersValid = Object.values(draft.whatsapps).every(
    (n) => n.trim() === "" || telefoneDeAvisoValido(n),
  );
  const team = state.equipe ?? [];
  /**
   * Loading team numbers FAILED: `equipe` is empty due to an error, not because
   * there are no people (the server reports this via `equipe_indisponivel`).
   */
  const teamUnavailable = state.equipe_indisponivel === true;
  const saveBlockedByTeam = teamUnavailable && draft.destinoModo === "responsavel";
  const withNumber = team.filter((m) => (draft.whatsapps[m.user_id] ?? "").trim() !== "").length;
  const selectedConnection = availableConnections.find((c) => c.id === draft.canal);
  /** The selected connection only sends templates, so alerts require one (migration 9094). */
  const requiresTemplate = selectedConnection !== undefined && !selectedConnection.aceitaMensagemLivre;
  const connectionTemplates = requiresTemplate ? (selectedConnection.modelos ?? []) : [];
  const selectedTemplate = connectionTemplates.find((m) => m.id === draft.modelo);
  const templateValid = !requiresTemplate || selectedTemplate !== undefined;
  const canSave =
    draft.canal !== "" &&
    phoneValid &&
    teamNumbersValid &&
    templateValid &&
    !saveBlockedByTeam &&
    !save.isPending;
  /**
   * The switch state, and why it is neither just `estado.pode_ligar` nor an
   * `||` with the draft.
   */
  const missingPublicAddress = state.avisos.some((a) => a.codigo === "sem_endereco_publico");
  const connectionAvailable = selectedConnection !== undefined && templateValid;
  const canEnable = !missingPublicAddress && connectionAvailable && phoneValid;
  const alreadySaved = Boolean(state.config?.channel_session_id);

  async function submit(confirm: boolean) {
    try {
      await save.mutateAsync({
        channel_session_id: draft.canal,
        telefone: draft.telefone,
        rotulo: draft.rotulo.trim() === "" ? null : draft.rotulo.trim(),
        ligado: draft.ligado,
        resposta_whatsapp_habilitada: draft.respostaWhatsappHabilitada,
        destino_modo: draft.destinoModo,
        // Only include displayed members: omit `whatsapp` for members outside
        // the draft (the database leaves it unchanged); displayed empty
        // values are sent as ...
        responsaveis: draftAssignees(team, draft.whatsapps),
        // Always send this, including `null`, to clear a previous template
        // when switching to a free-text connection.
        modelo_id: requiresTemplate ? draft.modelo : null,
        ...(confirm ? { confirma_contato: true } : {}),
      });
      setConfirmContact(null);
      toast.success(t("Alert saved."));
    } catch (error) {
      if (error instanceof ApiError && error.code === "aviso_numero_de_cliente") {
        setConfirmContact(error.message);
        return;
      }
      toast.error(
        error instanceof ApiError
          ? error.message
          : t("Couldn't save the alert. Try again."),
      );
    }
  }

  async function sendTest() {
    try {
      const r = await test.mutateAsync();
      if (r.enviado) {
        toast.success(t("Test alert sent. Check the WhatsApp for that number."));
        return;
      }
      const codigo = r.codigo;
      const frase =
        codigo && codigo in FRASE_EXTRA_DO_TESTE
          ? FRASE_EXTRA_DO_TESTE[codigo as keyof typeof FRASE_EXTRA_DO_TESTE]
          : codigo && codigo in FRASE_DO_ERRO_DO_AVISO
            ? FRASE_DO_ERRO_DO_AVISO[codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO]
            : null;
      toast.error(frase ? t(frase) : t("The test alert didn't go out."));
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("Couldn't send the test right now."),
      );
    }
  }

  async function removeRecipient() {
    try {
      await remove.mutateAsync();
      setConfirmRemoval(false);
      toast.success(t("Recipient removed."));
    } catch (error) {
      toast.error(
        error instanceof ApiError
          ? error.message
          : t("We couldn't remove the recipient. Try again."),
      );
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="conexao">{t("Connection that sends alerts")}</Label>
        <Select
          value={draft.canal}
          onValueChange={(v) =>
            setDraft((r) => ({
              ...r,
              canal: v,
              modelo: templateOnConnectionChange(availableConnections.find((c) => c.id === v)),
            }))
          }
          disabled={availableConnections.length === 0}
        >
          <SelectTrigger id="conexao" className="w-full sm:w-96">
            <SelectValue placeholder={t("Choose a connected number")} />
          </SelectTrigger>
          <SelectContent>
            {availableConnections.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.aceitaMensagemLivre ? c.nome : `${c.nome} · ${t("approved templates only")}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(
            "Listed here are the numbers that can send a message at any time and the official numbers that already have an approved template with one variable.",
          )}
        </p>
      </div>

      {requiresTemplate ? (
        <div className="flex flex-col gap-1.5" data-testid="bloco-do-modelo">
          <Label htmlFor="modelo">{t("Approved template that carries the alert")}</Label>
          <Select
            value={draft.modelo}
            onValueChange={(v) => setDraft((r) => ({ ...r, modelo: v }))}
          >
            <SelectTrigger id="modelo" className="w-full sm:w-96">
              <SelectValue placeholder={t("Choose an approved template")} />
            </SelectTrigger>
            <SelectContent>
              {connectionTemplates.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {`${m.nome} · ${m.idioma}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {connectionTemplates.length === 0 ? (
            <p className="text-xs text-destructive" data-testid="conexao-sem-modelo">
              {t(
                "This connection has no approved template with one variable. Create one in the number's templates tab, under Connections, or choose another connection.",
              )}
            </p>
          ) : null}
          {selectedTemplate ? (
            <p
              className="whitespace-pre-line rounded-md border bg-muted/40 p-2 text-xs"
              data-testid="previa-do-modelo"
            >
              {selectedTemplate.corpo}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t(
              "Outside the 24-hour window this number only sends approved templates. The alert goes inside it, on a single line, in place of the variable. Each alert is a message charged by the official number's platform.",
            )}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="telefone">{t("Number that receives alerts")}</Label>
        <Input
          id="telefone"
          inputMode="tel"
          className="w-full sm:w-72"
          placeholder={examplePhone}
          value={draft.telefone}
          onChange={(e) =>
            setDraft((r) => ({ ...r, telefone: normalizarTelefoneDeAviso(e.target.value) }))
          }
          aria-invalid={draft.telefone !== "" && !phoneValid}
        />
        <p className="text-xs text-muted-foreground">
          {/* Use the Brazil-specific explanation in Brazil; elsewhere, use
              the organization's country-specific example. */}
          {isBrazil
            ? t("Start with the country code. A cell phone number in Brazil looks like this: +55, area code, and the number.")
            : t("Start with the country code, for example {exemplo}.").replace("{exemplo}", () => examplePhone)}
        </p>
        {draft.telefone !== "" && !phoneValid ? (
          <p className="text-xs text-destructive" data-testid="telefone-invalido">
            {t("This number isn't complete yet.")}
          </p>
        ) : null}
      </div>

      {/* ── ALERT RECIPIENT (#3803) ───────────────────────────────────────
          Choose the mode before the switch because it changes the meaning of
          the number above: in `fixo` it is the recipient; in `responsavel` it
          is the fallback. Reading the number without this context is
          misleading. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="destino-modo">{t("Who receives the alerts")}</Label>
        <Select
          value={draft.destinoModo}
          onValueChange={(v) =>
            setDraft((r) => ({ ...r, destinoModo: v as Draft["destinoModo"] }))
          }
        >
          <SelectTrigger id="destino-modo" className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fixo">{t("Always the company number")}</SelectItem>
            <SelectItem value="responsavel">{t("Whoever has the conversation")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {draft.destinoModo === "responsavel"
            ? t(
                "The alert goes to whoever has the conversation; if that person has no WhatsApp on file, to the deal owner; then to the contact's portfolio owner. If nobody has one, it goes to the number above.",
              )
            : t("Every alert goes to the number above, as it always has.")}
        </p>
      </div>

      {draft.destinoModo === "responsavel" ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid="whatsapp-da-equipe">
          <p className="text-sm font-medium">{t("Each team member's WhatsApp")}</p>
          <p className="text-xs text-muted-foreground">
            {t(
              "This is the number that receives the alert when the person is the owner. Without a number, they're skipped — the alert doesn't go without a recipient.",
            )}
          </p>
          <p
            className="text-xs text-muted-foreground"
            data-testid="membro-que-tambem-e-cliente"
          >
            {t(
              "The person may be a customer of the company itself — the team that travels through the agency, for example. In that case the number still receives the alert and keeps coming into the CRM: unlike an internal number, which stops turning into a conversation.",
            )}
          </p>
          {teamUnavailable ? (
            <p className="text-xs text-destructive" data-testid="equipe-indisponivel">
              {t(
                "We couldn't read the team's numbers right now. Refresh the page before saving: without them the screen doesn't know who the alerts go to.",
              )}
            </p>
          ) : team.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("There are no other people in this organization yet.")}
            </p>
          ) : (
            team.map((member) => {
              const value = draft.whatsapps[member.user_id] ?? "";
              const ok = value.trim() === "" || telefoneDeAvisoValido(value);
              return (
                <div
                  key={member.user_id}
                  className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                >
                  <span className="w-full truncate text-sm sm:w-44">
                    {member.nome ?? t("No name")}
                  </span>
                  <Input
                    inputMode="tel"
                    className="w-full sm:w-64"
                    placeholder={examplePhone}
                    value={value}
                    onChange={(e) =>
                      setDraft((r) => ({
                        ...r,
                        whatsapps: {
                          ...r.whatsapps,
                          [member.user_id]: normalizarTelefoneDeAviso(e.target.value),
                        },
                      }))
                    }
                    aria-invalid={!ok}
                    aria-label={member.nome ?? member.user_id}
                  />
                  {ok ? null : (
                    <span className="text-xs text-destructive">
                      {t("This number isn't complete yet.")}
                    </span>
                  )}
                </div>
              );
            })
          )}
          {withNumber === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(
                "Nobody on the team has WhatsApp on file: alerts will keep going to the number above.",
              )}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="resposta-whatsapp-habilitada"
          checked={draft.respostaWhatsappHabilitada}
          disabled={!alreadySaved || save.isPending}
          onCheckedChange={(v) => setDraft((r) => ({ ...r, respostaWhatsappHabilitada: v }))}
          aria-label={t("Reply to cases from this WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="resposta-whatsapp-habilitada" className="text-sm font-medium">
            {t("Reply to cases from this WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t("Lets the number that receives the alerts use RESPONDER or PERGUNTAR. Off by default.")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="rotulo">{t("What to call this number (optional)")}</Label>
        <Input
          id="rotulo"
          className="w-full sm:w-72"
          maxLength={60}
          placeholder={t("Ana's on-call shift")}
          value={draft.rotulo}
          onChange={(e) => setDraft((r) => ({ ...r, rotulo: e.target.value }))}
        />
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="ligado"
          checked={draft.ligado}
          disabled={!canEnable}
          onCheckedChange={(v) => setDraft((r) => ({ ...r, ligado: v }))}
          aria-label={t("Receive alerts on WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="ligado" className="text-sm font-medium">
            {t("Receive alerts on WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "Alerts may go out outside business hours and respect the number's connection and sending limits.",
            )}
          </p>
        </div>
      </div>

      {confirmContact ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
          data-testid="confirmar-numero-de-cliente"
        >
          <p className="text-sm font-medium">{confirmContact}</p>
          <p className="text-xs text-muted-foreground">
            {t(
              "This number becomes team-only: whatever it sends will no longer turn into a conversation.",
            )}
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" size="sm" onClick={() => void submit(true)}>
              {t("Use anyway")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmContact(null)}>
              {t("Choose another number")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void submit(false)} disabled={!canSave}>
          {save.isPending ? t("Saving…") : t("Save")}
        </Button>
        <Button
          variant="outline"
          onClick={() => void sendTest()}
          disabled={!alreadySaved || test.isPending}
        >
          <PaperPlaneTilt className="mr-2 h-4 w-4" />
          {test.isPending ? t("Sending…") : t("Send test alert")}
        </Button>
        {test.data?.enviado ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <CheckCircle className="h-4 w-4" weight="duotone" />
            {t("Sent to")} {test.data.destinoMascarado}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "The test sends a real message and counts toward that number's daily limit. Save before testing.",
        )}
      </p>

      {/* ── REMOVE RECIPIENT (issue #3338) ─────────────────────────────────
          Put this at the END of the card, not next to Save: a destructive
          action should not be one click away from someone who only wants to
          save. Show it only when configuration is SAVED—before that there is
          no recipient to remove, and a button that does nothing erodes trust. */}
      {alreadySaved ? (
        confirmRemoval ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
            data-testid="confirmar-remocao"
          >
            <p className="text-sm font-medium">{t("Remove the alerts recipient?")}</p>
            <p className="text-xs text-muted-foreground">
              {t(
                "The alert settings are deleted and this number goes back to being a regular number: whatever it sends becomes a support conversation in the Inbox. The delivery history on this screen stays here.",
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "These also stop going out until you register a number again: handoff-to-human alerts, Calendar alerts that use the same number as cases, and automations with the \"Message to the team\" action.",
              )}
            </p>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void removeRecipient()}
                disabled={remove.isPending}
              >
                {remove.isPending ? t("Removing…") : t("Remove recipient")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmRemoval(false)}
                disabled={remove.isPending}
              >
                {t("Keep")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setConfirmRemoval(true)}
            >
              {t("Remove recipient")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t(
                "Different from turning off alerts: here the number leaves the settings and goes back into the Inbox.",
              )}
            </p>
          </div>
        )
      ) : null}
    </Card>
  );
}
