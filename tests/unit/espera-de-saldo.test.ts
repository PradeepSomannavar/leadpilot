import type pg from "pg";
import { describe, expect, it } from "vitest";

import { normalizarErro } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  JANELA_DA_ESPERA_MS,
  PREFIXO_DA_ESPERA,
  adiarAteORecarregar,
  avisarFaltaDeSaldo,
  deveEsperarSaldo,
  encerrarAvisoDeFaltaDeSaldo,
  esperouPorSaldo,
  intervaloDaEspera,
  jaNaoHaOQueResponder,
  provedorSemSaldo,
} from "@/lib/agent-engine/queue/espera-de-saldo";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const ANTHROPIC =
  "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
const OPENAI = "You exceeded your current quota, please check your plan and billing details.";
const NOW = Date.parse("2026-09-24T12:48:49Z");
const createdAgo = (ms: number) => ({ created_at: new Date(NOW - ms) });

describe("what error is lack of balance", () => {
  it("the phrase from Anthropic (400) and those from OpenAI (429) — with the right provider", () => {
    expect(provedorSemSaldo(Object.assign(new Error(ANTHROPIC), { statusCode: 400 }))).toBe("anthropic");
    expect(provedorSemSaldo(new Error(OPENAI))).toBe("openai");
    expect(provedorSemSaldo(new Error('429 {"error":{"code":"insufficient_quota"}}'))).toBe("openai");
  });

  it("the OpenAI phrase 'no credits remaining', wrapped in the SDK's RetryError", () => {

    const retry = new Error(
      "Failed after 3 attempts. Last error: AI_APICallError: You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.",
    );
    expect(provedorSemSaldo(retry)).toBe("openai");
    expect(normalizarErro(retry).error_code).toBe("limite_ou_saldo");
  });

  it("recognize SDK-wrapped provider error", () => {
    expect(provedorSemSaldo(new Error("Failed after 3 attempts", { cause: new Error(ANTHROPIC) }))).toBe(
      "anthropic",
    );
  });

  it("DO NOT confuse with pace limit, rejected key or malformed request", () => {
    expect(provedorSemSaldo(new Error("429 rate limit reached for tokens (TPM)"))).toBeNull();
    expect(provedorSemSaldo(new Error("API key is invalid."))).toBeNull();
    expect(provedorSemSaldo(new Error("messages: at least one message is required"))).toBeNull();
    expect(provedorSemSaldo("socket hang up")).toBeNull();
  });
});

describe("when to wait for recharge", () => {
  it("wait while the job is less than 6 hours old; then follow the common path", () => {
    const error = new Error(ANTHROPIC);
    expect(deveEsperarSaldo(createdAgo(0), error, NOW)).toBe(true);
    expect(deveEsperarSaldo(createdAgo(JANELA_DA_ESPERA_MS - 1), error, NOW)).toBe(true);
    expect(deveEsperarSaldo(createdAgo(JANELA_DA_ESPERA_MS), error, NOW)).toBe(false);
  });

  it("never wait for an error that is not a lack of balance", () => {
    expect(deveEsperarSaldo(createdAgo(0), new Error("429 rate limit reached"), NOW)).toBe(false);
  });

  it("tries every 2 min for the first half hour and every 10 min after", () => {
    expect(intervaloDaEspera(createdAgo(0), NOW)).toBe(120_000);
    expect(intervaloDaEspera(createdAgo(29 * 60_000), NOW)).toBe(120_000);
    expect(intervaloDaEspera(createdAgo(30 * 60_000), NOW)).toBe(600_000);
  });

  it("the job that returns from waiting is recognized by last_error", () => {
    expect(esperouPorSaldo({ last_error: `${PREFIXO_DA_ESPERA}${ANTHROPIC}` })).toBe(true);
    expect(esperouPorSaldo({ last_error: ANTHROPIC })).toBe(false);
    expect(esperouPorSaldo({ last_error: null })).toBe(false);
  });
});

describe("the Executions screen gives the correct name to the refusal", () => {
  it("Anthropic's 400 balance is limit_or_balance, not unknown_error", () => {
    expect(normalizarErro(Object.assign(new Error(ANTHROPIC), { statusCode: 400 })).error_code).toBe(
      "limite_ou_saldo",
    );
  });
});


function databaseFalse(responses: Array<[RegExp, Record<string, unknown>[]]> = []) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      const found = responses.find(([re]) => re.test(sql));
      const rows = found?.[1] ?? [];
      return { rows, rowCount: rows.length } as never;
    },
  };

  return { db: db as typeof db & Pick<pg.Pool, "query">, consultas: queries };
}

describe("what goes to the bank", () => {
  const job = { id: "job-1", created_at: new Date(NOW) } as Pick<JobRow, "id" | "created_at">;

  it("postpone reschedule WITHOUT wasting an attempt, with the reason marked", async () => {
    const { db, consultas: queries } = databaseFalse();
    await adiarAteORecarregar(db, job, "w1", new Error(ANTHROPIC), "2026-09-24 12:48:49.1+00", NOW);
    const [c] = queries;
    expect(c?.sql).toMatch(/attempts = greatest\(attempts - 1, 0\)/);
    expect(c?.params).toEqual([
      "job-1",
      "w1",
      120_000,
      `${PREFIXO_DA_ESPERA}${ANTHROPIC}`,
      "2026-09-24 12:48:49.1+00",
      null,
    ]);
  });

  it("only inbound_turn asks if it has already been answered, and always with the organization", async () => {
    const { db, consultas: queries } = databaseFalse([[/from conversations/, [{ respondida: true }]]]);
    const base = { organization_id: "org-1", payload: { conversation_id: "conv-1" } };
    expect(await jaNaoHaOQueResponder(db, { ...base, kind: "followup_turn" })).toBe(false);
    expect(queries).toHaveLength(0);
    expect(await jaNaoHaOQueResponder(db, { ...base, kind: "inbound_turn" })).toBe(true);
    expect(queries[0]?.params).toEqual(["conv-1", "org-1"]);
  });

  it("the notice appears in the organization's language, points to the credential and is not repeated", async () => {
    const { db, consultas: queries } = databaseFalse([
      [/from organizations/, [{ locale: "es" }]],
      [/from ai_provider_credentials/, [{ id: "cred-1" }]],
    ]);
    await avisarFaltaDeSaldo(db, "org-1", new Error(ANTHROPIC));
    expect(queries[1]?.params).toEqual(["org-1", "anthropic"]);
    const insert = queries[2]!;
    expect(insert.sql).toMatch(/where not exists/);
    expect(insert.params.slice(0, 7)).toEqual([
      "org-1",
      "other",
      "critical",
      "The AI is out of balance with the provider",
      expect.stringContaining("Top up the balance in the provider's account"),
      "ai_provider_credential",
      "cred-1",
    ]);
    expect(insert.params[4]).toMatch(/Provider: anthropic$/);

    expect(insert.params.slice(7)).toEqual([false, true]);
  });

  it("with the installation key (without organization credentials) the warning appears without destination", async () => {
    const { db, consultas: queries } = databaseFalse([[/from organizations/, [{ locale: null }]]]);
    await avisarFaltaDeSaldo(db, "org-1", new Error(ANTHROPIC));
    expect(queries[2]?.params.slice(3, 7)).toEqual([
      "The AI is out of balance with the provider",
      expect.stringContaining("Provider: anthropic"),
      null,
      null,
    ]);
  });

  it("close closes the organization's open notice by title in its language", async () => {
    const { db, consultas: queries } = databaseFalse([[/from organizations/, [{ locale: "es" }]]]);
    await encerrarAvisoDeFaltaDeSaldo(db, "org-1");
    expect(queries[1]?.sql).toMatch(/set status = 'resolved', resolved_at = now\(\)/);
    expect(queries[1]?.params).toEqual(["org-1", "The AI is out of balance with the provider"]);
  });
});
