import type { SupabaseClient } from "@supabase/supabase-js";

import type { SaudeObservada } from "../health";

export interface AvisoDeCanal {
  kind: "channel_template_review" | "channel_number_alert";
  severity: "info" | "warn" | "critical";
  title: string;
  body: string | null;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const SEVERITY_OF_TEMPLATE: Record<string, "info" | "warn" | "critical"> = {
  APPROVED: "info",
  REJECTED: "critical",
  DISABLED: "critical",
  PAUSED: "warn",
  PENDING: "info",
  IN_APPEAL: "warn",
  PENDING_DELETION: "warn",
};

const SEVERITY_OF_NUMBER: Record<string, { sev: "info" | "warn" | "critical"; texto: string }> = {
  "whatsapp.number.activated": { sev: "info", texto: "Number activated." },
  "whatsapp.number.reactivated": { sev: "info", texto: "Number reactivated." },
  "whatsapp.number.kyc_submitted": { sev: "info", texto: "Documentation submitted for verification." },
  "whatsapp.number.verification_required": {
    sev: "warn",
    texto: "The platform requires verification for this number.",
  },
  "whatsapp.number.action_required": {
    sev: "warn",
    texto: "The platform requires an action on this number.",
  },
  "whatsapp.number.declined": { sev: "critical", texto: "Number rejected by the platform." },
  "whatsapp.number.suspended": { sev: "critical", texto: "Number SUSPENDED — can't send." },
  "whatsapp.number.released": {
    sev: "critical",
    texto: "Number released and unusable (terminal).",
  },
  "account.disconnected": { sev: "critical", texto: "The channel account was disconnected." },
  "account.connected": { sev: "info", texto: "Channel account connected." },
  "verification.failed": { sev: "critical", texto: "Verification rejected." },
  "verification.approved": { sev: "info", texto: "Verification approved." },
};

export function avisoDoEvento(payload: unknown): AvisoDeCanal | null {
  const p = obj(payload);
  if (!p) return null;
  const eventLocal = str(p.event) ?? "";

  if (eventLocal === "whatsapp.template.status_updated") {
    const t = obj(p.template) ?? {};
    const nameLocal = str(t.name) ?? "(no name)";
    const state = (str(t.status) ?? "UNKNOWN").toUpperCase();
    const reasonLocal = str(t.reason);
    return {
      kind: "channel_template_review",
      severity: SEVERITY_OF_TEMPLATE[state] ?? "warn",
      title: `Modelo "${nameLocal}": ${state}`,
      body: reasonLocal && reasonLocal.toUpperCase() !== "NONE" ? reasonLocal : null,
    };
  }

  const numberLocal = SEVERITY_OF_NUMBER[eventLocal];
  if (numberLocal) {
    const detailLocal = str(p.reason) ?? str(obj(p.number)?.reason) ?? null;
    return {
      kind: "channel_number_alert",
      severity: numberLocal.sev,
      title: numberLocal.texto,
      body: detailLocal,
    };
  }

  return null;
}

export function saudeDoEvento(payload: unknown): SaudeObservada | null {
  const p = obj(payload);
  if (!p) return null;
  const eventLocal2 = str(p.event) ?? "";

  const OF_STANDING = new Set([
    "account.connected",
    "whatsapp.number.activated",
    "whatsapp.number.reactivated",
    "verification.approved",
  ]);

  const REJECTEDLocal = new Set([
    "whatsapp.number.suspended",
    "whatsapp.number.declined",
    "verification.failed",
  ]);

  const DISAPPEARED = new Set(["account.disconnected", "whatsapp.number.released"]);

  if (OF_STANDING.has(eventLocal2)) return { reachable: true, status: "WORKING", detail: null };
  if (REJECTEDLocal.has(eventLocal2)) return { reachable: true, status: "FAILED", detail: eventLocal2 };
  if (DISAPPEARED.has(eventLocal2)) return { reachable: true, status: "STOPPED", detail: eventLocal2 };

  return null;
}

export async function registrarAviso(
  admin: SupabaseClient,
  organizationId: string,
  notice: AvisoDeCanal,
): Promise<"criado" | "ja_aberto"> {
  const { data: alreadyOpen } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", notice.kind)
    .eq("title", notice.title)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (alreadyOpen) return "ja_aberto";

  await admin.from("agent_inbox_items").insert({
    organization_id: organizationId,
    kind: notice.kind,
    severity: notice.severity,
    title: notice.title,
    body: notice.body,
  });
  return "criado";
}

export async function atualizarEspelhoDoTemplate(
  admin: SupabaseClient,
  organizationId: string,
  payload: unknown,
  channelSessionId?: string | null,
): Promise<boolean> {
  const p = obj(payload);
  if (!p || str(p.event) !== "whatsapp.template.status_updated") return false;
  const t = obj(p.template);
  const nameLocal2 = str(t?.name);
  const stateLocal = str(t?.status);
  if (!nameLocal2 || !stateLocal) return false;

  const languageLocal = str(t?.language) ?? str(t?.lang);
  const reasonLocal2 = str(t?.reason);
  let query = admin
    .from("meta_templates")
    .update({
      status: stateLocal.toUpperCase(),
      rejected_reason: reasonLocal2 && reasonLocal2.toUpperCase() !== "NONE" ? reasonLocal2 : null,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("name", nameLocal2);

  if (channelSessionId) {
    query = query.eq("channel_session_id", channelSessionId);
  }
  if (languageLocal) {
    query = query.eq("language", languageLocal);
  }

  const { data } = await query.select("id");

  return (data ?? []).length > 0;
}
