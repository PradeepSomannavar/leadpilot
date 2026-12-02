// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  followupPublicadoDoEnrollment,
  proximaAberturaDoFollowup,
} from "@/lib/agent-engine/agent/janela-de-followup";
import { versionCreateSchema } from "@/lib/ai/agents/validation";

const WINDOW = {
  enabled: true,
  flow_pointer_ids: [],
  send_window: { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] },
};

describe("own follow-up window", () => {
  it("does not limit old versions that do not have send_window", () => {
    expect(
      proximaAberturaDoFollowup(
        { enabled: true, flow_pointer_ids: [] },
        "America/Sao_Paulo",
        new Date("2026-09-17T23:00:00.000Z"),
      ),
    ).toBeNull();
  });

  it("allows sending within the range in the organization's time zone", () => {

    expect(
      proximaAberturaDoFollowup(
        WINDOW,
        "America/Sao_Paulo",
        new Date("2026-09-17T17:00:00.000Z"),
      ),
    ).toBeNull();
  });

  it("in the evening postponed until the opening of the next business day", () => {

    expect(
      proximaAberturaDoFollowup(
        WINDOW,
        "America/Sao_Paulo",
        new Date("2026-09-18T00:00:00.000Z"),
      )?.toISOString(),
    ).toBe("2026-09-18T12:00:00.000Z");
  });

  it("on the weekend jump to Monday", () => {

    expect(
      proximaAberturaDoFollowup(
        WINDOW,
        "America/Sao_Paulo",
        new Date("2026-09-19T13:00:00.000Z"),
      )?.toISOString(),
    ).toBe("2026-09-21T12:00:00.000Z");
  });

  it("fetches the configuration of the published version of the agent pinned to the enrollment", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      async query(sql: string, params: unknown[]) {
        calls.push({ sql, params });
        return { rows: [{ followup: WINDOW }], rowCount: 1 };
      },
    };

    await expect(
      followupPublicadoDoEnrollment(db as never, "org-1", "enrollment-1"),
    ).resolves.toEqual(WINDOW);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain("a.published_version_id");
    expect(calls[0]!.sql).toContain("e.agent_id");
    expect(calls[0]!.params).toEqual(["org-1", "enrollment-1"]);
  });

  it("the real handler consults the window before entering the turn it sends", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/followup-turn.ts"),
      "utf8",
    );
    const gate = source.indexOf("proximaAberturaDoFollowup(followup, fuso, agora)");
    const requeue = source.indexOf("follow-up adiado pela janela própria do agente");
    const run = source.indexOf("await runFlowDrivenTurn(deps, job, pool, ctx, clock, target");

    expect(gate, "a janela própria deixou de ser consultada no handler").toBeGreaterThan(-1);
    expect(requeue, "fora da janela deixou de reagendar o job").toBeGreaterThan(gate);
    expect(run, "não encontrei o turno dirigido por fluxo").toBeGreaterThan(requeue);
    expect(source).toContain("payload.purpose === 'send_message'");
  });
});

describe("versioned agent contract", () => {
  const base = {
    system_prompt: "Você é um atendente de teste.",
    provider: "openai" as const,
    model: "gpt-test",
    credential_id: null,
    channel_session_id: null,
  };

  it("accepts the window and preserves the default null for versions without it", () => {
    const old = versionCreateSchema.parse(base);
    expect(old.followup.send_window).toBeNull();

    const newValue = versionCreateSchema.parse({ ...base, followup: WINDOW });
    expect(newValue.followup.send_window).toEqual(WINDOW.send_window);
  });

  it("refuses reverse track and empty list of days", () => {
    expect(
      versionCreateSchema.safeParse({
        ...base,
        followup: {
          ...WINDOW,
          send_window: { start: "18:00", end: "09:00", weekdays: [1] },
        },
      }).success,
    ).toBe(false);

    expect(
      versionCreateSchema.safeParse({
        ...base,
        followup: {
          ...WINDOW,
          send_window: { start: "09:00", end: "18:00", weekdays: [] },
        },
      }).success,
    ).toBe(false);
  });
});
