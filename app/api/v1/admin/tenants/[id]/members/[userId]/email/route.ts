/**
 * PATCH /api/v1/admin/tenants/[id]/members/[userId]/email — o admin da
 * plataforma corrige o e-mail de LOGIN de um membro do tenant.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit, hashEmail } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { marcaDaSaida } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { buildAvisoDeTrocaDeEmail } from "@/lib/email/templates/aviso-de-troca-de-email";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email").max(254),
});

type AvisoAoEnderecoAntigo = "enviado" | "sem_envio_configurado" | "sem_endereco_anterior" | "falhou";

/** O nome que vai para a Central. Nunca um endereço — nem quando o nome é um. */
function nomeParaOAviso(metadata: Record<string, unknown> | undefined): string {
  const nome = typeof metadata?.full_name === "string" ? metadata.full_name.trim() : "";
  return nome && !nome.includes("@") ? nome : "a team member";
}

function dataNoFuso(idioma: string, fuso: string | null | undefined): string {
  const timeZone = fuso && fusoValido(fuso) ? fuso : FUSO_PADRAO;
  return new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeZone }).format(new Date());
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const requestId = randomUUID();
  const { id, userId } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(userId).success) {
    return fail("not_found", "Member not found", 404, { requestId });
  }

  const supportDenied = await requireSupportWrite(id);
  if (supportDenied) return supportDenied;

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  let email: string;
  try {
    email = bodySchema.parse(await req.json()).email;
  } catch {
    return fail("validation_failed", "Enter a valid email.", 400, { requestId });
  }

  const admin = createAdminClient();

  // Todos os vínculos ATIVOS do login (o e-mail vale para todos eles). A
  // pessoa precisa ter acesso ativo a ESTE tenant:
  const [lidoVinculos, lidoAdmin] = await Promise.all([
    admin
      .from("user_organizations")
      .select("organization_id")
      .eq("user_id", userId)
      .is("revoked_at", null),
    admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", userId)
      .is("revoked_at", null)
      .maybeSingle(),
  ]);
  // Falha FECHADA: sem saber se o alvo é admin da plataforma, a guarda contra
  // tomada de conta não decide — e um `null` de erro leria como "não é".
  const erroDeLeitura = lidoVinculos.error ?? lidoAdmin.error;
  if (erroDeLeitura) {
    logger.error("[admin.members.email] leitura das guardas falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: erroDeLeitura.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const orgIds: string[] = (lidoVinculos.data ?? []).map((v: { organization_id: string }) => v.organization_id);
  const ehAdmin = lidoAdmin.data;
  if (!orgIds.includes(id)) {
    return fail("not_found", "Member has no active access in this tenant.", 404, { requestId });
  }
  if (ehAdmin) {
    return fail(
      "forbidden",
      "A platform administrator's email can't be changed here: only the account owner can change it.",
      403,
      { requestId },
    );
  }

  const { data: atual, error: leituraErr } = await admin.auth.admin.getUserById(userId);
  if (leituraErr || !atual?.user) {
    return fail("not_found", "Login not found.", 404, { requestId });
  }
  const anterior = (atual.user.email ?? "").toLowerCase();
  if (anterior === email) {
    return fail("state_conflict", "This is already this person's email.", 409, { requestId });
  }

  // O fuso de cada empresa a avisar (a data do aviso é a do relógio dela).
  const { data: fusos, error: fusosErr } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", orgIds);
  if (fusosErr) {
    logger.error("[admin.members.email] leitura dos fusos falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: fusosErr.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const fusoDe = new Map<string, string | null>(
    (fusos ?? []).map((o: { id: string; timezone: string | null }) => [o.id, o.timezone]),
  );
  const vinculos = orgIds.map((orgId) => ({ orgId, fuso: fusoDe.get(orgId) ?? null }));

  // (a) A Central ANTES do GoTrue: troca invisível para a empresa não acontece.
  const fusoDaOrg = fusoDe.get(id) ?? null;
  const nome = nomeParaOAviso(atual.user.user_metadata);
  const { data: itens, error: centralErr } = await admin
    .from("agent_inbox_items")
    .insert(
      vinculos.map((v) => ({
        organization_id: v.orgId,
        kind: "email_de_login_trocado",
        severity: "warn",
        title: "Login email changed by the platform administrator",
        body: `The login email for ${nome} was changed by the platform administrator on ${dataNoFuso("pt-BR", v.fuso)}.`,
      })),
    )
    .select("id");
  if (centralErr || !itens || itens.length !== vinculos.length) {
    logger.error("[admin.members.email] aviso na Central falhou; e-mail NÃO trocado", {
      requestId,
      organization_id: id,
      erro: centralErr?.message,
    });
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }
  const avisosNaCentral = (itens as Array<{ id: string }>).map((i) => i.id);

  const { error } = await admin.auth.admin.updateUserById(userId, {
    email,
    email_confirm: true,
  });
  // #3696: o `getUser` da pessoa está no cache curto; sem isto, o e-mail velho segue até 30 s.
  invalidarUsuario(userId);
  if (error) {
    // Compensação: os avisos diziam que a troca aconteceu, e ela não aconteceu.
    const { error: desfazerErr } = await admin
      .from("agent_inbox_items")
      .delete()
      .in("id", avisosNaCentral);
    if (desfazerErr) {
      logger.warn("[admin.members.email] avisos na Central ficaram sem troca", {
        requestId,
        organization_id: id,
        erro: desfazerErr.message,
      });
    }
    // GoTrue: `email_exists` (422) quando outro login já usa o endereço.
    const code = (error as { code?: string }).code;
    if (
      code === "email_exists" ||
      /already (been )?registered|already exists/i.test(error.message)
    ) {
      return fail(
        "state_conflict",
        "This email is already used by another login on this installation.",
        409,
        {
          requestId,
        },
      );
    }
    if (code === "validation_failed" || code === "email_address_invalid") {
      return fail("validation_failed", "The authentication provider refused this email.", 400, {
        requestId,
      });
    }
    return fail("internal_error", "Couldn't change the email right now.", 500, { requestId });
  }

  // (b) O endereço antigo, depois da troca. Falha aberta: informar não pode
  // desfazer a ação que já aconteceu.
  let avisoAoAntigo: AvisoAoEnderecoAntigo = "sem_endereco_anterior";
  if (anterior) {
    try {
      const idioma = normalizarIdioma(
        typeof atual.user.user_metadata?.locale === "string" ? atual.user.user_metadata.locale : null,
      );
      const marca = await marcaDaSaida(id, { semMemo: true });
      const corpo = buildAvisoDeTrocaDeEmail({ marca, idioma, data: dataNoFuso(idioma, fusoDaOrg) });
      const envio = await sendEmail({ to: anterior, fromName: marca.nome, ...corpo });
      avisoAoAntigo = envio.ok ? "enviado" : envio.error === "not_configured" ? "sem_envio_configurado" : "falhou";
      if (!envio.ok) {
        logger.warn("[admin.members.email] aviso ao endereço antigo não saiu", {
          requestId,
          organization_id: id,
          erro: envio.error,
        });
      }
    } catch (err) {
      avisoAoAntigo = "falhou";
      logger.warn("[admin.members.email] aviso ao endereço antigo lançou", {
        requestId,
        organization_id: id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Só hash: a auditoria não guarda e-mail em claro (dado pessoal).
  void audit({
    action: "member.email_changed",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: id,
    resourceType: "user",
    resourceId: userId,
    requestId,
    metadata: {
      email_hash_anterior: anterior ? hashEmail(anterior) : null,
      email_hash_novo: hashEmail(email),
      avisos_na_central: avisosNaCentral,
      aviso_ao_endereco_antigo: avisoAoAntigo,
    },
  });

  return ok({ user_id: userId, email }, { requestId });
}
