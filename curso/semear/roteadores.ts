/**
 * Semente do módulo "Roteadores" (Agente de IA › Ver tudo em IA › Roteadores,
 * /app/ai/routers):
 */
import { textoDaDemonstracao as demo } from "../espanhol-demonstracao";
import { type Contexto, semErro } from "../semear-demonstracao";

const ROTEADOR = "d1130000-0000-4000-8000-000000000001";

/** Nomes que as lições criam pela tela: apagados aqui para cada lição partir do mesmo estado. */
const CRIADAS_NAS_LICOES = ["Triagem do WhatsApp"];

/**
 * A base chama antes de QUALQUER aula. A lição de criar clica em "Criar roteador" de verdade, e o
 * POST não manda `is_active`: o roteador nasce LIGADO no número da recepção e mudaria outras telas.
 */
export async function limpar(c: Contexto) {
  const { db, org } = c;
  // apagar o roteador leva junto, por cascata, as intenções (ai_router_members)
  semErro(await db.from("ai_routers").delete().eq("organization_id", org).eq("id", ROTEADOR), "limpar roteador");
  semErro(
    await db
      .from("ai_routers")
      .delete()
      .eq("organization_id", org)
      .in("name", CRIADAS_NAS_LICOES.flatMap((n) => [n, demo(n)])),
    "limpar roteadores das lições",
  );
}

export async function semear(c: Contexto) {
  const { db, org, sessao, agenteId } = c;
  await limpar(c);

  semErro(
    await db.from("ai_routers").insert({
      id: ROTEADOR,
      organization_id: org,
      name: demo("Triagem da recepção"),
      channel_session_id: sessao,
      is_active: false,
      // a Bia atende o que nenhuma intenção pegar
      fallback_agent_id: agenteId,
      // o que a tela grava ao criar (NEW_ROUTER_CONTEXT_MESSAGES = 8), classificador em "Automático"
      config: { sticky: true, min_confidence: 0.6, context_message_count: 8 },
      created_by: c.pessoa.helena,
    }),
    "roteador da recepção",
  );
}
