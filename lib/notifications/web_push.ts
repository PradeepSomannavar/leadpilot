import * as webpush from "web-push";

import { roleAtLeast, type Role } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { env } from "@/lib/env";
import { vapidPronto, vapidPublica, vapidSubject } from "./vapid";
import { ehServicoDePushConhecido } from "./servicos-de-push";
import type { PushPayload } from "./push_payload";
import { lerTelaBloqueada, redigirParaATelaBloqueada } from "./tela-bloqueada";

type Admin = ReturnType<typeof createAdminClient>;

export type PushSubRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type Enrollment = PushSubRow & { user_id: string };

const NOTHING = { sent: 0, gone: 0 } as const;

/**
 * Quem tem vínculo ativo na organização — e, com `papelMinimo`, o papel que o
 * alcança. `null` quando a leitura falha: ninguém recebe.
 */
async function activeMembers(
  admin: Admin,
  organizationId: string,
  roleMinimum?: Role,
): Promise<Set<string> | null> {
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .is("revoked_at", null);
  if (error) {
    logger.warn("push_membros_ativos_falhou", { detail: error.message });
    return null;
  }
  const members = (data ?? []) as Array<{ user_id: string; role: string | null }>;
  return new Set(
    members.filter((m) => !roleMinimum || roleAtLeast(m.role, roleMinimum)).map((m) => m.user_id),
  );
}

/**
 * As inscrições da organização que calaram este tipo de aviso
 * (`push_subscriptions.tipos_calados`).
 */
async function enrollmentsThatSilenced(
  admin: Admin,
  organizationId: string,
  type: NonNullable<PushPayload["tipo"]>,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id")
    .eq("organization_id", organizationId)
    .contains("tipos_calados", [type]);
  if (error) {
    logger.warn("push_tipos_calados_falhou", { detail: error.message });
    return new Set();
  }
  return new Set(((data ?? []) as Array<{ id: string }>).map((l) => l.id));
}

/**
 * O FUNIL: todo push do produto sai daqui, e só daqui (vigiado por
 * `tests/unit/push-sai-so-pelo-funil.test.ts`).
 */
async function sendAtEnrollments(
  admin: Admin,
  organizationId: string,
  enrollments: Enrollment[],
  payload: PushPayload,
  roleMinimum?: Role,
): Promise<{ sent: number; gone: number }> {
  const known = enrollments.filter((i) => ehServicoDePushConhecido(i.endpoint));
  if (known.length === 0) return NOTHING;
  const members = await activeMembers(admin, organizationId, roleMinimum);
  if (!members) return NOTHING;
  const silenced = payload.tipo ? await enrollmentsThatSilenced(admin, organizationId, payload.tipo) : null;
  const rows = known.filter((i) => members.has(i.user_id) && !silenced?.has(i.id));
  if (rows.length === 0) return NOTHING;

  const { modo: mode, idioma: language } = await lerTelaBloqueada(admin, organizationId);
  const body = JSON.stringify(redigirParaATelaBloqueada(payload, mode, language));

  webpush.setVapidDetails(await vapidSubject(), vapidPublica()!, env.VAPID_PRIVATE_KEY.trim());

  let sent = 0;
  let gone = 0;

  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          body,
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          gone += 1;
          await admin
            .from("push_subscriptions")
            .delete()
            .eq("id", row.id)
            .eq("organization_id", organizationId);
          return;
        }
        logger.warn("web_push_send_failed", { status: status ?? 0 });
      }
    }),
  );

  return { sent, gone };
}

export type DestinoDoPush = {
  soUsuario?: string;
  soUsuarios?: ReadonlyArray<string>;
  papelMinimo?: Role;
  excetoUsuario?: string;
};

/** Push às inscrições da organização — ou só às de `soUsuario`/`soUsuarios` (sem as de `excetoUsuario`), e só a quem alcança `papelMinimo`. */
export async function enviarPushDaOrg(
  organizationId: string,
  payload: PushPayload,
  who: DestinoDoPush = {},
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!vapidPronto()) return NOTHING;

  let query = admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("organization_id", organizationId);
  if (who.soUsuario) query = query.eq("user_id", who.soUsuario);
  if (who.soUsuarios) query = query.in("user_id", [...who.soUsuarios]);
  const { data, error } = await query;
  if (error) {
    logger.warn("push_subscriptions_list_failed", { detail: error.message });
    return NOTHING;
  }
  // `excetoUsuario` existe para não repetir o aviso a quem já recebeu um texto
  // PRÓPRIO no mesmo evento (o dono do negócio ganho, que tem a soma dele).
  const rowsLocal = who.excetoUsuario
    ? ((data ?? []) as Enrollment[]).filter((l) => l.user_id !== who.excetoUsuario)
    : ((data ?? []) as Enrollment[]);
  return sendAtEnrollments(admin, organizationId, rowsLocal, payload, who.papelMinimo);
}

export async function enviarPushAoUsuario(
  organizationId: string,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; gone: number }> {
  return enviarPushDaOrg(organizationId, payload, { soUsuario: userId });
}

/** Push de mensagem recebida: só às inscrições de quem PODE VER a conversa. */
export async function enviarPushAQuemVeAConversa(
  organizationId: string,
  conversationId: string,
  payload: PushPayload,
  onlyUsers?: ReadonlyArray<string>,
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!vapidPronto() || onlyUsers?.length === 0) return NOTHING;
  const { data, error } = await admin.rpc("fn_push_inscricoes_que_veem_a_conversa", {
    p_org: organizationId,
    p_conversation: conversationId,
  });
  if (error) {
    logger.warn("push_subscriptions_visible_list_failed", { detail: error.message });
    return NOTHING;
  }
  // O admin client não é tipado pelo schema: a forma vem de `lib/database.types.ts`.
  const visible: Enrollment[] = data ?? [];
  const rowsLocal = visible.filter((l) => !onlyUsers || onlyUsers.includes(l.user_id));
  return sendAtEnrollments(admin, organizationId, rowsLocal, payload);
}

/** A inscrição de quem vê o negócio, com a LARGURA do que a pessoa vê. */
type broadEnrollment = Enrollment & { ampla: boolean };

/**
 * Os textos do push da etapa que avisa, um por régua de visibilidade — o mesmo
 * aviso, com o número que cada pessoa veria na tela.
 */
export type TextosDaEtapa = {
  /** Quem vê a organização inteira (gestão): o valor e a soma do dia. */
  ampla: PushPayload;
  /** Quem vê só a própria carteira: o valor, sem a soma do dia — ela é da organização. */
  daCarteira: PushPayload;
  /** Quem NÃO vê o negócio: a frase de antes, sem valor nenhum. */
  semValor: PushPayload;
};

/** Push da etapa que avisa, decidido por DESTINATÁRIO (#3981). */
export async function enviarPushDaEtapaAQuemVeONegocio(
  organizationId: string,
  leadId: string,
  texts: TextosDaEtapa,
  roleMinimum: Role,
  admin: Admin = createAdminClient(),
): Promise<{ sent: number; gone: number }> {
  if (!vapidPronto()) return NOTHING;
  const { data, error } = await admin.rpc("fn_push_inscricoes_que_veem_o_negocio", {
    p_org: organizationId,
    p_lead: leadId,
  });
  if (error) {
    logger.warn("push_inscricoes_que_veem_o_negocio_falhou", { detail: error.message });
    return enviarPushDaOrg(organizationId, texts.semValor, { papelMinimo: roleMinimum }, admin);
  }
  const see = (data ?? []) as broadEnrollment[];
  const ofManagement = await sendAtEnrollments(
    admin,
    organizationId,
    see.filter((l) => l.ampla),
    texts.ampla,
    roleMinimum,
  );
  const ofPortfolio = await sendAtEnrollments(
    admin,
    organizationId,
    see.filter((l) => !l.ampla),
    texts.daCarteira,
    roleMinimum,
  );

  // O resto da audiência: quem não vê o negócio. A lista sai da MESMA tabela de
  // inscrições e é só o complemento de quem viu — nunca uma segunda régua.
  const { data: all, error: errorOfList } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("organization_id", organizationId);
  if (errorOfList) {
    // Sem saber quem sobrou, o aviso não sai para eles — a direção segura é a
    // que não manda valor a ninguém; os de cima já receberam o texto certo.
    logger.warn("push_subscriptions_list_failed", { detail: errorOfList.message });
    return { sent: ofManagement.sent + ofPortfolio.sent, gone: ofManagement.gone + ofPortfolio.gone };
  }
  const idsThatSee = new Set(see.map((l) => l.user_id));
  const notSee = ((all ?? []) as Enrollment[]).filter((l) => !idsThatSee.has(l.user_id));
  const fixed = await sendAtEnrollments(admin, organizationId, notSee, texts.semValor, roleMinimum);

  return {
    sent: ofManagement.sent + ofPortfolio.sent + fixed.sent,
    gone: ofManagement.gone + ofPortfolio.gone + fixed.gone,
  };
}
