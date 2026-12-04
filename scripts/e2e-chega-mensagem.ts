

import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("e2e-chega-mensagem", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

async function main(): Promise<void> {
  const [conversationId, bodyLocal] = process.argv.slice(2);
  if (!conversationId || !bodyLocal) {
    throw new Error("uso: e2e-chega-mensagem.ts <conversation_id> <corpo>");
  }



  const { data: conv, error: eConv } = await admin
    .from("conversations")
    .select("id, organization_id, channel_session_id, contact_id")
    .eq("id", conversationId)
    .single();
  if (eConv || !conv) throw new Error(`conversa: ${eConv?.message ?? "não encontrada"}`);

  const c = conv as {
    id: string;
    organization_id: string;
    channel_session_id: string;
    contact_id: string;
  };

  const { error: eMsg } = await admin.from("messages").insert({
    organization_id: c.organization_id,
    conversation_id: c.id,
    channel_session_id: c.channel_session_id,
    contact_id: c.contact_id,
    external_id: `e2e-tempo-real-${Date.now()}`,
    direction: "inbound",
    type: "text",
    body: bodyLocal,
    status: "delivered",
  } as never);
  if (eMsg) throw new Error(`mensagem: ${eMsg.message}`);

  const nowLocal = new Date().toISOString();
  const { error: eConvUpd } = await admin
    .from("conversations")
    .update({ last_message_at: nowLocal, last_inbound_at: nowLocal, last_message_preview: bodyLocal } as never)
    .eq("id", c.id);
  if (eConvUpd) throw new Error(`carimbo: ${eConvUpd.message}`);

  console.info(`[e2e-chega-mensagem] entregue em ${c.id}: ${bodyLocal}`);
}

main().catch((err: unknown) => {
  console.error(`\n❌ ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
