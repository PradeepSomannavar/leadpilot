/** Avisos de CANAL — o que a plataforma decide sozinha e o operador precisa saber. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { SaudeObservada } from "../health";

export interface AvisoDeCanal {
  kind: "channel_template_review" | "channel_number_alert";
  severity: "info" | "warn" | "critical";
  title: string;
  body: string | null;
}

type Bruto = Record<string, unknown>;
const obj = (v: unknown): Bruto | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Bruto) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Estados em que a plataforma pode deixar uma definição. */
const GRAVIDADE_DO_TEMPLATE: Record<string, "info" | "warn" | "critical"> = {
  APPROVED: "info",
  REJECTED: "critical",
  DISABLED: "critical",
  PAUSED: "warn",
  PENDING: "info",
  IN_APPEAL: "warn",
  PENDING_DELETION: "warn",
};

/** Eventos de número → o que significam para quem atende. */
const GRAVIDADE_DO_NUMERO: Record<string, { sev: "info" | "warn" | "critical"; texto: string }> = {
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

/** O evento merece um aviso? `null` quando não é dos nossos. */
export function avisoDoEvento(payload: unknown): AvisoDeCanal | null {
  const p = obj(payload);
  if (!p) return null;
  const evento = str(p.event) ?? "";

  if (evento === "whatsapp.template.status_updated") {
    const t = obj(p.template) ?? {};
    const nome = str(t.name) ?? "(no name)";
    const estado = (str(t.status) ?? "UNKNOWN").toUpperCase();
    const motivo = str(t.reason);
    return {
      kind: "channel_template_review",
      severity: GRAVIDADE_DO_TEMPLATE[estado] ?? "warn",
      title: `Modelo "${nome}": ${estado}`,
      // "NONE" é como a plataforma diz "sem motivo" — repassá-lo seria mostrar
      // ruído no lugar onde o operador procura a explicação.
      body: motivo && motivo.toUpperCase() !== "NONE" ? motivo : null,
    };
  }

  const numero = GRAVIDADE_DO_NUMERO[evento];
  if (numero) {
    const detalhe = str(p.reason) ?? str(obj(p.number)?.reason) ?? null;
    return {
      kind: "channel_number_alert",
      severity: numero.sev,
      title: numero.texto,
      body: detalhe,
    };
  }

  return null;
}

/** O evento fala da CONEXÃO? Então ele é uma observação de saúde. */
export function saudeDoEvento(payload: unknown): SaudeObservada | null {
  const p = obj(payload);
  if (!p) return null;
  const evento = str(p.event) ?? "";

  // O canal está de pé de novo. `WORKING` é o que faz o resolvedor fechar o
  // episódio aberto — e é por isso que a boa notícia precisa passar por aqui.
  const DE_PE = new Set([
    "account.connected",
    "whatsapp.number.activated",
    "whatsapp.number.reactivated",
    "verification.approved",
  ]);

  // Credencial/permissão recusada: existe e não vale mais. O operador troca ou
  // refaz a verificação.
  const RECUSADO = new Set([
    "whatsapp.number.suspended",
    "whatsapp.number.declined",
    "verification.failed",
  ]);

  // A sessão não existe mais do lado de lá. O operador reconecta.
  const SUMIU = new Set(["account.disconnected", "whatsapp.number.released"]);

  if (DE_PE.has(evento)) return { reachable: true, status: "WORKING", detail: null };
  if (RECUSADO.has(evento)) return { reachable: true, status: "FAILED", detail: evento };
  if (SUMIU.has(evento)) return { reachable: true, status: "STOPPED", detail: evento };

  // `verification_required` e `action_required` pedem ação mas NÃO derrubam o
  // envio.
  return null;
}

/** Grava o aviso, sem repetir o que já está aberto. */
export async function registrarAviso(
  admin: SupabaseClient,
  organizationId: string,
  aviso: AvisoDeCanal,
): Promise<"criado" | "ja_aberto"> {
  const { data: jaAberto } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", aviso.kind)
    .eq("title", aviso.title)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (jaAberto) return "ja_aberto";

  await admin.from("agent_inbox_items").insert({
    organization_id: organizationId,
    kind: aviso.kind,
    severity: aviso.severity,
    title: aviso.title,
    body: aviso.body,
  });
  return "criado";
}

/** O estado da definição também vai para o espelho local. */
export async function atualizarEspelhoDoTemplate(
  admin: SupabaseClient,
  organizationId: string,
  payload: unknown,
  channelSessionId?: string | null,
): Promise<boolean> {
  const p = obj(payload);
  if (!p || str(p.event) !== "whatsapp.template.status_updated") return false;
  const t = obj(p.template);
  const nome = str(t?.name);
  const estado = str(t?.status);
  if (!nome || !estado) return false;

  const idioma = str(t?.language) ?? str(t?.lang);
  const motivo = str(t?.reason);
  let query = admin
    .from("meta_templates")
    .update({
      status: estado.toUpperCase(),
      rejected_reason: motivo && motivo.toUpperCase() !== "NONE" ? motivo : null,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("name", nome);

  if (channelSessionId) {
    query = query.eq("channel_session_id", channelSessionId);
  }
  if (idioma) {
    query = query.eq("language", idioma);
  }

  const { data } = await query.select("id");

  return (data ?? []).length > 0;
}
