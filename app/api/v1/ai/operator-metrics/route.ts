/** GET /api/v1/ai/operator-metrics — the role that organizes the system, measured. */
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Fixed window. A period selector here would be configuration before there's usage. */
const WINDOW_DAYS = 30;

/**
 * WHICH agent. The panel that consumes this lives in `/app/ai/agents/[id]` and its
 * sentences tell you to act on THAT agent ("flag below").
 */
const querySchema = z.object({ agent_id: z.string().uuid().optional() });

export async function GET(req: Request): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_operator_metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid filters."), 422, {
      details: parsed.error.flatten(),
    });
  }
  const screenAgent = parsed.data.agent_id ?? null;

  const db = await createClient();

  // The requested agent must belong to the session's organization. The filter by
  // `organization_id` below already prevents reading someone else's turn, but without this check …
  if (screenAgent !== null) {
    const { data: agent, error } = await db
      .from("ai_agents")
      .select("id")
      .eq("id", screenAgent)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (error) return fail("read_failed", error.message, 500);
    if (!agent) return fail("not_found", t("Agent not found."), 404);
  }

  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  /** A count, without bringing any rows (`head: true`). */
  async function count(
    apply: (q: ReturnType<typeof base>) => ReturnType<typeof base>,
  ): Promise<number> {
    const { count, error } = await apply(base());
    if (error) throw new Error(error.message);
    return count ?? 0;
  }
  function base() {
    const q = db
      .from("event_log")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org!.orgId)
      .eq("event_type", "agent.operator_turn")
      .gte("created_at", since);
    // The key is the one `registrarDesfecho` writes. Filtering by one nobody
    // writes matches zero rows and the panel zeroes out silently — worse than aggregating.
    return screenAgent === null ? q : q.eq("payload->>agent_id", screenAgent);
  }

  try {
    const [turns, acted, withPromise, assumed, withoutOwner, withoutTool] = await Promise.all([
      count((q) => q),
      // At least one tool called. The first element existing is the cheapest
      // "non-empty array" test PostgREST offers.
      count((q) => q.not("payload->ferramentas_chamadas->>0", "is", null)),
      count((q) => q.not("payload->>promessas_declaradas", "eq", "0")),
      count((q) => q.not("payload->>promessa_assumida_por", "is", null)),
      count((q) => q.not("payload->>promessa_sem_dono_porque", "is", null)),
      count((q) => q.eq("payload->>promessa_sem_dono_porque", "operador_sem_ferramentas")),
    ]);

    return ok({
      dias: WINDOW_DAYS,
      turnos: turns,
      agiu: acted,
      promessas: { declaradas: withPromise, assumidas: assumed, semDono: withoutOwner },
      // "Wanted to act and couldn't": the role ran, there was a promise, and it had
      // no capability flagged.
      quisAgirENaoPode: withoutTool,
    });
  } catch (err) {
    return fail("read_failed", err instanceof Error ? err.message : t("failed to read"), 500);
  }
}
