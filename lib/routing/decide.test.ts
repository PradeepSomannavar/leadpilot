import { describe, expect, it } from "vitest";

import { decideRouting, resolverRoteamentoPorNumero, selectRoundRobin, type RoutingCandidate } from "./decide";
import { routingConfigSchema } from "@/lib/schemas/routing";

const NOW = new Date("2026-07-13T17:00:00Z");
const config = routingConfigSchema.parse({ mode: "round_robin", max_retries: 5, backoff_seconds: 60 });

const cand = (userId: string, lastAssignedAt: number | null, currentLoad = 0): RoutingCandidate => ({
  userId,
  currentLoad,
  lastAssignedAt,
});

describe("selectRoundRobin — actual rotation", () => {
  it("No eligible attendant returns null", () => {
    expect(selectRoundRobin([])).toBeNull();
  });

  it("Never-assigned null timestamps take priority", () => {
    const picked = selectRoundRobin([cand("b", 1000), cand("a", null)]);
    expect(picked).toBe("a");
  });

  it("The OLDEST assignment wins among assigned attendants", () => {
    const picked = selectRoundRobin([cand("recent", 5000), cand("old", 1000)]);
    expect(picked).toBe("old");
  });

  it("Deterministic userId tie-break", () => {
    expect(selectRoundRobin([cand("z", null), cand("a", null)])).toBe("a");
  });
});

describe("decideRouting — five acceptance scenarios", () => {
  it("round_robin assigns an eligible attendant, never an already-filtered ineligible one", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [cand("agent-eligible", null)],
      config,
      attempts: 0,
      now: NOW,
    });
    expect(action).toEqual({ kind: "assign", userId: "agent-eligible" });
  });

  it("Idempotency skips an ALREADY owned conversation without reassignment (acceptance 3)", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: true,
      eligibles: [cand("someone", null)],
      config,
      attempts: 0,
      now: NOW,
    });
    expect(action).toEqual({ kind: "skip", reason: "already_assigned" });
  });

  it("No eligible attendant requeues with future backoff and attempts++ (acceptance 4)", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [],
      config,
      attempts: 2,
      now: NOW,
    });
    expect(action.kind).toBe("requeue");
    if (action.kind === "requeue") {
      expect(action.attempts).toBe(3);
      // backoff_seconds=60 ⇒ next_attempt_at = now + 60s.
      expect(new Date(action.nextAttemptAt).getTime()).toBe(NOW.getTime() + 60_000);
      expect(new Date(action.nextAttemptAt).getTime()).toBeGreaterThan(NOW.getTime());
    }
  });

  it("Past max_retries, keeps slow retries with a bounded counter", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [],
      config, // max_retries=5
      attempts: 5,
      now: NOW,
    });
    expect(action.kind).toBe("requeue");
    if (action.kind === "requeue") {
      expect(action.attempts).toBe(5);
      expect(new Date(action.nextAttemptAt).getTime()).toBe(NOW.getTime() + 900_000);
    }
  });

  it("Manual mode skips without assignment (acceptance 5)", () => {
    const action = decideRouting({
      mode: "manual",
      alreadyAssigned: false,
      eligibles: [cand("agent", null)],
      config: routingConfigSchema.parse({ mode: "manual" }),
      attempts: 0,
      now: NOW,
    });
    expect(action).toEqual({ kind: "skip", reason: "manual_mode" });
  });

  it("Unknown mode defensively skips, never routing unsupported screen modes", () => {
    const action = decideRouting({
      mode: "telefone",
      alreadyAssigned: false,
      eligibles: [cand("agent", null)],
      config,
      attempts: 0,
      now: NOW,
    });
    expect(action).toEqual({ kind: "skip", reason: "unsupported_mode:telefone" });
  });
});

describe("Load mode routes to the lowest load (issue #1539)", () => {
  const configLoad = routingConfigSchema.parse({ mode: "load" });

  const decide = (eligibles: RoutingCandidate[]) =>
    decideRouting({
      mode: "load",
      alreadyAssigned: false,
      eligibles,
      config: configLoad,
      attempts: 0,
      now: NOW,
    });

  it("Schema ACCEPTS load mode, previously unreachable after G1-06b MVP", () => {
    expect(configLoad.mode).toBe("load");
  });

  it("Loads 3 and 1 route to load 1 (acceptance criterion)", () => {
    const action = decide([cand("ana", 9000, 1), cand("bruno", null, 3)]);
    expect(action).toEqual({ kind: "assign", userId: "ana" });
  });

  it("Equal loads break ties by longest time since assignment", () => {
    const action = decide([cand("recebeu-agora", 5000, 2), cand("sem-receber", 1000, 2)]);
    expect(action).toEqual({ kind: "assign", userId: "sem-receber" });
  });

  it("The LOWEST of three loads wins even last in the list", () => {
    const action = decide([cand("carga-3", null, 3), cand("folgado", null, 1), cand("carga-2", null, 2)]);
    expect(action).toEqual({ kind: "assign", userId: "folgado" });
  });

  it("No eligible attendant uses configured requeue backoff like round_robin", () => {
    const action = decide([]);
    expect(action.kind).toBe("requeue");
    if (action.kind === "requeue") {
      expect(action.attempts).toBe(1);
      expect(new Date(action.nextAttemptAt).getTime()).toBe(NOW.getTime() + 60_000);
    }
  });
});

describe("Per-number rules (#2331) — resolve routing by number", () => {
  const ofOrganization = routingConfigSchema.parse({ mode: "load" });

  it("Own channel rules override organization rules; two numbers respect distinct modes", () => {
    const numberOfficial = resolverRoteamentoPorNumero(ofOrganization, {
      distribution_mode: "round_robin",
      default_assignee_user_id: null,
    });
    const numberOfSector = resolverRoteamentoPorNumero(ofOrganization, {
      distribution_mode: "manual",
      default_assignee_user_id: null,
    });

    expect(numberOfficial.mode).toBe("round_robin");
    expect(numberOfSector.mode).toBe("manual");
    expect(numberOfficial.mode).not.toBe(ofOrganization.mode);
    expect(numberOfSector.mode).not.toBe(ofOrganization.mode);

    const inOfficial = decideRouting({
      mode: numberOfficial.mode, alreadyAssigned: false, eligibles: [cand("ana", null)],
      config: ofOrganization, attempts: 0, now: NOW,
    });
    const inSector = decideRouting({
      mode: numberOfSector.mode, alreadyAssigned: false, eligibles: [cand("ana", null)],
      config: ofOrganization, attempts: 0, now: NOW,
    });
    expect(inOfficial).toEqual({ kind: "assign", userId: "ana" });
    expect(inSector).toEqual({ kind: "skip", reason: "manual_mode" });
  });

  it("Missing channel policy falls back to organization behavior", () => {
    const withoutPolicy = resolverRoteamentoPorNumero(ofOrganization, null);
    expect(withoutPolicy).toEqual({ mode: "load", defaultAssigneeUserId: null });

    const withoutModeOwn = resolverRoteamentoPorNumero(ofOrganization, {
      distribution_mode: null,
      default_assignee_user_id: null,
    });
    expect(withoutModeOwn).toEqual({ mode: "load", defaultAssigneeUserId: null });

    const organizationManual = routingConfigSchema.parse({ mode: "manual" });
    expect(resolverRoteamentoPorNumero(organizationManual, null).mode).toBe("manual");
    expect(resolverRoteamentoPorNumero(organizationManual, {
      distribution_mode: null, default_assignee_user_id: null,
    }).mode).toBe("manual");
  });

  it("A number's default attendant overrides mode through direct delivery", () => {
    const ofSecondNumber = resolverRoteamentoPorNumero(ofOrganization, {
      distribution_mode: "round_robin",
      default_assignee_user_id: "bruno",
    });
    expect(ofSecondNumber.defaultAssigneeUserId).toBe("bruno");

    const action = decideRouting({
      mode: ofSecondNumber.mode,
      alreadyAssigned: false,
      eligibles: [cand("ana", null, 1), cand("bruno", null, 7)],
      config: ofOrganization,
      defaultAssigneeUserId: ofSecondNumber.defaultAssigneeUserId,
      attempts: 0,
      now: NOW,
    });
    expect(action).toEqual({ kind: "assign", userId: "bruno" });
  });

  it("Without a default destination, mode decides without accidental direct delivery", () => {
    const action = decideRouting({
      mode: "round_robin", alreadyAssigned: false, eligibles: [cand("ana", null)],
      config: ofOrganization, defaultAssigneeUserId: null, attempts: 0, now: NOW,
    });
    expect(action).toEqual({ kind: "assign", userId: "ana" });
  });

  it("Idempotency overrides the default destination; owned conversations are not reassigned", () => {
    const action = decideRouting({
      mode: "round_robin", alreadyAssigned: true, eligibles: [],
      config: ofOrganization, defaultAssigneeUserId: "bruno", attempts: 0, now: NOW,
    });
    expect(action).toEqual({ kind: "skip", reason: "already_assigned" });
  });
});
