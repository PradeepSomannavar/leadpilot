
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";


export const CUSTOMER_FACING_ACTIONS: readonly string[] = [
  "send_whatsapp_message",
  "send_email",
  "send_ai_message",
  "start_message_flow",
  "call_webhook",
];


export const MOTIVO_PARADA_NO_ASSISTIDO = "parada_no_assistido";


export const REF_DO_AVISO_DE_PARADA = "automation_rule_run";


function actorInAssisted(actor: Actor): boolean {
  return (actor.type === "ai_agent" || actor.type === "webhook_source") && actor.operation_mode === "assisted";
}


export function assistedModeMarker(actor: Actor): { actor_operation_mode?: "assisted" } {
  return actorInAssisted(actor) ? { actor_operation_mode: "assisted" } : {};
}


export const CABECALHO_DO_ASSISTIDO = "x-actor-operation-mode";


export function writeWithMarker<B extends { setHeader(name: string, value: string): B }>(builder: B, actor: Actor): B {
  return actorInAssisted(actor) ? builder.setHeader(CABECALHO_DO_ASSISTIDO, "assisted") : builder;
}

export function aiEventInAssistedMode(row: Pick<EventRow, "metadata"> | null | undefined): boolean {
  return (row?.metadata as Record<string, unknown> | null | undefined)?.actor_operation_mode === "assisted";
}


export function markerInheritedFromEvent(row: Pick<EventRow, "metadata"> | null | undefined): { operation_mode?: "assisted" } {
  return aiEventInAssistedMode(row) ? { operation_mode: "assisted" } : {};
}


export function doesActionPause(
  row: Pick<EventRow, "metadata">,
  action: { type: string; config?: Record<string, unknown> | null },
): boolean {
  if (!aiEventInAssistedMode(row)) return false;
  if (CUSTOMER_FACING_ACTIONS.includes(action.type)) return true;
  if (action.type !== "ai_decide") return false;
  const options = action.config?.opcoes;
  return (
    Array.isArray(options) &&
    options.some((o) => {
      const type = (o as { acao?: { type?: unknown } } | null)?.acao?.type;
      return typeof type === "string" && CUSTOMER_FACING_ACTIONS.includes(type);
    })
  );
}

const ACTION_NAME: Record<string, string> = {
  send_whatsapp_message: "WhatsApp",
  send_email: "email",
  send_ai_message: "AI message",
  start_message_flow: "sequence",

  call_webhook: "Notify another system (webhook)",
  ai_decide: "AI decision",
};


async function organizationLanguage(admin: SupabaseClient, organizationId: string): Promise<Idioma> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  return normalizeLanguage((data as { locale?: string | null } | null)?.locale);
}


export async function notifyPausedActions(
  admin: SupabaseClient,
  entry: { organizationId: string; ruleName: string; runId: string; tipos: readonly string[] },
): Promise<void> {
  const language = await organizationLanguage(admin, entry.organizationId);
  const names = [...new Set(entry.tipos.map((t) => (ACTION_NAME[t] ? translate(ACTION_NAME[t], language) : t)))].join(", ");
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: entry.organizationId,
    kind: "other",
    severity: "warn",
    title: translate("Automation waiting for approval to talk to the customer", language),
    body: translate(
      'An AI action in assisted mode triggered the automation "{regra}", and what talks to the customer was held ({acoes}). The rest of the automation already ran. Send it if you want the message to go out; mark it as resolved to dismiss.',
      language,
    )

      .replace("{acoes}", () => names)
      .replace("{regra}", () => entry.ruleName),
    ref_kind: REF_DO_AVISO_DE_PARADA,
    ref_id: entry.runId,
  });
  if (error) {
    logger.error("[automation] aviso de ação parada no assistido não entrou na Central", {
      organization_id: entry.organizationId,
      error: error.message,
    });
  }
}


export async function notifyPausedSequence(
  admin: SupabaseClient,
  entry: { organizationId: string; leadId: string; quantas: number },
): Promise<void> {
  const language = await organizationLanguage(admin, entry.organizationId);
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: entry.organizationId,
    kind: "other",
    severity: "warn",
    title: translate("Sequence waiting for approval to talk to the customer", language),
    body: (entry.quantas === 1
      ? translate(
          "An AI action in assisted mode moved the deal to a point that enrolls the contact in a follow-up sequence, and the enrollment was held. If you want the sequence to start, enroll the contact from their panel in the conversation; mark it as resolved to dismiss.",
          language,
        )
      : translate(
          "An AI action in assisted mode moved the deal to a point that enrolls the contact in {quantas} follow-up sequences, and the enrollment was held. If you want the sequences to start, enroll the contact from their panel in the conversation; mark it as resolved to dismiss.",
          language,
        )
    ).replace("{quantas}", String(entry.quantas)),
    ref_kind: "lead",
    ref_id: entry.leadId,
  });
  if (error) {
    logger.error("[followup] aviso de sequência parada no assistido não entrou na Central", {
      organization_id: entry.organizationId,
      error: error.message,
    });
  }
}
