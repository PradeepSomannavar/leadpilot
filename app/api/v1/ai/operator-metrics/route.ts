/** GET /api/v1/ai/operator-metrics — o papel que organiza o sistema, medido. */
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Janela fixa. Um seletor de período aqui seria configuração antes de haver uso. */
const DIAS = 30;

/**
 * QUAL agente. O painel que consome isto vive em `/app/ai/agents/[id]` e as
 * frases dele mandam agir sobre AQUELE agente ("marcar abaixo").
 */
const querySchema = z.object({ agent_id: z.string().uuid().optional() });

export async function GET(req: Request): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_operator_metrics" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid filters."), 422, {
      details: parsed.error.flatten(),
    });
  }
  const agenteDaTela = parsed.data.agent_id ?? null;

  const db = await createClient();

  // O agente pedido tem de ser da organização da sessão. O filtro por
  // `organization_id` abaixo já impede ler turno alheio, mas sem esta conferência …
  if (agenteDaTela !== null) {
    const { data: agente, error } = await db
      .from("ai_agents")
      .select("id")
      .eq("id", agenteDaTela)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (error) return fail("read_failed", error.message, 500);
    if (!agente) return fail("not_found", t("Agent not found."), 404);
  }

  const desde = new Date(Date.now() - DIAS * 24 * 60 * 60 * 1000).toISOString();

  /** Uma contagem, sem trazer linha nenhuma (`head: true`). */
  async function contar(
    aplicar: (q: ReturnType<typeof base>) => ReturnType<typeof base>,
  ): Promise<number> {
    const { count, error } = await aplicar(base());
    if (error) throw new Error(error.message);
    return count ?? 0;
  }
  function base() {
    const q = db
      .from("event_log")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org!.orgId)
      .eq("event_type", "agent.operator_turn")
      .gte("created_at", desde);
    // A chave é a que `registrarDesfecho` grava. Filtrar por uma que ninguém
    // escreve casa zero linha e o painel zera em silêncio — pior que agregar.
    return agenteDaTela === null ? q : q.eq("payload->>agent_id", agenteDaTela);
  }

  try {
    const [turnos, agiu, comPromessa, assumidas, semDono, semFerramenta] = await Promise.all([
      contar((q) => q),
      // Pelo menos uma ferramenta chamada. O primeiro elemento existir é o teste
      // mais barato de "array não vazio" que o PostgREST oferece.
      contar((q) => q.not("payload->ferramentas_chamadas->>0", "is", null)),
      contar((q) => q.not("payload->>promessas_declaradas", "eq", "0")),
      contar((q) => q.not("payload->>promessa_assumida_por", "is", null)),
      contar((q) => q.not("payload->>promessa_sem_dono_porque", "is", null)),
      contar((q) => q.eq("payload->>promessa_sem_dono_porque", "operador_sem_ferramentas")),
    ]);

    return ok({
      dias: DIAS,
      turnos,
      agiu,
      promessas: { declaradas: comPromessa, assumidas, semDono },
      // "Quis agir e não pôde": o papel rodou, havia promessa, e ele não tinha
      // nenhuma capacidade marcada.
      quisAgirENaoPode: semFerramenta,
    });
  } catch (err) {
    return fail("read_failed", err instanceof Error ? err.message : t("failed to read"), 500);
  }
}
