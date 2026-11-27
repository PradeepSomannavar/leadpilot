/** GET /api/v1/ai/followup-flows/:id/export — the flow as a FILE (any member). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { idsCitados, montarArquivoDeFluxo, nomeDoArquivo } from "@/lib/followup/portabilidade";
import { nomesDaOrigem } from "@/lib/followup/portabilidade-db";
import { rascunhoDoFluxo } from "@/lib/followup/rascunho";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SOURCE_COLUMNS =
  "id, name, draft_graph, trigger_config, handoff_policy, send_when_assigned, surface, active_version_id";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteCtx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await requireRole("viewer", { requestId, resource: "followup_flows" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: source, error: fetchErr } = await supabase
    .from("followup_flow_pointers")
    .select(SOURCE_COLUMNS)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!source) return fail("not_found", t("Flow not found."), 404, { requestId });

  const rawDraft = await rascunhoDoFluxo(
    supabase,
    source as { draft_graph: unknown; active_version_id: string | null },
    activeOrg.orgId,
  );
  // Revalidates instead of trusting the column: `draft_graph` written outside (hand-made
  // SQL, old version) that fails the schema would generate a file that the …
  const graph = flowGraphSchema.safeParse(rawDraft);
  if (!graph.success) {
    return fail(
      "flow_empty",
      t(
        "This flow doesn't have enough boxes to export yet. Build the flow in the editor and save it first.",
      ),
      422,
      { requestId },
    );
  }

  const trigger = triggerConfigSchema.safeParse(source.trigger_config ?? { kind: "manual" });

  let names;
  try {
    names = await nomesDaOrigem(
      supabase,
      activeOrg.orgId,
      idsCitados(graph.data, trigger.success ? trigger.data : null),
    );
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "export_names_failed", 500, {
      requestId,
    });
  }

  const file = montarArquivoDeFluxo(
    {
      name: String(source.name),
      surface: (source.surface as string | null) ?? null,
      handoff_policy: String(source.handoff_policy ?? "pause"),
      send_when_assigned: source.send_when_assigned === true,
      trigger_config: source.trigger_config,
      graph: graph.data,
    },
    names,
    new Date(),
  );

  return ok({ file_name: nomeDoArquivo(String(source.name)), file: file }, { requestId });
}
