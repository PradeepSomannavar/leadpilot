import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/channels/templates — the local mirror + each template's DERIVED contract.
 * POST /api/v1/channels/templates — syncs with the Graph API;
 */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  acaoApagarSchema,
  acaoEditarSchema,
  executarGestao,
  linhasDoModeloNaConexao,
  type EscopoDaGestao,
} from "@/lib/channels/gestao-de-modelos";
import { resolveMetaCreds } from "@/lib/channels/meta/credentials";
import { metaSessionForOrg } from "@/lib/channels/meta/session";
import { metaCloudTemplateOps } from "@/lib/channels/meta/templates";
import { normalizeRejectedReason } from "@/lib/channels/meta/webhook";
import { deriveTemplateContract, describeAddress } from "@/lib/channels/meta/template-contract";
import { slotKey } from "@/lib/channels/meta/build-components";
import { syncTemplates } from "@/lib/channels/meta/template-sync";
import { mesclarValoresSalvos } from "@/lib/channels/meta/valores-salvos";
import { erroDePermissaoDeGestao } from "@/lib/channels/templates-graph";
import { problemasDoModelo, textoDoProblema } from "@/lib/channels/limites-do-modelo";
import { lerConteudo } from "@/lib/channels/template-conteudo";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A header-ready template for the screen: what Meta says + the derived contract. */
export interface TemplateView {
  name: string;
  language: string;
  status: string;
  category: string | null;
  rejectedReason: string | null;
  qualityScore: string | null;
  parameterFormat: string;
  contractHash: string;
  syncedAt: string;
  slots: Array<{
    key: string;
    expects: string;
    onde: string;
    /**
     * The `template_values` key for THIS slot, built by `slotKey` — the
     * same function used by the send-payload builder.
     */
    valueKey: string;
  }>;
  /** Text of each component that carries a parameter, IN FULL and exactly once. */
  previews: Array<{ onde: string; text: string }>;
  /** The raw definition — where the text in the outgoing message body comes from. */
  components: unknown[];
  /**
   * Media links the operator saved for this template, under the
   * `template_values` key. The closed-window panel prefills them.
   */
  savedValues: Record<string, string>;
  /**
   * The template belongs to this connection's OFFICIAL ACCOUNT — the only one this screen can
   * edit or delete. The mirror covers the whole organization:
   */
  daConexao: boolean;
}

/** Placeholder texts, flattened (including those inside carousel cards). */
function textPreviews(components: unknown): Array<{ onde: string; text: string }> {
  const out: Array<{ onde: string; text: string }> = [];
  const visit = (items: unknown, prefix: string) => {
    if (!Array.isArray(items)) return;
    for (const c of items as Array<Record<string, unknown>>) {
      const kind = String(c.type ?? "").toUpperCase();
      if (Array.isArray(c.cards)) {
        (c.cards as Array<Record<string, unknown>>).forEach((card, i) =>
          visit(card.components, `card ${i + 1} › `),
        );
        continue;
      }
      const text = typeof c.text === "string" ? c.text : "";
      if (!text.includes("{{")) continue;
      out.push({ onde: `${prefix}${kind === "HEADER" ? "cabeçalho" : "corpo"}`, text: text });
    }
  };
  visit(components, "");
  return out;
}

type OrgGate =
  /** `userId` is only used in the audit of write actions (#3635). */
  | { autorizado: true; orgId: string; userId: string; idioma: Idioma }
  | { autorizado: false; resposta: NextResponse };

/** Who can ────────────────────────────────────────────────────────────────── */
async function orgOrFail(requestId: string, role: "agent" | "admin"): Promise<OrgGate> {
  const authz = await requireRole(role, { requestId, resource: "channels_templates" });
  if (!authz.ok) return { autorizado: false, resposta: authz.response };
  return { autorizado: true, orgId: authz.org.orgId, userId: authz.user.id, idioma: authz.user.idioma };
}

export async function GET(): Promise<NextResponse> {
  const requestId = randomUUID();
  const r = await orgOrFail(requestId, "agent");
  if (!r.autorizado) return r.resposta;

  const session = await metaSessionForOrg(r.orgId);
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("meta_templates")
    .select(
      "name, language, status, category, rejected_reason, quality_score, parameter_format, contract_hash, components, synced_at, saved_values, channel_session_id, waba_id",
    )
    .eq("organization_id", r.orgId)
    .order("status")
    .order("name");

  if (error) return fail("internal_error", error.message, 500, { requestId });

  const templates: TemplateView[] = (data ?? []).map((row) => {
    const contrato = deriveTemplateContract({
      name: row.name,
      language: row.language,
      parameter_format: row.parameter_format,
      components: row.components as never,
    });
    return {
      name: row.name,
      language: row.language,
      status: row.status,
      category: row.category,
      // Also normalizes on READ: Meta's "NONE" may have been saved by
      // a version from before the fix, and an updated clone may still carry it.
      rejectedReason: normalizeRejectedReason(row.rejected_reason),
      qualityScore: row.quality_score,
      parameterFormat: contrato.parameterFormat,
      contractHash: row.contract_hash,
      syncedAt: row.synced_at,
      slots: contrato.slots.map((s) => ({
        key: s.key,
        expects: s.expects,
        onde: describeAddress(s.address),
        valueKey: slotKey(s.address, s.key),
      })),
      previews: textPreviews(row.components),
      // The raw DEFINITION, as the intermediated channel route already returns it.
      components: (row.components as unknown[]) ?? [],
      // Filtered by TODAY's contract: a saved link for a header that is no longer media
      // must not prefill anything.
      savedValues: (() => {
        const r = mesclarValoresSalvos(contrato, (row.saved_values ?? {}) as Record<string, unknown>, {});
        return r.ok ? r.valores : {};
      })(),
      // Same rule as `linhasDoModeloNaConexao`: official row = no connection
      // and this session's WABA.
      daConexao: !!session?.wabaId && row.channel_session_id === null && row.waba_id === session.wabaId,
    };
  });

  return ok({
    // `null` here isn't an "error": it's the state for someone without an ACTIVE official channel —
    // never connected, or connected and deleted — and the screen needs to distinguish it from …
    waba: session?.wabaId ?? null,
    templates,
  });
}

/**
 * The POST body. Without `acao`, it means SYNC — the contract the screen already used
 * (`{}`) before this slice, and changing it would break the "Sync" button in …
 */
const bodySchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("sincronizar") }),
  z.object({
    acao: z.literal("criar"),
    name: z.string().trim().min(1).max(512),
    language: z.string().trim().min(2).max(15),
    category: z.enum(["AUTHENTICATION", "MARKETING", "UTILITY"]).default("UTILITY"),
    components: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
  }),
  acaoEditarSchema,
  acaoApagarSchema,
]);

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const r = await orgOrFail(requestId, "admin");
  if (!r.autorizado) return r.resposta;
  const t = (text: string) => traduzir(text, r.idioma);

  const session = await metaSessionForOrg(r.orgId);
  if (!session?.wabaId) {
    return fail("invalid_request", "no_meta_channel", 400, { requestId });
  }

  // The credential comes from the SESSION the operator connected in the screen, with the environment only
  // as a FALLBACK — the same entry point `send`, `checkHealth`, and `fetchInboundMedia` already …
  const creds = await resolveMetaCreds(createAdminClient(), {
    organizationId: r.orgId,
    phoneNumberId: session.phoneNumberId ?? "",
  });
  if (!creds) return fail("invalid_request", "missing_meta_token", 400, { requestId });

  // The body is validated BEFORE talking to the platform: an invented `acao`
  // must not become "sync by default" or touch the account.
  const rawBody = (await req.json().catch(() => null)) as unknown;
  const parsed = bodySchema.safeParse(
    // No body means SYNC: that was the route contract before #3635 (POST
    // didn't even read the body), and an integration calling without a body must not get a 422.
    rawBody === null
      ? { acao: "sincronizar" }
      : typeof rawBody === "object" && !Array.isArray(rawBody)
        ? { acao: "sincronizar", ...rawBody }
        : {},
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Missing name, language, or content."), 422, { requestId });
  }
  const body = parsed.data;

  /** ALL LIMITS AND THE EXAMPLE FOR EACH VARIABLE ARE CHECKED HERE (#3635). */
  if (body.acao === "criar" || body.acao === "editar") {
    const conteudo = lerConteudo(body.components);
    const issue = problemasDoModelo({
      corpo: conteudo.body,
      cabecalhoTexto: conteudo.header?.texto ?? null,
      rodape: conteudo.footer,
      botoes: conteudo.botoes,
      exemplos: conteudo.exemplos,
    })[0];
    if (issue) {
      return fail("validation_failed", textoDoProblema(issue, t), 422, {
        requestId,
        details: {
          campo: issue.campo,
          atual: issue.atual,
          limite: issue.limite,
          excesso: issue.excesso,
          ...(issue.botao !== undefined ? { botao: issue.botao } : {}),
          ...(issue.variavel !== undefined ? { variavel: issue.variavel } : {}),
        },
      });
    }
  }

  try {
    // Management (edit/delete) needs this connection's `sessionRef`:
    if (body.acao !== "sincronizar" && !session.phoneNumberId) {
      return fail("failed_precondition", t("The official connection has no number saved."), 409, {
        requestId,
      });
    }

    if (body.acao === "editar" || body.acao === "apagar") {
      const escopo: EscopoDaGestao = {
        orgId: r.orgId,
        sessionId: session.id,
        sessionRef: session.phoneNumberId ?? "",
        wabaOficial: session.wabaId,
      };
      // The platform finds the template by NAME inside the official WABA.
      if ((await linhasDoModeloNaConexao(createAdminClient(), escopo, body)).length === 0) {
        return fail("not_found", t("This template doesn't belong to this connection's official account."), 404, { requestId });
      }
      const management = await executarGestao(metaCloudTemplateOps, createAdminClient(), escopo, body);
      if (!management.ok) {
        // Deleting a template in use would make the follow-up step skip and the agent
        // fail to send, silently. The screen shows WHERE and asks for confirmation.
        return fail("template_in_use", t("This template is in use. Confirm to delete it anyway."), 409, {
          requestId,
          details: {
            usos: management.usos.map((u) => `${u.tipo === "fluxo" ? t("Follow-up") : t("Agent")} «${u.nome}»`),
          },
        });
      }
      await audit({
        action: management.acao === "editar" ? "template.updated" : "template.deleted",
        actorUserId: r.userId,
        organizationId: r.orgId,
        resourceType: "channel_session",
        resourceId: session.id,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    if (body.acao === "criar") {
      // The platform validates the name format and returns the reason with a code. We don't
      // duplicate the rule: copied rules age separately from their source.
      await metaCloudTemplateOps.create({
        organizationId: r.orgId,
        sessionRef: session.phoneNumberId ?? "",
        draft: {
          name: body.name,
          language: body.language,
          category: body.category,
          components: body.components,
        },
      });
      await audit({
        action: "template.created",
        actorUserId: r.userId,
        organizationId: r.orgId,
        resourceType: "channel_session",
        resourceId: session.id,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    // Always sync — even after creating: a definition is born in
    // review, and the operator needs to SEE that it exists and is pending.
    const counts = await syncTemplates({
      organizationId: r.orgId,
      wabaId: session.wabaId,
      token: creds.token,
      graphVersion: creds.graphVersion,
    });
    return ok(counts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "sync_failed";
    // Template management permission (`whatsapp_business_management`) is an ACTIONABLE issue
    // and must not come back as a vague "it didn't work":
    if (erroDePermissaoDeGestao(err)) {
      return fail(
        "forbidden",
        t(
          "The WhatsApp account doesn't allow managing templates through this connection. The whatsapp_business_management permission is missing in the Meta app.",
        ),
        403,
        { requestId },
      );
    }
    // A connection without an account/token isn't a platform failure; it's a PRECONDITION of our
    // configuration: 409 with the reason, not 502 asking the operator to try again.
    if (msg.startsWith("meta_modelo_sem_waba")) {
      return fail(
        "failed_precondition",
        t("This official connection has no WhatsApp account (WABA) saved. Reconnect the number."),
        409,
        { requestId },
      );
    }
    if (msg.startsWith("meta_modelo_sem_credencial")) {
      return fail(
        "failed_precondition",
        t("This official connection has no token to manage templates. Reconnect the number."),
        409,
        { requestId },
      );
    }
    // A Graph API failure becomes a readable screen message, not a silent 500 — the
    // operator needs to know whether it's an expired token, wrong WABA, or network issue.
    return fail("internal_error", msg, 502, {
      requestId,
    });
  }
}

/**
 * Saves a template's media link so the closed-window panel can prefill it
 * for the next send. An empty value forgets the link.
 */
export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const r = await orgOrFail(requestId, "admin");
  if (!r.autorizado) return r.resposta;

  const body = (await req.json().catch(() => null)) as {
    name?: unknown;
    language?: unknown;
    values?: unknown;
  } | null;
  const values = body?.values;
  if (
    typeof body?.name !== "string" ||
    typeof body?.language !== "string" ||
    !values ||
    typeof values !== "object" ||
    Array.isArray(values) ||
    !Object.values(values).every((v) => typeof v === "string")
  ) {
    return fail("validation_failed", "esperado { name, language, values: { chave: link } }", 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data: rows, error } = await admin
    .from("meta_templates")
    .select("id, name, language, parameter_format, components, saved_values")
    .eq("organization_id", r.orgId)
    .eq("name", body.name)
    .eq("language", body.language);
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!rows || rows.length === 0) {
    return fail("not_found", "template not found", 404, { requestId });
  }

  // Check EVERYTHING before writing any row: refusing the second after
  // saving the first would leave the numbers out of sync.
  const plans: Array<{ id: string; valores: Record<string, string> }> = [];
  for (const row of rows) {
    const contrato = deriveTemplateContract({
      name: row.name,
      language: row.language,
      parameter_format: row.parameter_format,
      components: row.components as never,
    });
    const m = mesclarValoresSalvos(
      contrato,
      (row.saved_values ?? {}) as Record<string, unknown>,
      values as Record<string, string>,
    );
    if (!m.ok) {
      return fail("validation_failed", m.motivo, 422, { requestId, details: { chave: m.chave } });
    }
    plans.push({ id: row.id, valores: m.valores });
  }

  for (const plano of plans) {
    const { error: error } = await admin
      .from("meta_templates")
      .update({ saved_values: plano.valores })
      .eq("organization_id", r.orgId)
      .eq("id", plano.id);
    if (error) return fail("internal_error", error.message, 500, { requestId });
  }

  return ok({ savedValues: plans[0]!.valores });
}
