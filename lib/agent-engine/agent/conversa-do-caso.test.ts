import { describe, expect, it, vi, beforeEach } from "vitest";

import type { PublishedAgentConfig } from "./agent-config";
import type { ConversationPersona } from "./case-conversation/persona";

const runModelCall = vi.fn();
vi.mock("../edge/llm/run-model-call", () => ({
  runModelCall: (...args: unknown[]) => runModelCall(...args),
}));

const { buildMessages: buildMessages, replyAboutCase: replyAboutCase } = await import("./case-conversation");

const AGENT = {
  agentId: "a-1",
  agentName: "Clara",
  provider: "openai",
  credentialId: "cred-openai",
  model: "gpt-5.6-luna",
} as unknown as PublishedAgentConfig;

const WITH_AGENT: ConversationPersona = { fonte: "agente_do_caso", agente: AGENT, nome: "Clara" };
const WITHOUT_AGENT: ConversationPersona = { fonte: "padrao_da_organizacao", motivo: "pausado" };

const INPUT = {
  tenantId: "org-1",
  contactId: "c-1",
  system: "system montado",
  blocoDeDados: "=== CASE DATA === ... === END OF DATA ===",
  historico: [],
  pergunta: "Why didn't the AI resolve this on its own?",
};

beforeEach(() => {
  runModelCall.mockReset();
  runModelCall.mockResolvedValue({ result: { text: "  Porque a política permite 10%.  " }, callId: "call-1" });
});


function objectOfSeam(): Record<string, unknown> {
  expect(runModelCall, "o emissor não chamou o seam").toHaveBeenCalledTimes(1);
  return runModelCall.mock.calls[0]![2] as Record<string, unknown>;
}

describe("responderSobreOCaso — what reaches the model seam", () => {
  it("`purpose` is `case_chat`", async () => {


    await replyAboutCase({} as never, {} as never, { ...INPUT, persona: WITH_AGENT });
    expect(objectOfSeam().purpose).toBe("case_chat");
  });

  it("with a case persona, `model` AND `llmOverride` arrive in the SAME object", async () => {
    await replyAboutCase({} as never, {} as never, { ...INPUT, persona: WITH_AGENT });
    expect(objectOfSeam()).toMatchObject({
      agentId: "a-1",
      model: "gpt-5.6-luna",
      llmOverride: { provider: "openai", credentialId: "cred-openai" },
    });
  });

  it("without a case persona, all THREE are `undefined` together", async () => {
    await replyAboutCase({} as never, {} as never, { ...INPUT, persona: WITHOUT_AGENT });
    const o = objectOfSeam();
    expect(o.model).toBeUndefined();
    expect(o.llmOverride).toBeUndefined();
    expect(o.agentId).toBeNull();
  });

  it("NO tools and NO `maxSteps`, preventing the model from attempting actions", async () => {
    await replyAboutCase({} as never, {} as never, { ...INPUT, persona: WITH_AGENT });
    const o = objectOfSeam();
    expect(o.tools).toBeUndefined();
    expect(o.maxSteps).toBeUndefined();
    expect(Object.keys(o)).not.toContain("tools");
    expect(Object.keys(o)).not.toContain("maxSteps");
  });

  it("returns trimmed text, `callId` and author", async () => {
    const r = await replyAboutCase({} as never, {} as never, {
      ...INPUT,
      persona: WITH_AGENT,
    });
    expect(r).toEqual({ texto: "Porque a política permite 10%.", callId: "call-1", agentId: "a-1" });
  });

  it("a reply without text becomes an empty string, not `undefined` in the database", async () => {
    runModelCall.mockResolvedValue({ result: {}, callId: null });
    const r = await replyAboutCase({} as never, {} as never, { ...INPUT, persona: WITHOUT_AGENT });
    expect(r.texto).toBe("");
    expect(r.callId).toBeNull();
  });
});

describe("montarMensagens — role separation", () => {
  it("the DATA block is ONE `user` turn before everything else", () => {
    const m = buildMessages({ blocoDeDados: "DADOS", historico: [], pergunta: "why?" });
    expect(m[0]).toEqual({ role: "user", content: "DADOS" });
  });

  it("history maps `human`→user and `ai`→assistant", () => {
    const m = buildMessages({
      blocoDeDados: "DADOS",
      historico: [
        { author_kind: "human", body: "o cliente já tentou o cupom?" },
        { author_kind: "ai", body: "tentou, e ele expirou" },
      ],
      pergunta: "e agora?",
    });
    expect(m.map((x) => x.role)).toEqual(["user", "user", "assistant", "user"]);
    expect(m.at(-1)).toEqual({ role: "user", content: "e agora?" });
  });

  it("the question is always LAST: the model answers it, not the history", () => {
    const m = buildMessages({
      blocoDeDados: "DADOS",
      historico: [{ author_kind: "ai", body: "resposta anterior" }],
      pergunta: "a pergunta de agora",
    });
    expect(m.at(-1)?.content).toBe("a pergunta de agora");
  });
});
