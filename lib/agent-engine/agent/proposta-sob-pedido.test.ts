import type { FinishReason } from "ai";
import { describe, expect, it } from "vitest";

import { previewNeedsSilentTurnCorrection } from "./desfecho-da-previa";
import {
  HUMAN_REQUEST_INSTRUCTION,
  previewContinuesUntilProposal,
  type HumanRequestSignals,
} from "./proposta-sob-pedido";

const signals = (over: Partial<HumanRequestSignals> = {}) =>
  previewContinuesUntilProposal({
    candidatos: 0,
    propostas: 0,
    impedimentos: [],
    tentativasDeEnvio: 0,
    textoEscrito: "",
    inboundsSemResposta: 2,
    finishReason: "stop",
    saidaTruncada: false,
    tetoDePassosAtingido: false,
    ...over,
  });

describe("human request: one recovery only for initial silence without offer or veto", () => {
  it("initial silence in caso3281 permits requesting text", () => {
    expect(signals()).toBe(true);
    expect(signals({ textoEscrito: " \n " })).toBe(true);
  });

  it.each([
    "contato_bloqueado",
    "messaging_window_closed",
    "outside_window",
    "warmup_cap",
    "daily_cap",
    "commercial_requires_human",
    "promise_out_of_table",
    "promise_semantic",
    "case_promise_without_case",
    "followup_promise_without_followup",
    "clinical_claim",
    "internal_vocabulary_leak",
    "lgpd_anonymized",
    "lgpd_missing_legal_basis",
    "contato_interno",
    "disclosure_required",
    "agenda_stall_sem_ferramenta",
    "midia_sem_fotos",
    "gate_novo_ainda_nao_classificado",
  ])("incurs no new generation after blocker %s", (code) => {
    expect(signals({ impedimentos: [code] })).toBe(false);
  });

  it("accepted candidate already counts as an offer, without an extra call", () => {
    expect(signals({ candidatos: 1 })).toBe(false);
  });

  it("bodyless action proposals remain legitimate offers under do3093", () => {
    expect(signals({ propostas: 1 })).toBe(false);
  });

  it("an attempted send is not initial silence", () => {
    expect(signals({ tentativasDeEnvio: 1 })).toBe(false);
  });

  it("loose text retains canonical correction without a later human phase", () => {
    const text = "Good morning! Can I help with your order?";
    expect(signals({ textoEscrito: text })).toBe(false);
    expect(previewNeedsSilentTurnCorrection({
      textoEscrito: text,
      candidatos: 0,
      tentativasDeEnvio: 0,
    })).toBe(true);
  });

  it("invents no subject without an unanswered inbound", () => {
    expect(signals({ inboundsSemResposta: 0 })).toBe(false);
  });

  it("truncation and step cap remain generation failures", () => {
    expect(signals({ saidaTruncada: true })).toBe(false);
    expect(signals({ tetoDePassosAtingido: true })).toBe(false);
  });

  it.each<FinishReason | undefined>([
    "content-filter", "error", "other", "length", "tool-calls", undefined,
  ])("does not confuse finish reason %s with confirmed normal silence", (finishReason) => {
    expect(signals({ finishReason })).toBe(false);
  });
});

describe("instruction requests only the customer-facing message", () => {
  it("identifies the click and preserves content rules and approval", () => {
    expect(HUMAN_REQUEST_INSTRUCTION).toContain("Suggest reply");
    expect(HUMAN_REQUEST_INSTRUCTION).toContain("A team member clicked \"Suggest reply\" and asked for a text for this conversation.");
    expect(HUMAN_REQUEST_INSTRUCTION).toMatch(/The content rules and the sending chain still apply:/);
    expect(HUMAN_REQUEST_INSTRUCTION).toMatch(/cadeia de envio/);
    expect(HUMAN_REQUEST_INSTRUCTION).toMatch(/approval/);
  });

  it("does not request private reasoning in the approvable body", () => {
    expect(HUMAN_REQUEST_INSTRUCTION).not.toMatch(/diga|explique|motivo|para quem vai revisar/i);
    expect(HUMAN_REQUEST_INSTRUCTION).toContain("Call send_message once, in the conversation's language, with only the message meant for the customer.");
  });
});
