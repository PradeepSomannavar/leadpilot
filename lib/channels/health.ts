import type { SupabaseClient } from "@supabase/supabase-js";

import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { MESSAGE_PROVIDERS } from "./capabilities";
import {
  CANNOT_RECEIVE_DETAIL,
  RESTRICTED_SEND_PREFIX,
  numberDefect,
  type NumberDefect,
} from "./defeito-do-numero";
import { isE2ESessionName } from "./sessoes-e2e";

export const HEALTHY_STATUS = "WORKING";

export const NOTICE_STATUSES = ["SCAN_QR_CODE", "FAILED", "STOPPED"] as const;

export const SESSION_REF_KIND = "channel_session";

export const REJECTED_CREDENTIAL_DETAIL = "credencial_recusada_pelo_transporte";

export { CANNOT_RECEIVE_DETAIL, RESTRICTED_SEND_PREFIX, numberDefect, type NumberDefect };

export function reasonToWrite(
  health: ObservedHealth,
  reasonCurrent: string | null | undefined,
): string | null | undefined {
  if (!health.reachable || (health.status ?? "").toUpperCase() !== HEALTHY_STATUS) return undefined;
  const defect = numberDefect(health.detail) ? health.detail : null;
  if (defect) return defect === reasonCurrent ? undefined : defect;
  if (defectFollowsWithoutMeasurement(health, reasonCurrent)) return undefined;
  return numberDefect(reasonCurrent) ? null : undefined;
}

function noticeOfDefect(defectLocal: NumberDefect, nickname: string, language: Idioma): ConnectionNotice {
  const t = (text: string) => translate(text, language);
  if (defectLocal.tipo === "nao_recebe") {
    return {
      kind: "channel_number_alert",
      severity: "critical",
      title: t('The number "{apelido}" is not receiving messages').replace("{apelido}", nickname),
      body: t(
        "Meta reports that customers' messages to this number are not reaching the CRM, although it can still send. Reconnect the number in Connections. If it stays this way, the number may be linked to a different WhatsApp Business account (for example, after it was linked to a Facebook Page).",
      ),
      episodio: "NAO_RECEBE",
    };
  }
  const reason =
    defectLocal.codigo === "131042"
      ? t(
          "Meta refused messages because of a payment or eligibility issue with the WhatsApp Business account (code 131042). Check the account's payment method in WhatsApp Manager, at Meta.",
        )
      : defectLocal.codigo === "131031"
        ? t(
            "Meta locked the WhatsApp Business account of this number (code 131031). See the reason and request a review in WhatsApp Manager, at Meta.",
          )
        : defectLocal.codigo === "368"
          ? t(
              "Meta temporarily blocked sending from this number for a policy violation (code 368). See the reason in WhatsApp Manager, at Meta.",
            )
          : t("Meta is refusing messages from this number (code {codigo}).").replace("{codigo}", defectLocal.codigo);
  return {
    kind: "channel_number_alert",
    severity: "critical",
    title: t('Meta restricted sending from the number "{apelido}"').replace("{apelido}", nickname),
    body: `${reason} ${t("This notice closes on its own once a message is delivered again.")}`,
    episodio: `ENVIO_RESTRITO_${defectLocal.codigo}`,
  };
}

export const PUSH_PREFIX = "PUSH:";

export const DISCONNECT_CONFIRMATIONS = 2;

export interface DisconnectJudgment {
  confirmada: boolean;
  contador: number;
}

export function judgeDisconnect(healthLocal: ObservedHealth, counterCurrent: number): DisconnectJudgment {
  const status = (healthLocal.status ?? "").toUpperCase();
  const bad = !healthLocal.reachable || (NOTICE_STATUSES as readonly string[]).includes(status);

  if (!bad) return { confirmada: false, contador: 0 };

  const counter = Math.min(counterCurrent + 1, DISCONNECT_CONFIRMATIONS);
  return { confirmada: counter >= DISCONNECT_CONFIRMATIONS, contador: counter };
}

export interface ConnectionNotice {
  kind: "qr_rescan" | "channel_number_alert";
  severity: "warn" | "critical";
  title: string;
  body: string | null;
  episodio: string;
}

export interface ObservedHealth {
  reachable: boolean;
  status: string | null;
  detail: string | null;
  defeitosSemMedida?: NumberDefect["tipo"][];
}

function defectFollowsWithoutMeasurement(healthLocal2: ObservedHealth, reasonCurrentLocal: string | null | undefined): boolean {
  const open = numberDefect(reasonCurrentLocal);
  return open !== null && (healthLocal2.defeitosSemMedida ?? []).includes(open.tipo);
}

export function connectionNotice(
  healthLocal3: ObservedHealth,
  nicknameLocal: string,
  languageLocal: Idioma = "en",
): ConnectionNotice | null {
  if (!healthLocal3.reachable) {
    if (healthLocal3.detail === REJECTED_CREDENTIAL_DETAIL) {
      return {
        kind: "channel_number_alert",
        severity: "critical",
        title: `Connection "${nicknameLocal}": the WhatsApp server refused the access key`,
        body:
          "Scanning the QR won't fix it: the key the CRM uses to talk to the WhatsApp server doesn't match the one the server expects. While this lasts, no message comes in or goes out through ANY connection. Whoever looks after the server needs to check WAHA_API_KEY in the .env and recreate the WhatsApp container.",
        episodio: "CREDENCIAL_RECUSADA",
      };
    }

    return {
      kind: "channel_number_alert",
      severity: "warn",
      title: `Couldn't check the connection "${nicknameLocal}"`,
      body: healthLocal3.detail,
      episodio: "UNREACHABLE",
    };
  }

  const status = (healthLocal3.status ?? "").toUpperCase();
  if (status === HEALTHY_STATUS) {
    const defectLocal2 = numberDefect(healthLocal3.detail);
    return defectLocal2 ? noticeOfDefect(defectLocal2, nicknameLocal, languageLocal) : null;
  }
  if (!status) return null;
  if (!(NOTICE_STATUSES as readonly string[]).includes(status)) return null;

  if (status === "SCAN_QR_CODE") {
    return {
      kind: "qr_rescan",
      severity: "critical",
      title: `WhatsApp "${nicknameLocal}" disconnected — the QR needs to be scanned again`,
      body: "Until that happens, no message comes in or goes out through this connection.",
      episodio: status,
    };
  }

  return {
    kind: "channel_number_alert",
    severity: "critical",
    title: `WhatsApp "${nicknameLocal}" down (${status})`,
    body: "No message comes in or goes out through this connection until it comes back.",
    episodio: status,
  };
}

export interface DisconnectedConnection {
  id: string;
  apelido: string;
  status: string;
}

export async function listDisconnectedConnections(
  customer: SupabaseClient,
  organizationId: string,
): Promise<DisconnectedConnection[]> {
  const { data } = await customer
    .from("channel_sessions")
    .select("id, display_name, phone_number, status, waha_session_name")
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .in("provider", [...MESSAGE_PROVIDERS])
    .in("status", [...NOTICE_STATUSES]);

  return (data ?? [])
    .filter((s) => !isE2ESessionName(s.waha_session_name as string | null))
    // ─── E sessão SEM NÚMERO E SEM NOME também não (#3416) ────────────────────
    //
    // Abriu o QR, não leu, o código expirou: a linha fica `FAILED` sem nunca
    // ter tido telefone, e a faixa dizia "WhatsApp sem nome está desconectado —
    // nenhuma mensagem entra nem sai". Não entra nem sai nada porque nunca houve
    // número aqui; para quem só olha o produto no teste grátis, isso é um
    // quebrado que não quebrou.
    //
    // As DUAS réguas juntas, e a segunda veio medida no e2e
    // (`tests/e2e/atender-pelo-celular.spec.ts`, caso A-6): um canal CAÍDO com
    // apelido e sem número gravado continua sendo conexão de alguém e tem de
    // aparecer — a faixa é o único aviso dele. O que não é conexão de ninguém é
    // a linha que não tem nem número (o apelido cairia em "sem nome") nem nome.
    //
    // As duas colunas já vinham no select (é delas que sai o apelido), então o
    // filtro não custa consulta. Número é a régua principal: é o que a rota de
    // saúde de Conexões grava quando a sessão está `WORKING`
    // (`app/api/v1/channel-sessions/[id]/route.ts`, `numeroObservadoDaSessao`).
    .filter(
      (s) =>
        Boolean((s.phone_number as string | null)?.trim()) ||
        Boolean((s.display_name as string | null)?.trim()),
    )
    .map((s) => ({
    id: s.id as string,
    apelido: (s.display_name as string | null) ?? (s.phone_number as string | null) ?? "no name",
    status: (s.status as string | null) ?? "",
  }));
}

interface SessionToWatch {
  id: string;
  organization_id: string;
  status: string | null;
  status_reason?: string | null;
  phone_number?: string | null;
}

export async function synchronizeConnectionHealth(
  admin: SupabaseClient,
  session: SessionToWatch,
  healthLocal4: ObservedHealth,
  nicknameLocal2: string,
  source: "varredura" | "empurrao" = "varredura",
  languageLocal2: Idioma = "en",
): Promise<"avisado" | "ja_avisado" | "resolvido" | "sem_mudanca"> {
  const notice = session.phone_number === null ? null : connectionNotice(healthLocal4, nicknameLocal2, languageLocal2);

  const { data: row } = await admin
    .from("channel_session_health")
    .select("escalated_status")
    .eq("organization_id", session.organization_id)
    .eq("channel_session_id", session.id)
    .maybeSingle();
  const alreadyEscalated = (row?.escalated_status as string | null) ?? null;

  if (!notice) {
    if (!alreadyEscalated) return "sem_mudanca";
    if (source === "varredura" && alreadyEscalated.startsWith(PUSH_PREFIX)) {
      return "sem_mudanca";
    }
    if (defectFollowsWithoutMeasurement(healthLocal4, session.status_reason)) return "sem_mudanca";
    await admin
      .from("agent_inbox_items")
      .update({ status: "resolved" })
      .eq("organization_id", session.organization_id)
      .eq("ref_kind", SESSION_REF_KIND)
      .eq("ref_id", session.id)
      .eq("status", "open");
    await saveEpisode(admin, session, null);
    return "resolvido";
  }

  const episode =
    source === "empurrao" ? `${PUSH_PREFIX}${notice.episodio}` : notice.episodio;

  if (alreadyEscalated === episode) return "ja_avisado";

  await admin.from("agent_inbox_items").insert({
    organization_id: session.organization_id,
    kind: notice.kind,
    severity: notice.severity,
    title: notice.title,
    body: notice.body,
    ref_kind: SESSION_REF_KIND,
    ref_id: session.id,
  });
  await saveEpisode(admin, session, episode);
  return "avisado";
}

export async function resolveRemovedConnectionHealth(
  admin: SupabaseClient,
  sessionLocal: SessionToWatch,
): Promise<"resolvido" | "sem_mudanca"> {
  const { data: openItems, error: errorRead } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", sessionLocal.organization_id)
    .eq("ref_kind", SESSION_REF_KIND)
    .eq("ref_id", sessionLocal.id)
    .eq("status", "open");
  if (errorRead) throw failureInStage("read the open notifications", errorRead);

  let closed = false;

  if ((openItems ?? []).length > 0) {
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved" })
      .eq("organization_id", sessionLocal.organization_id)
      .eq("ref_kind", SESSION_REF_KIND)
      .eq("ref_id", sessionLocal.id)
      .eq("status", "open");
    if (error) throw failureInStage("resolve the open notifications", error);
    closed = true;
  }

  const { data: rowLocal, error: errorHealth } = await admin
    .from("channel_session_health")
    .select("escalated_status")
    .eq("organization_id", sessionLocal.organization_id)
    .eq("channel_session_id", sessionLocal.id)
    .maybeSingle();
  if (errorHealth) throw failureInStage("read the health episode", errorHealth);

  if (((rowLocal?.escalated_status as string | null) ?? null) !== null) {
    const { error } = await admin
      .from("channel_session_health")
      .update({ escalated_status: null, updated_at: new Date().toISOString() })
      .eq("organization_id", sessionLocal.organization_id)
      .eq("channel_session_id", sessionLocal.id);
    if (error) throw failureInStage("clear the health episode", error);
    closed = true;
  }

  return closed ? "resolvido" : "sem_mudanca";
}

function failureInStage(stage: string, errorLocal: { code?: string }): Error {
  return new Error(`Failed to ${stage} of the removed connection (code ${errorLocal.code ?? "desconhecido"})`);
}

async function saveEpisode(
  admin: SupabaseClient,
  sessionLocal2: SessionToWatch,
  episodeLocal: string | null,
): Promise<void> {
  await admin.from("channel_session_health").upsert(
    {
      organization_id: sessionLocal2.organization_id,
      channel_session_id: sessionLocal2.id,
      status: sessionLocal2.status ?? "UNKNOWN",
      escalated_status: episodeLocal,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,channel_session_id" },
  );
}
