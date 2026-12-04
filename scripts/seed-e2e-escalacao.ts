
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import pg from "pg";

import { openCase } from "../lib/agent-engine/agent/human-cases";
import { performHumanHandoff } from "../lib/agent-engine/agent/human-handoff";
import { montarBriefingDaPassagem } from "../lib/escalacao/briefing-da-passagem";
import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

// `process.env` VENCE o `.env.local` (ver scripts/lib/env-de-teste.ts).
const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-escalacao", credentials);
const env = {
  NEXT_PUBLIC_SUPABASE_URL: credentials.url,
  SUPABASE_SERVICE_ROLE_KEY: credentials.serviceRole,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
  NEXT_PUBLIC_APP_URL: credentials.appUrl,
  SUPABASE_DB_URL: credentials.dbUrl,
} as Record<string, string>;

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL! });

const CREDS = path.join(process.cwd(), ".e2e-creds.json");
const PHONE = "+5531977776666";
const NAME_CONTACT = "Escalação E2E";
const TITLE_TICKET = "Desconto acima da alçada";
const BLOCK = "O cliente pede 20% e a política do agente vai até 10%.";

const logSilent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Parameters<typeof performHumanHandoff>[2]["log"];

async function idOf<T extends { id: string }>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  o: string,
): Promise<string> {
  const { data, error } = await p;
  if (error || !data) throw new Error(`${o}: ${error?.message ?? "sem linha"}`);
  return (data as T).id;
}

async function main(): Promise<void> {
  const creds = JSON.parse(fs.readFileSync(CREDS, "utf8")) as {
    org_id: string;
    users: Record<string, { id: string; email: string }>;
    [k: string]: unknown;
  };
  const orgId = creds.org_id;


  const { data: session } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId)
    .limit(1)
    .maybeSingle();
  const sessionId = session
    ? (session as { id: string }).id
    : await idOf(
        admin
          .from("channel_sessions")
          .insert({
            organization_id: orgId,
            waha_session_name: `e2e-escalacao-${Date.now()}`,
            webhook_secret_encrypted: "\\x00",
          })
          .select("id")
          .single(),
        "channel_sessions",
      );

  const { data: contactExisting } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("phone_number", PHONE)
    .maybeSingle();
  const contactId = contactExisting
    ? (contactExisting as { id: string }).id
    : await idOf(
        admin
          .from("contacts")
          .insert({
            organization_id: orgId,
            phone_number: PHONE,
            display_name: NAME_CONTACT,
            name: NAME_CONTACT,
          })
          .select("id")
          .single(),
        "contacts",
      );

  const { data: convExisting } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId)
    .maybeSingle();
  const conversationIdLocal = convExisting
    ? (convExisting as { id: string }).id
    : await idOf(
        admin
          .from("conversations")
          .insert({
            organization_id: orgId,
            contact_id: contactId,
            channel_session_id: sessionId,
            status: "ai_handling",
            assignee_kind: "ai",
            last_inbound_at: new Date().toISOString(),
          })
          .select("id")
          .single(),
        "conversations",
      );


  const { data: pipeline } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("is_default", { ascending: false })
    .limit(1)
    .maybeSingle();
  const pipelineId = (pipeline as { id: string } | null)?.id ?? null;
  let dealId: string | null = null;
  if (pipelineId) {
    const { data: stage } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", orgId)
      .eq("pipeline_id", pipelineId)
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle();
    const { data: dealExisting } = await admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", orgId)
      .eq("contact_id", contactId)
      .eq("status", "open")
      .maybeSingle();
    dealId = dealExisting
      ? (dealExisting as { id: string }).id
      : stage
        ? await idOf(
            admin
              .from("crm_leads")
              .insert({
                organization_id: orgId,
                pipeline_id: pipelineId,
                stage_id: (stage as { id: string }).id,
                contact_id: contactId,
                title: `Pedido de ${NAME_CONTACT}`,
                status: "open",
              })
              .select("id")
              .single(),
            "crm_leads",
          )
        : null;
  }


  await pool.query(`delete from agent_cases where organization_id = $1 and conversation_id = $2`, [
    orgId,
    conversationIdLocal,
  ]);
  await pool.query(
    `delete from conversation_notes where organization_id = $1 and conversation_id = $2`,
    [orgId, conversationIdLocal],
  );
  await pool.query(`delete from lead_checkpoints where organization_id = $1 and contact_id = $2`, [
    orgId,
    contactId,
  ]);


  await pool.query(
    `delete from agent_inbox_items
      where organization_id = $1
        and ((ref_kind = 'contact' and ref_id = $2) or (ref_kind = 'conversation' and ref_id = $3))`,
    [orgId, contactId, conversationIdLocal],
  );


  await pool.query(
    `delete from passagens_de_atendimento where organization_id = $1 and conversation_id = $2`,
    [orgId, conversationIdLocal],
  );


  if (dealId) {
    await pool.query(`delete from crm_lead_activities where organization_id = $1 and lead_id = $2`, [
      orgId,
      dealId,
    ]);
  }
  await pool.query(
    `update conversations set assigned_to_user_id = null, assignee_kind = 'ai', status = 'ai_handling' where id = $1`,
    [conversationIdLocal],
  );



  await pool.query(
    `insert into lead_checkpoints (organization_id, contact_id, job_id, commitments, objections, next_action, rolling_summary)
     values ($1, $2, null, $3::jsonb, $4::jsonb, $5, $6)`,
    [
      orgId,
      contactId,
      JSON.stringify(["enviar a tabela de preços"]),
      JSON.stringify(["achou o frete caro"]),
      "confirmar o volume do pedido",
      "Cliente quer 200 unidades e pediu desconto por volume.",
    ],
  );


  const ticket = await openCase(
    pool,
    { tenantId: orgId, conversationId: conversationIdLocal },
    {
      title: TITLE_TICKET,
      summary: "Cliente de 200 unidades pedindo 20% de desconto.",
      blocker: BLOCK,
    },
  );
  if (!ticket.ok) throw new Error(`openCase: ${ticket.error.code}`);


  await performHumanHandoff(
    pool,
    { tenantId: orgId, leadId: contactId, conversationId: conversationIdLocal },
    {
      reason: "desconto acima da alçada",
      conversationSummary: "Cliente quer 200 unidades e pediu 20% de desconto.",
      log: logSilent,
    },
  );


  const agentUserId = creds.users.agent!.id;
  await pool.query(
    `insert into attendant_availability (organization_id, user_id, is_available, capacity, last_heartbeat_at)
     values ($1, $2, true, 5, now())
     on conflict (organization_id, user_id)
     do update set is_available = true, capacity = 5, last_heartbeat_at = now()`,
    [orgId, agentUserId],
  );

  const { rows: state } = await pool.query<{
    force_human: boolean;
    bot_silenced_until: string | null;
  }>(
    `select c.force_human, v.bot_silenced_until
       from conversations v join contacts c on c.id = v.contact_id where v.id = $1`,
    [conversationIdLocal],
  );
  if (state[0]?.force_human !== true || state[0]?.bot_silenced_until === null) {
    throw new Error("as travas da passagem não ficaram ligadas — o cenário não vale");
  }

  const handoff = await seedHandoffWithContext(orgId, sessionId);

  const next = {
    ...creds,
    passagem: handoff,
    escalacao: {
      conversation_id: conversationIdLocal,
      contact_id: contactId,
      contact_name: NAME_CONTACT,
      lead_id: dealId,
      case_id: ticket.caseId,
      case_title: TITLE_TICKET,
      attendant_user_id: agentUserId,
    },
  };
  fs.writeFileSync(CREDS, JSON.stringify(next, null, 2));

  console.info(
    `[seed-escalacao] conversa=${conversationIdLocal} chamado=${ticket.caseId} negocio=${dealId ?? "(nenhum)"} — travas ligadas`,
  );
  await pool.end();
}


async function seedHandoffWithContext(
  orgId: string,
  sessionIdLocal: string,
): Promise<{
  conversation_id: string;
  contact_id: string;
  contact_name: string;
  motivo_frase: string;
  fala_do_cliente: string;
  tentativa: string;
}> {
  const PHONE_FROM_HANDOFF = "+5531955554444";
  const NAME_FROM_HANDOFF = "Passagem E2E";
  const SPEAKS_OF_CUSTOMER = "Isso não está resolvendo, quero falar com um atendente de verdade.";
  const ATTEMPT = "Ofereci o passo a passo do autoatendimento";

  const { data: contactExistingLocal } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("phone_number", PHONE_FROM_HANDOFF)
    .maybeSingle();
  const contactIdLocal = contactExistingLocal
    ? (contactExistingLocal as { id: string }).id
    : await idOf(
        admin
          .from("contacts")
          .insert({
            organization_id: orgId,
            phone_number: PHONE_FROM_HANDOFF,
            display_name: NAME_FROM_HANDOFF,
            name: NAME_FROM_HANDOFF,
          })
          .select("id")
          .single(),
        "contacts (passagem)",
      );

  const { data: convExistingLocal } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", orgId)
    .eq("contact_id", contactIdLocal)
    .maybeSingle();
  const conversationIdLocal2 = convExistingLocal
    ? (convExistingLocal as { id: string }).id
    : await idOf(
        admin
          .from("conversations")
          .insert({
            organization_id: orgId,
            contact_id: contactIdLocal,
            channel_session_id: sessionIdLocal,
            status: "ai_handling",
            assignee_kind: "ai",
            last_inbound_at: new Date().toISOString(),
          })
          .select("id")
          .single(),
        "conversations (passagem)",
      );


  await pool.query(
    `delete from passagens_de_atendimento where organization_id = $1 and conversation_id = $2`,
    [orgId, conversationIdLocal2],
  );
  await pool.query(
    `delete from agent_inbox_items
      where organization_id = $1
        and ((ref_kind = 'contact' and ref_id = $2) or (ref_kind = 'conversation' and ref_id = $3))`,
    [orgId, contactIdLocal, conversationIdLocal2],
  );
  await pool.query(
    `update conversations
        set assigned_to_user_id = null, assignee_kind = 'ai', status = 'ai_handling',
            bot_silenced_until = null
      where id = $1`,
    [conversationIdLocal2],
  );
  await pool.query(`update contacts set force_human = false where id = $1`, [contactIdLocal]);


  const briefing = montarBriefingDaPassagem({
    declaradoPeloModelo: {
      cliente_quer: "falar com uma pessoa sobre a troca do produto",
      tentativas: [{ o_que: ATTEMPT, desfecho: "o cliente disse que já tinha tentado" }],
    },
    checkpoint: {
      rolling_summary: "Cliente comprou há 8 dias e quer trocar por outro tamanho.",
      commitments: ["enviar o código da troca"],
      objections: ["achou o prazo longo"],
      next_action: "confirmar o endereço de coleta",
      declaracao: null,
    },
    pendentesDoCliente: [SPEAKS_OF_CUSTOMER],
    motivo: { codigo: "requested_human", texto: "o cliente pediu atendimento humano" },
  });

  await performHumanHandoff(
    pool,
    { tenantId: orgId, leadId: contactIdLocal, conversationId: conversationIdLocal2 },
    {
      reason: "o cliente pediu para falar com uma pessoa",
      conversationSummary: briefing.body,
      passagem: {
        origem: "ferramenta_do_modelo",
        motivoCodigo: "requested_human",
        briefing,
      },
      log: logSilent,
    },
  );

  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from passagens_de_atendimento
      where organization_id = $1 and conversation_id = $2`,
    [orgId, conversationIdLocal2],
  );
  if (rows[0]?.n !== "1") {
    throw new Error(
      `a passagem não foi gravada (linhas=${rows[0]?.n ?? "?"}) — o cenário do cartão não vale`,
    );
  }

  return {
    conversation_id: conversationIdLocal2,
    contact_id: contactIdLocal,
    contact_name: NAME_FROM_HANDOFF,
    motivo_frase: "O cliente pediu para falar com uma pessoa",
    fala_do_cliente: SPEAKS_OF_CUSTOMER,
    tentativa: ATTEMPT,
  };
}

main().catch(async (err) => {
  console.error("[seed-escalacao] falhou:", err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
