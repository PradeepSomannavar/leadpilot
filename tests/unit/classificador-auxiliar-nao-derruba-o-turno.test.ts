import { describe, expect, it, vi, beforeEach } from "vitest";

import { classifyStage } from "../../lib/agent-engine/agent/stage-classifier";
import { classifyJailbreak } from "../../lib/agent-engine/guardrails/jailbreak/classifier";
import {
  LlmBudgetExceededError,
  LlmModelNotEnabledError,
  runModelCall,
} from "../../lib/agent-engine/edge/llm/run-model-call";
import type * as SeamDeModelo from "../../lib/agent-engine/edge/llm/run-model-call";
import type { Logger, LogFields } from "../../lib/agent-engine/obs/logger";
import type { LeadContext } from "../../lib/agent-engine/edge/crm/get-lead-context";

vi.mock("../../lib/agent-engine/edge/llm/run-model-call", async (importOriginal) => {
  const real =
    await importOriginal<typeof SeamDeModelo>();
  return { ...real, runModelCall: vi.fn() };
});

const call = vi.mocked(runModelCall);

function logSpy(): { log: Logger; warns: Array<{ msg: string; fields?: LogFields }> } {
  const warns: Array<{ msg: string; fields?: LogFields }> = [];
  return {
    warns,
    log: {
      info: () => {},
      warn: (msg: string, fields?: LogFields) => warns.push({ msg, ...(fields ? { fields } : {}) }),
      error: () => {},
    },
  };
}

const db = {} as never;
const cfg = {} as never;
const ids = { tenantId: "org-1", leadId: "contact-1", jobId: "job-1" };
const context = { messages: [] } as unknown as LeadContext;

beforeEach(() => {
  call.mockReset();
});

describe("internship classifier — real advisory", () => {
  it("vendor failure degrades to null (no suggestion) instead of going up", async () => {
    call.mockRejectedValue(new LlmModelNotEnabledError("modelo-que-sumiu-do-painel"));
    const { log, warns } = logSpy();

    const suggestion = await classifyStage(
      db,
      cfg,
      ids,
      { context: context, currentStage: "new" },
      { log },
    );

    expect(suggestion).toBeNull();
    expect(warns.map((w) => w.msg)).toContain(
      "stage-classifier falhou — turno segue sem sugestão de estágio",
    );
  });

  it("budget overrun SOBE — the shift escort is the one who does the handover", async () => {
    call.mockRejectedValue(new LlmBudgetExceededError());
    const { log } = logSpy();

    await expect(
      classifyStage(db, cfg, ids, { context: context, currentStage: "new" }, { log }),
    ).rejects.toBeInstanceOf(LlmBudgetExceededError);
  });
});

describe("anti-jailbreak classifier — real advisory", () => {
  it("Supplier failure degrades to clean verdict instead of rising", async () => {
    call.mockRejectedValue(new Error("upstream 503"));
    const { log, warns } = logSpy();

    const verdict = await classifyJailbreak(db, cfg, ids, { message: "quanto custa?" }, { log });



    expect(verdict).toEqual({ flag: false, level: "none", reason: null, falhou: true });
    expect(warns.map((w) => w.msg)).toContain(
      "jailbreak: classificador falhou — turno segue sem sinal",
    );
  });

  it("budget overrun SOBE — the shift escort is the one who does the handover", async () => {
    call.mockRejectedValue(new LlmBudgetExceededError());
    const { log } = logSpy();

    await expect(
      classifyJailbreak(db, cfg, ids, { message: "quanto custa?" }, { log }),
    ).rejects.toBeInstanceOf(LlmBudgetExceededError);
  });
});

describe("degrade warn does not load PII", () => {
  it("the lead message never enters the jailbreak log fields", async () => {
    call.mockRejectedValue(new Error("upstream 503"));
    const { log, warns } = logSpy();
    const secretLead = "meu cpf é 123.456.789-00 e moro na rua tal";

    await classifyJailbreak(db, cfg, ids, { message: secretLead }, { log });

    expect(JSON.stringify(warns)).not.toContain(secretLead);
  });
});
