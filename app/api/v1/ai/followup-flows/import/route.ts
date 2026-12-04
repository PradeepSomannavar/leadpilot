import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followup-flows/import — creates a flow from an exported
 * FILE (manager+). Body:
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { MAX_FOLLOWUP_FLOW_NAME } from "@/lib/followup/nome-da-copia";
import {
  TAMANHO_MAXIMO_DO_ARQUIVO,
  arquivoDeFluxoSchema,
  nomeDoImportado,
  problemasDoArquivo,
  reconciliarComAConta,
  zodNoIdioma,
} from "@/lib/followup/portabilidade";
import { contextoDaConta } from "@/lib/followup/portabilidade-db";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  file: z.unknown(),
  /** Rename at import time (the file's name applies when absent). */
  name: z.string().trim().min(1).max(MAX_FOLLOWUP_FLOW_NAME).optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "followup_flows" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const upload = await readSizeLimitedBody(req, TAMANHO_MAXIMO_DO_ARQUIVO, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("File too large for a flow (512 KB maximum)."),
  });
  if (!upload.ok) return upload.response;

  let text: string;
  try {
    text = await upload.corpo.text();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const body = bodySchema.safeParse(raw, zodNoIdioma(authz.user.idioma));
  if (!body.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: { problemas: problemasDoArquivo(body.error) },
    });
  }

  const file = arquivoDeFluxoSchema.safeParse(body.data.file, zodNoIdioma(authz.user.idioma));
  if (!file.success) {
    return fail(
      "invalid_flow_file",
      t("The file is not a valid flow. Check the items below and try again."),
      422,
      { requestId, details: { problemas: problemasDoArquivo(file.error) } },
    );
  }

  const surface = file.data.flow.surface ?? "followup";
  // The service script is an optional installation module: when off, the door
  // doesn't exist — the same response as `POST /followup-flows`.
  if (
    surface === "atendimento" &&
    !(await moduloLigado(createAdminClient(), "fluxos_atendimento"))
  ) {
    return fail(
      "module_disabled",
      t(
        "This file is a service flow, and service flows are turned off in this installation.",
      ),
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  let account;
  try {
    account = await contextoDaConta(supabase, createAdminClient(), activeOrg.orgId);
  } catch (err) {
    return fail(
      "internal_error",
      err instanceof Error ? err.message : "import_context_failed",
      500,
      {
        requestId,
      },
    );
  }

  const result = reconciliarComAConta(file.data, account);
  const name = nomeDoImportado(body.data.name ?? file.data.flow.name, account.flows.values());

  const { data: created, error: insErr } = await supabase
    .from("followup_flow_pointers")
    .insert({
      organization_id: activeOrg.orgId,
      name: name,
      status: "draft",
      draft_graph: result.graph,
      trigger_config: result.trigger_config,
      handoff_policy: file.data.flow.handoff_policy,
      send_when_assigned: file.data.flow.send_when_assigned,
      surface,
    })
    .select("*")
    .single();

  if (insErr || !created) {
    if (insErr?.code === "23505") {
      return fail("conflict", t("A flow with this name already exists."), 409, { requestId });
    }
    return fail("internal_error", insErr?.message ?? "followup_flow_import_failed", 500, {
      requestId,
    });
  }

  void audit({
    action: "followup_flow.imported",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "followup_flow_pointer",
    resourceId: created.id,
    requestId,
    // Counts and codes, never the flow messages' text.
    metadata: {
      name: name,
      surface,
      nodes: result.graph.nodes.length,
      edges: result.graph.edges.length,
      trigger_kind: result.trigger_config.kind,
      pendencias: result.pendencias.map((p) => p.codigo),
    },
  });

  return ok({ flow: created, pendencias: result.pendencias }, { requestId, status: 201 });
}
