import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  buildOpeningMessage,
  claimsCurrentInboundIsEmpty,
  loadInboundBodyForJob,
} from "@/lib/agent-engine/agent/inbound-turn";
import {
  frameMediaBody,
  type LeadContext,
} from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

const INBOUND_MESSAGE_ID = "33333333-3333-4333-8333-333333333333";
const TRANSCRIPTION = "Oi, quero remarcar minha consulta para sexta de manhã.";


const ROW_AUDIO = {
  type: "audio",
  body: null,
  media_url: "https://cdn.exemplo/audio.ogg",
  media_storage_path: null,
  media_derived_text: TRANSCRIPTION,
};

function pool(rows: unknown[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as Queryable, query };
}


async function textDoJob(rows: unknown[]): Promise<string | null> {
  const { db } = pool(rows);
  return loadInboundBodyForJob(db, {
    tenantId: "11111111-1111-4111-8111-111111111111",
    conversationId: "22222222-2222-4222-8222-222222222222",
    inboundMessageId: INBOUND_MESSAGE_ID,
  });
}


function contextWith(History: LeadContext["messages"]): LeadContext {
  return {
    lead_id: "11111111-1111-4111-8111-111111111111",
    contact: { name: "Cristiano", phone: null, email: null, tags: [], is_blocked: false },
    conversation_id: "22222222-2222-4222-8222-222222222222",
    last_human_decision: null,
    messages: History,
  };
}

describe("the canonical line of the job is read as the history reads", () => {
  it("transcribed audio arrives with the customer's TEXT, never empty", async () => {
    await expect(textDoJob([ROW_AUDIO])).resolves.toBe(
      frameMediaBody("audio", null, TRANSCRIPTION),
    );
  });

  it("media that has not yet derived is worth the history marker — received is not empty", async () => {
    await expect(textDoJob([{ ...ROW_AUDIO, media_derived_text: null }])).resolves.toBe(
      "[audio]",
    );
  });

  it("line without media and without body remains empty — correction does not invent text", async () => {
    await expect(
      textDoJob([{ ...ROW_AUDIO, type: "text", media_url: null, media_derived_text: null }]),
    ).resolves.toBe("");
  });
});

describe("opening does not announce empty message when it has text", () => {
  it("with the canonical text of the audio, the priority font goes in and the 'no text' comes out", async () => {
    const text = (await textDoJob([ROW_AUDIO])) ?? "";
    const opening = buildOpeningMessage(
      null,
      null,
      contextWith([{ direction: "inbound", body: text, sent_at: "2026-09-06T18:10:00-04:00" }]),
      "sem notas",
      false,
      [],
      "",
      text,
    );

    expect(opening).toContain("## The customer's current message — priority source");
    expect(opening).not.toContain("Não há texto utilizável");
    expect(opening).toContain(TRANSCRIPTION);
  });

  it("and the false-empty barrier is ARMED to block the 'blank' phrase", async () => {
    const text = (await textDoJob([ROW_AUDIO])) ?? "";
    expect(
      claimsCurrentInboundIsEmpty(
        "Desculpe, sua mensagem chegou em branco. Pode reenviar?",
        text,
      ),
    ).toBe(true);
  });
});

describe("wiring — history and job line make up the body by the SAME function", () => {
  const SOURCE = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );
  const CTX = readFileSync(
    join(process.cwd(), "lib/agent-engine/edge/crm/get-lead-context.ts"),
    "utf8",
  );

  const bodyHistory = (() => {
    const i = CTX.indexOf("function fitToBudget(");


    const j = CTX.indexOf("export { frameMediaBody", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    return CTX.slice(i, j);
  })();

  it("both readers call `corpoDaMensagem`", () => {


    expect(SOURCE).toMatch(/corpoDaMensagem\(row, verImagens\)/);
    expect(bodyHistory).toMatch(/const body = corpoDaMensagem\(m, verImagens\)/);
  });

  it("the job line does not read the raw column again", () => {
    expect(SOURCE).not.toMatch(/row\.body \?\? ''/);
  });

  it("the history did not have its own body recipe again", () => {
    expect(bodyHistory).not.toMatch(/body \?\? \(hasMedia/);
    expect(bodyHistory).not.toMatch(/frameMediaBody\(/);
  });
});
