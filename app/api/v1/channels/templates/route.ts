import { requireSupportWrite } from "@/lib/impersonate/support";
/**
  * GET /api/v1/channels/templates — the local mirror + the DERIVED CONTRACT for each one.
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

/** A template ready for the screen: Meta's data + the derived contract. */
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
    /** Text of each parameterized component, COMPLETE and exactly once. */
  previews: Array<{ onde: string; text: string }>;
    /** The raw definition — the source of the text sent in the message body. */
  components: unknown[];
  /**
      * Media links the operator saved for this template, under the
      * `template_values` key. The closed-window panel pre-fills these.
   */
  savedValues: Record<string, string>;
  /**
      * The template belongs to THIS connection's OFFICIAL ACCOUNT — the only one this screen can
      * edit or delete. The mirror covers the entire organization:
   */
  daConexao: boolean;
}

/** Placeholder text, flattened (including text inside carousel cards). */
function textPreviews(components: unknown): Array<{ onde: string; text: string }> {
  const out: Array<{ onde: string; text: string }> = [];
  const visita = (lista: unknown, prefixo: string) => {
    if (!Array.isArray(lista)) return;
    for (const c of lista as Array<Record<string, unknown>>) {
      const tipo = String(c.type ?? "").toUpperCase();
      if (Array.isArray(c.cards)) {
        (c.cards as Array<Record<string, unknown>>).forEach((card, i) =>
          visita(card.components, `card ${i + 1} › `),
        );
        continue;
      }
      const texto = typeof c.text === "string" ? c.text : "";
      if (!texto.includes("{{")) continue;
      out.push({ onde: `${prefixo}${tipo === "HEADER" ? "cabeçalho" : "corpo"}`, text: texto });
    }
  };
  visita(components, "");
  return out;
}

type OrgGate =
    /** `userId` is only used to audit write actions (#3635). */
  | { autorizado: true; orgId: string; userId: string; idioma: Idioma }
  | { autorizado: false; resposta: NextResponse };

/** Who can ────────────────────────────────────────────────────────────────── */
async function orgOrFail(requestId: string, papel: "agent" | "admin"): Promise<OrgGate> {
  const authz = await requireRole(papel, { requestId, resource: "channels_templates" });
  if (!authz.ok) return { autorizado: false, resposta: authz.response };
  return { autorizado: true, orgId: authz.org.orgId, userId: authz.user.id, idioma: authz.user.idioma };
}

export async function GET(): Promise<NextResponse> {
  const requestId = randomUUID();
  const r = await orgOrFail(requestId, "agent");
  if (!r.autorizado) return r.resposta;

  const sessao = await metaSessionForOrg(r.orgId);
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
            // Normalize on READ too: Meta's "NONE" may have been stored by
            // a version before the fix, and an upgraded clone still has it.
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
            // The raw DEFINITION, as the intermediary-channel route already returns it.
      components: (row.components as unknown[]) ?? [],
            // Filtered against TODAY'S contract: a saved link for a header that is no longer
            // media must not prefill anything.
      savedValues: (() => {
        const r = mesclarValoresSalvos(contrato, (row.saved_values ?? {}) as Record<string, unknown>, {});
        return r.ok ? r.valores : {};
      })(),
            // Same rule as `linhasDoModeloNaConexao`: an official row has no connection
            // and belongs to this session's WABA.
      daConexao: !!sessao?.wabaId && row.channel_session_id === null && row.waba_id === sessao.wabaId,
    };
  });

  return ok({
        // `null` here isn't an "error": it's the state of an organization without an ACTIVE official channel —
        // never connected, or connected and deleted — and the screen must distinguish it from …
    waba: sessao?.wabaId ?? null,
    templates,
  });
}

/**
  * The POST body. Without `acao`, it means SYNC — the screen's existing contract
  * (`{}`) since before this slice; changing it would break the "Sync" button …
 */
const corpoSchema = z.discriminatedUnion("acao", [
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
  const t = (texto: string) => traduzir(texto, r.idioma);

  const sessao = await metaSessionForOrg(r.orgId);
  if (!sessao?.wabaId) {
    return fail("invalid_request", "no_meta_channel", 400, { requestId });
  }

    // The credential comes from the SESSION the operator connected on the screen, with the environment only
    // as a FALLBACK — the same path already used by `send`, `checkHealth`, and `fetchInboundMedia` …
  const creds = await resolveMetaCreds(createAdminClient(), {
    organizationId: r.orgId,
    phoneNumberId: sessao.phoneNumberId ?? "",
  });
  if (!creds) return fail("invalid_request", "missing_meta_token", 400, { requestId });

    // Validate the body BEFORE contacting the platform: an invented `acao` must not
    // silently become "sync by default" or touch the account.
  const cru = (await req.json().catch(() => null)) as unknown;
  const parsed = corpoSchema.safeParse(
        // No body means SYNC: that was the route's contract before #3635 (POST
        // didn't read the body), and bodyless integrations must not start receiving 422.
    cru === null
      ? { acao: "sincronizar" }
      : typeof cru === "object" && !Array.isArray(cru)
        ? { acao: "sincronizar", ...cru }
        : {},
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Missing name, language, or content."), 422, { requestId });
  }
  const corpo = parsed.data;

  /** LIMITS AND AN EXAMPLE FOR EACH VARIABLE ARE CHECKED HERE (#3635). */
  if (corpo.acao === "criar" || corpo.acao === "editar") {
    const conteudo = lerConteudo(corpo.components);
    const problema = problemasDoModelo({
      corpo: conteudo.body,
      cabecalhoTexto: conteudo.header?.texto ?? null,
      rodape: conteudo.footer,
      botoes: conteudo.botoes,
      exemplos: conteudo.exemplos,
    })[0];
    if (problema) {
      return fail("validation_failed", textoDoProblema(problema, t), 422, {
        requestId,
        details: {
          campo: problema.campo,
          atual: problema.atual,
          limite: problema.limite,
          excesso: problema.excesso,
          ...(problema.botao !== undefined ? { botao: problema.botao } : {}),
          ...(problema.variavel !== undefined ? { variavel: problema.variavel } : {}),
        },
      });
    }
  }

  try {
        // Template management (edit/delete) requires this connection's `sessionRef`:
    if (corpo.acao !== "sincronizar" && !sessao.phoneNumberId) {
      return fail("failed_precondition", t("The official connection has no number saved."), 409, {
        requestId,
      });
    }

    if (corpo.acao === "editar" || corpo.acao === "apagar") {
      const escopo: EscopoDaGestao = {
        orgId: r.orgId,
        sessionId: sessao.id,
        sessionRef: sessao.phoneNumberId ?? "",
        wabaOficial: sessao.wabaId,
      };
            // The platform finds the template by NAME within the official WABA.
      if ((await linhasDoModeloNaConexao(createAdminClient(), escopo, corpo)).length === 0) {
        return fail("not_found", t("This template doesn't belong to this connection's official account."), 404, { requestId });
      }
      const gestao = await executarGestao(metaCloudTemplateOps, createAdminClient(), escopo, corpo);
      if (!gestao.ok) {
                // Deleting a template in use would make the follow-up step skip and the agent
                // silently fail to send. The screen shows WHERE it is used and asks for confirmation.
        return fail("template_in_use", t("This template is in use. Confirm to delete it anyway."), 409, {
          requestId,
          details: {
            usos: gestao.usos.map((u) => `${u.tipo === "fluxo" ? t("Follow-up") : t("Agent")} «${u.nome}»`),
          },
        });
      }
      await audit({
        action: gestao.acao === "editar" ? "template.updated" : "template.deleted",
        actorUserId: r.userId,
        organizationId: r.orgId,
        resourceType: "channel_session",
        resourceId: sessao.id,
        requestId,
        metadata: { name: corpo.name, language: corpo.language },
      });
    }

    if (corpo.acao === "criar") {
            // The platform validates the name format and returns a reason code. We don't
            // duplicate the rule: copied rules drift from their source over time.
      await metaCloudTemplateOps.create({
        organizationId: r.orgId,
        sessionRef: sessao.phoneNumberId ?? "",
        draft: {
          name: corpo.name,
          language: corpo.language,
          category: corpo.category,
          components: corpo.components,
        },
      });
      await audit({
        action: "template.created",
        actorUserId: r.userId,
        organizationId: r.orgId,
        resourceType: "channel_session",
        resourceId: sessao.id,
        requestId,
        metadata: { name: corpo.name, language: corpo.language },
      });
    }

        // Always sync — even after creation: the definition starts in
        // review, and the operator needs to SEE that it exists and is pending.
    const counts = await syncTemplates({
      organizationId: r.orgId,
      wabaId: sessao.wabaId,
      token: creds.token,
      graphVersion: creds.graphVersion,
    });
    return ok(counts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "sync_failed";
        // Template-management permission (`whatsapp_business_management`) is an ACTIONABLE issue
        // and must not be returned as "something went wrong":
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
        // configuration: return 409 with the reason, not 502 asking to retry.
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
        // Graph API failures become readable messages on screen, not a silent 500 — the
        // operator needs to know whether it's an expired token, wrong WABA, or network.
    return fail("internal_error", msg, 502, {
      requestId,
    });
  }
}

/**
  * Saves a template's media link so the closed-window panel can
  * prefill it on the next send. An empty value forgets the link.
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
  const valores = body?.values;
  if (
    typeof body?.name !== "string" ||
    typeof body?.language !== "string" ||
    !valores ||
    typeof valores !== "object" ||
    Array.isArray(valores) ||
    !Object.values(valores).every((v) => typeof v === "string")
  ) {
    return fail("validation_failed", "esperado { name, language, values: { chave: link } }", 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data: linhas, error } = await admin
    .from("meta_templates")
    .select("id, name, language, parameter_format, components, saved_values")
    .eq("organization_id", r.orgId)
    .eq("name", body.name)
    .eq("language", body.language);
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!linhas || linhas.length === 0) {
    return fail("not_found", "template not found", 404, { requestId });
  }

    // Validate EVERYTHING before writing any row: rejecting the second after
    // saving the first would leave the numbers inconsistent.
  const planos: Array<{ id: string; valores: Record<string, string> }> = [];
  for (const linha of linhas) {
    const contrato = deriveTemplateContract({
      name: linha.name,
      language: linha.language,
      parameter_format: linha.parameter_format,
      components: linha.components as never,
    });
    const m = mesclarValoresSalvos(
      contrato,
      (linha.saved_values ?? {}) as Record<string, unknown>,
      valores as Record<string, string>,
    );
    if (!m.ok) {
      return fail("validation_failed", m.motivo, 422, { requestId, details: { chave: m.chave } });
    }
    planos.push({ id: linha.id, valores: m.valores });
  }

  for (const plano of planos) {
    const { error: erro } = await admin
      .from("meta_templates")
      .update({ saved_values: plano.valores })
      .eq("organization_id", r.orgId)
      .eq("id", plano.id);
    if (erro) return fail("internal_error", erro.message, 500, { requestId });
  }

  return ok({ savedValues: planos[0]!.valores });
}
