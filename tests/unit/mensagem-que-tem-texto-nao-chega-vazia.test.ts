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
const TRANSCRICAO = "Oi, quero remarcar minha consulta para sexta de manhã.";

/** A linha como o WAHA a grava num PTT sem legenda (`waha/ingest.ts`: `body: texto`). */
const LINHA_DO_AUDIO = {
  type: "audio",
  body: null,
  media_url: "https://cdn.exemplo/audio.ogg",
  media_storage_path: null,
  media_derived_text: TRANSCRICAO,
};

function pool(rows: unknown[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as Queryable, query };
}

/** O caminho de produção inteiro: a linha do job lida pela função que o turno usa. */
async function textoDoJob(rows: unknown[]): Promise<string | null> {
  const { db } = pool(rows);
  return loadInboundBodyForJob(db, {
    tenantId: "11111111-1111-4111-8111-111111111111",
    conversationId: "22222222-2222-4222-8222-222222222222",
    inboundMessageId: INBOUND_MESSAGE_ID,
  });
}

/** O contexto começa pelo histórico — que já compunha o corpo da MESMA linha. */
function contextoCom(OHistorico: LeadContext["messages"]): LeadContext {
  return {
    lead_id: "11111111-1111-4111-8111-111111111111",
    contact: { name: "Cristiano", phone: null, email: null, tags: [], is_blocked: false },
    conversation_id: "22222222-2222-4222-8222-222222222222",
    last_human_decision: null,
    messages: OHistorico,
  };
}

describe("a linha canônica do job é lida como o histórico lê", () => {
  it("áudio transcrito chega com o TEXTO do cliente, nunca vazio", async () => {
    await expect(textoDoJob([LINHA_DO_AUDIO])).resolves.toBe(
      frameMediaBody("audio", null, TRANSCRICAO),
    );
  });

  it("mídia que ainda não tem derivado vale o marcador do histórico — recebida não é vazio", async () => {
    await expect(textoDoJob([{ ...LINHA_DO_AUDIO, media_derived_text: null }])).resolves.toBe(
      "[audio]",
    );
  });

  it("linha sem mídia e sem corpo continua vazia — a correção não inventa texto", async () => {
    await expect(
      textoDoJob([{ ...LINHA_DO_AUDIO, type: "text", media_url: null, media_derived_text: null }]),
    ).resolves.toBe("");
  });
});

describe("a abertura não anuncia mensagem vazia quando ela tem texto", () => {
  it("com o texto canônico do áudio, a fonte prioritária entra e o 'não há texto' sai", async () => {
    const texto = (await textoDoJob([LINHA_DO_AUDIO])) ?? "";
    const abertura = buildOpeningMessage(
      null,
      null,
      contextoCom([{ direction: "inbound", body: texto, sent_at: "2026-09-06T18:10:00-04:00" }]),
      "sem notas",
      false,
      [],
      "",
      texto,
    );

    expect(abertura).toContain("## The customer's current message — priority source");
    expect(abertura).not.toContain("Não há texto utilizável");
    expect(abertura).toContain(TRANSCRICAO);
  });

  it("e a barreira do falso-vazio fica ARMADA para barrar a frase do 'veio em branco'", async () => {
    const texto = (await textoDoJob([LINHA_DO_AUDIO])) ?? "";
    expect(
      claimsCurrentInboundIsEmpty(
        "Desculpe, sua mensagem chegou em branco. Pode reenviar?",
        texto,
      ),
    ).toBe(true);
  });
});

describe("fiação — histórico e linha do job compõem o corpo pela MESMA função", () => {
  const FONTE = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );
  const CTX = readFileSync(
    join(process.cwd(), "lib/agent-engine/edge/crm/get-lead-context.ts"),
    "utf8",
  );

  const corpoDoHistorico = (() => {
    const i = CTX.indexOf("function fitToBudget(");
    // A moldura saiu para `moldura-de-midia.ts`; o fim do trecho é a reexportação
    // dela (e do marcador da foto não vista), que ocupa o lugar onde a definição morava.
    const j = CTX.indexOf("export { frameMediaBody", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    return CTX.slice(i, j);
  })();

  it("os dois leitores chamam `corpoDaMensagem`", () => {
    // O 2º argumento é a opção "ver as fotos" do agente (9108) — a MESMA função
    // nos dois leitores, com a mesma opção.
    expect(FONTE).toMatch(/corpoDaMensagem\(row, verImagens\)/);
    expect(corpoDoHistorico).toMatch(/const body = corpoDaMensagem\(m, verImagens\)/);
  });

  it("a linha do job não volta a ler a coluna crua", () => {
    expect(FONTE).not.toMatch(/row\.body \?\? ''/);
  });

  it("o histórico não voltou a ter receita própria de corpo", () => {
    expect(corpoDoHistorico).not.toMatch(/body \?\? \(hasMedia/);
    expect(corpoDoHistorico).not.toMatch(/frameMediaBody\(/);
  });
});
