import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/types";

import {
  InactiveOrgError,
  OPERATING_STATUS,
  SUSPENSION_TYPES,
  assertOrgIsOperating,
  isOperating,
  inactiveOrgIds,
  suspensionType,
} from "./operante";


function database(result: { data: unknown; error: { message: string } | null }) {
  const calls: unknown[][] = [];
  const chain: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
    maybeSingle: async () => result,
  };
  for (const method of ["select", "eq", "neq"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  const db = {
    from: (table: string) => {
      calls.push(["from", table]);
      return chain;
    },
  } as unknown as SupabaseClient;
  return { db, chamadas: calls };
}

describe("ehOperante — the régua única", () => {
  it("só 'active' opera", () => {
    expect(OPERATING_STATUS).toBe("active");
    expect(isOperating("active")).toBe(true);
  });
  it.each(["suspended", "redacted", "archived", "status_que_ainda_nao_existe", "ACTIVE", "", null, undefined])(
    "%s não opera (falha fechada)",
    (status) => expect(isOperating(status as string | null | undefined)).toBe(false),
  );
  it("the tipos of suspensãthe sãthe the of the CHECK of organizations.suspended_kind", () => {
    expect([...SUSPENSION_TYPES]).toEqual(["administrativa", "cobranca"]);
  });
});

describe("idsDeOrgsParadas", () => {
  it("pede the orgs with status diferente of 'active' and returns só the ids", async () => {
    const { db, chamadas: calls } = database({ data: [{ id: "o1" }, { id: "o2" }], error: null });
    await expect(inactiveOrgIds(db)).resolves.toEqual(["o1", "o2"]);
    expect(calls).toEqual([["from", "organizations"], ["select", "id"], ["neq", "status", "active"]]);
  });
  it("error of reading LANÇthe — NEVER vira 'none org parada'", async () => {
    const { db } = database({ data: null, error: { message: "timeout" } });
    await expect(inactiveOrgIds(db)).rejects.toThrow(/idsDeOrgsParadas: timeout/);
  });
});

describe("assertOrgOperante", () => {
  it("org ativa passes", async () => {
    const { db } = database({ data: { status: "active" }, error: null });
    await expect(assertOrgIsOperating(db, "o1")).resolves.toBeUndefined();
  });
  it("org suspended lançthe OrgNaoOperanteError: ApiError 403 org_suspended, terminal", async () => {
    const { db } = database({ data: { status: "suspended" }, error: null });
    const error = await assertOrgIsOperating(db, "o1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InactiveOrgError);

    // sem retry quem tem `terminal === true`. `status` é o HTTP, nunca o da org.
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      code: "org_suspended",
      terminal: true,
      organizationId: "o1",
      orgStatus: "suspended",
    });
  });
  it("org that nãthe aparece é nãthe operante (failure fechada)", async () => {
    const { db } = database({ data: null, error: null });
    await expect(assertOrgIsOperating(db, "o1")).rejects.toMatchObject({ code: "org_suspended", orgStatus: null });
  });
  it("error of reading lançthe error COMUM, nãthe OrgNaoOperanteError", async () => {
    const { db } = database({ data: null, error: { message: "boom" } });
    const error = await assertOrgIsOperating(db, "o1").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(InactiveOrgError);
    expect(String(error)).toMatch(/assertOrgOperante: boom/);
  });
});

describe("tipoDaSuspensao — the tipo só counts with the org suspended", () => {
  it.each([
    ["suspended", "cobranca", "cobranca"],
    ["suspended", "administrativa", "administrativa"],
    ["suspended", null, "administrativa"],
    ["redacted", "cobranca", null],
    ["archived", "cobranca", null],
    ["active", "cobranca", null],
  ] as const)("status %s com tipo %s → %s", (status, kind, expected) => {
    expect(suspensionType(status, kind)).toBe(expected);
  });
});
