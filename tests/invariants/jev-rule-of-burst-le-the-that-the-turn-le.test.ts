import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { unansweredInboundMessages } from "@/lib/agent-engine/agent/inbound-turn";
import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { loadUnansweredCustomerMessages } from "@/workers/ai-sentiment-worker.requests";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "cca20426-0000-4000-8000-000000000001";
const SESSION = "cca20426-0000-4000-8000-000000000002";

let seq = 10;
function nextId(): string {
  seq += 1;
  return `cca20426-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

type Step =
  | {
      direcao: "inbound" | "outbound";
      corpo: string | null;

      transcricao?: string;
    }

  | { encerrar: true };

async function conversationWith(steps: readonly Step[]): Promise<{ contato: string; conversa: string }> {
  const contact = nextId();
  const conversation = nextId();
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Cliente Rajada', $3)`,
    [contact, ORG, `+55119${String(seq).padStart(8, "0")}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [conversation, ORG, contact, SESSION],
  );
  for (const [i, m] of steps.entries()) {
    if ("encerrar" in m) {
      const { rows } = await pool.query<{ service_revision: string }>(
        "select service_revision from conversations where organization_id = $1 and id = $2",
        [ORG, conversation],
      );
      await pool.query("select * from fn_service_status($1, $2, 'closed', $3)", [ORG, conversation, rows[0]!.service_revision]);
      continue;
    }
    const audio = m.transcricao !== undefined;
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction,
                             status, body, sent_via, sent_at, media_storage_path, media_derived_text)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, clock_timestamp(), $11, $12)`,
      [
        nextId(),
        ORG,
        conversation,
        SESSION,
        contact,
        audio ? "audio" : "text",
        m.direcao,
        m.direcao === "inbound" ? "delivered" : "sent",
        m.corpo,
        m.direcao === "inbound" ? "external_device" : "ai",
        audio ? `${ORG}/audio-${i}.ogg` : null,
        m.transcricao ?? null,
      ],
    );
  }
  return { contato: contact, conversa: conversation };
}


async function two(c: { contato: string; conversa: string }): Promise<{ doTurno: string[]; doJev: string[] }> {
  const context = await getLeadContext(
    pool,
    {} as never,
    { tenantId: ORG, leadId: c.contato, conversationId: c.conversa, fuso: "America/Sao_Paulo" },
    { historyLimit: 20, maxTokens: 100_000 },
  );
  if (!context.ok) throw new Error(`o contexto do turno não foi lido: ${context.error.code}`);
  return {
    doTurno: unansweredInboundMessages(context.context.messages),
    doJev: await loadUnansweredCustomerMessages(pool, ORG, c.conversa),
  };
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'jev-regra-da-rajada', 'Jev Rajada', 'Jev Rajada') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'jev-rajada', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("client messages still unanswered: Jev's worker reads what shift reads", () => {
  it("the burst after a response: both read only what came after it", async () => {
    const c = await conversationWith([
      { direcao: "inbound", corpo: "oi" },
      { direcao: "outbound", corpo: "Olá! Como posso ajudar?" },
      { direcao: "inbound", corpo: "quero falar com um atendente" },
      { direcao: "inbound", corpo: "por favor, alguém de verdade" },
    ]);
    const { doTurno: ofShift, doJev: ofJev } = await two(c);
    expect(ofShift, "o conjunto do turno (controle: não é vazio)").toEqual(["quero falar com um atendente", "por favor, alguém de verdade"]);
    expect(ofJev).toEqual(ofShift);
  });

  it("no response at all: both read everything the client wrote", async () => {
    const c = await conversationWith([
      { direcao: "inbound", corpo: "bom dia" },
      { direcao: "inbound", corpo: "chama o dono" },
    ]);
    const { doTurno: ofShift, doJev: ofJev } = await two(c);
    expect(ofShift).toEqual(["bom dia", "chama o dono"]);
    expect(ofJev).toEqual(ofShift);
  });

  it("the transcribed audio enters with the body that the shift reads; the empty message is left out", async () => {
    const c = await conversationWith([
      { direcao: "outbound", corpo: "Olá!" },
      { direcao: "inbound", corpo: null, transcricao: "quero falar com uma pessoa" },
      { direcao: "inbound", corpo: "" },
      { direcao: "inbound", corpo: "e aí?" },
    ]);
    const { doTurno: ofShift, doJev: ofJev } = await two(c);
    expect(ofShift).toHaveLength(2);
    expect(ofShift[0], "o corpo do áudio é a transcrição enquadrada (controle)").toContain("quero falar com uma pessoa");
    expect(ofJev).toEqual(ofShift);
  });

  it("the service closed and reopened: what the customer said in the previous one is left out, in both", async () => {
    const c = await conversationWith([
      { direcao: "inbound", corpo: "quero falar com um atendente" },
      { encerrar: true },
      { direcao: "inbound", corpo: "voltei, tenho outra dúvida" },
    ]);
    const { doTurno: ofShift, doJev: ofJev } = await two(c);
    expect(ofShift, "só o do atendimento em vigor (controle)").toEqual(["voltei, tenho outra dúvida"]);
    expect(ofJev).toEqual(ofShift);
  });

  it("the last word is ours: nothing without an answer, in both", async () => {
    const c = await conversationWith([
      { direcao: "inbound", corpo: "quero falar com um atendente" },
      { direcao: "outbound", corpo: "Já te passo para a equipe." },
    ]);
    const { doTurno: ofShift, doJev: ofJev } = await two(c);
    expect(ofShift).toEqual([]);
    expect(ofJev).toEqual([]);
  });
});
