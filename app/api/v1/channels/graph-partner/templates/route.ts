import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/channels/graph-partner/templates — this connection's mirror, with slots.
 * POST /api/v1/channels/graph-partner/templates — syncs, CREATES, EDITS, or DELETES.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { graphPartnerChannelEnabled } from "@/lib/channels/partner-graph/credentials";
import { findGraphPartnerSession } from "@/lib/channels/partner-graph/session";
import { deleteActionSchema, editActionSchema, executeManagement } from "@/lib/channels/template-management";
import { slotKey } from "@/lib/channels/meta/build-components";
import { hashContract } from "@/lib/channels/meta/contract-hash";
import { deriveTemplateContract, describeAddress } from "@/lib/channels/meta/template-contract";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The POST body. `components` travels raw to the platform — it validates
 * the format and returns the reason;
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
  // Edit and delete through the screen (see lib/channels/template-management.ts). Both
  // require name + language: this pair identifies the VARIANT on the platform.
  editActionSchema,
  deleteActionSchema,
]);

interface Contexto {
  orgId: string;
  userId: string;
  sessionId: string;
  sessionRef: string;
  provider: ChannelProvider;
  idioma: Idioma;
}

/** Switch + role + connection, or the ready-to-send error response. */
async function contexto(
  requestId: string,
  role: "agent" | "admin",
): Promise<{ ok: true; ctx: Contexto } | { ok: false; res: Response }> {
  if (!graphPartnerChannelEnabled()) {
    return { ok: false, res: fail("not_found", "not found", 404, { requestId }) };
  }
  const authz = await requireRole(role, { requestId, resource: "channels_graph_partner_templates" });
  if (!authz.ok) return { ok: false, res: authz.response };
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const admin = createAdminClient();
  const session = await findGraphPartnerSession(admin, orgId);
  if (!session || session.archivedAt) {
    return {
      ok: false,
      res: fail("not_found", t("No active partner connection."), 404, { requestId }),
    };
  }

  const { data: row } = await admin
    .from("channel_sessions")
    // The ref COLUMNS come from the seam — writing them by hand here names providers.
    .select(`id, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", orgId)
    .eq("id", session.id)
    .maybeSingle();

  const provider = ((row?.provider as string) ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider;
  const sessionRef = row ? resolveSessionRef(row as unknown as ChannelSessionRef) : null;
  if (!sessionRef) {
    return {
      ok: false,
      res: fail("failed_precondition", t("Connection has no usable identifier."), 409, { requestId }),
    };
  }

  return {
    ok: true,
    ctx: {
      orgId,
      userId: authz.user.id,
      sessionId: session.id,
      sessionRef,
      provider,
      idioma: authz.user.idioma,
    },
  };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const r = await contexto(requestId, "agent");
  if (!r.ok) return r.res;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("meta_templates")
    .select("name, language, status, category, rejected_reason, components, parameter_format, synced_at")
    .eq("organization_id", r.ctx.orgId)
    .eq("channel_session_id", r.ctx.sessionId)
    .order("status")
    .order("name");

  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(
    {
      templates: (data ?? []).map((row) => {
        const contrato = deriveTemplateContract({
          name: row.name as string,
          language: row.language as string,
          parameter_format: (row.parameter_format as string | null) ?? undefined,
          components: row.components as never,
        });
        return {
          name: row.name as string,
          language: row.language as string,
          status: row.status as string,
          category: (row.category as string | null) ?? null,
          rejectedReason: (row.rejected_reason as string | null) ?? null,
          syncedAt: row.synced_at as string,
          components: (row.components as unknown[]) ?? [],
          // The SAME derivation as the official channel route: this is where the closed-window
          // selector builds the fields, with the key the sender checks.
          slots: contrato.slots.map((s) => ({
            key: s.key,
            expects: s.expects,
            onde: describeAddress(s.address),
            valueKey: slotKey(s.address, s.key),
          })),
        };
      }),
    },
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const r = await contexto(requestId, "admin");
  if (!r.ok) return r.res;
  const t = (text: string) => translate(text, r.ctx.idioma);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("Missing name, language, or content."), 422, { requestId });
  }
  const body = parsed.data;

  const adapter = getAdapter(r.ctx.provider);
  if (!adapter.templates) {
    return fail("not_implemented", t("This channel doesn't manage definitions."), 501, { requestId });
  }

  try {
    if (body.acao === "editar" || body.acao === "apagar") {
      const management = await executeManagement(
        adapter.templates,
        createAdminClient(),
        { orgId: r.ctx.orgId, sessionId: r.ctx.sessionId, sessionRef: r.ctx.sessionRef },
        body,
      );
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
        actorUserId: r.ctx.userId,
        organizationId: r.ctx.orgId,
        resourceType: "channel_session",
        resourceId: r.ctx.sessionId,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    if (body.acao === "criar") {
      await adapter.templates.create({
        organizationId: r.ctx.orgId,
        sessionRef: r.ctx.sessionRef,
        draft: {
          name: body.name,
          language: body.language,
          category: body.category,
          components: body.components,
        },
      });
      await audit({
        action: "template.created",
        actorUserId: r.ctx.userId,
        organizationId: r.ctx.orgId,
        resourceType: "channel_session",
        resourceId: r.ctx.sessionId,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    // Always sync — even after creating: a definition is born in
    // review and the operator needs to SEE that it exists and is pending.
    const remotas = await adapter.templates.list({
      organizationId: r.ctx.orgId,
      sessionRef: r.ctx.sessionRef,
    });
    const admin = createAdminClient();
    const now = new Date().toISOString();

    let gravadas = 0;
    for (const tpl of remotas) {
      const parameterFormat = tpl.parameterFormat === "NAMED" ? "NAMED" : "POSITIONAL";
      const { error } = await admin.from("meta_templates").upsert(
        {
          organization_id: r.ctx.orgId,
          channel_session_id: r.ctx.sessionId,
          // The column name dates from when there was only one channel: here it
          // stores the CONNECTION identifier in the provider (sessionRef), as in the channel seam.
          waba_id: r.ctx.sessionRef,
          name: tpl.name,
          language: tpl.language,
          status: tpl.status,
          category: tpl.category,
          rejected_reason: tpl.rejectedReason ?? null,
          components: tpl.components,
          // REAL hash: it makes the preflight report "changed on the platform".
          contract_hash: hashContract(tpl.components, parameterFormat),
          parameter_format: parameterFormat,
          synced_at: now,
          updated_at: now,
        },
        { onConflict: "organization_id,waba_id,name,language" },
      );
      if (error) {
        logger.warn("[graph-partner/templates] upsert falhou", { name: tpl.name, detail: error.message });
        continue;
      }
      gravadas++;
    }

    return ok({ sincronizadas: gravadas, total: remotas.length }, { requestId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "erro";
    logger.error("[graph-partner/templates] falhou", { detail: msg, requestId });
    // The platform's message REACHES the operator: it distinguishes "invalid name"
    // from "account lacks permission". It never carries the token (sent in the header).
    return fail("upstream_error", msg, 502, { requestId });
  }
}
