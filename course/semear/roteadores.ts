import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, assertNoError } from "../semear-demonstracao";

const ROUTER = "d1130000-0000-4000-8000-000000000001";

const CREATED_IN_LESSONS = ["Triagem do WhatsApp"];

export async function clear(c: Context) {
  const { db, org } = c;
  assertNoError(await db.from("ai_routers").delete().eq("organization_id", org).eq("id", ROUTER), "limpar roteador");
  assertNoError(
    await db
      .from("ai_routers")
      .delete()
      .eq("organization_id", org)
      .in("name", CREATED_IN_LESSONS.flatMap((n) => [n, demo(n)])),
    "limpar roteadores das lições",
  );
}

export async function seed(c: Context) {
  const { db, org, sessao: session, agenteId: agentId } = c;
  await clear(c);

  assertNoError(
    await db.from("ai_routers").insert({
      id: ROUTER,
      organization_id: org,
      name: demo("Triagem da recepção"),
      channel_session_id: session,
      is_active: false,
      fallback_agent_id: agentId,
      config: { sticky: true, min_confidence: 0.6, context_message_count: 8 },
      created_by: c.pessoa.helena,
    }),
    "roteador da recepção",
  );
}
