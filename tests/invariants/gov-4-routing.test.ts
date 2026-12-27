import { beforeAll, describe, expect, it } from "vitest";

import {
  columnExists,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  indexExists,
  seedGov,
  tableExists,
  writeCountAs,
} from "./gov-helpers";

beforeAll(() => {
  seedGov();
});

describe("axis 4 — routing/queue", () => {
  it("unassigned queue base exists: partial index idx_conversations_open_unassigned (spec 04 §8.3)", () => {
    expect(indexExists("idx_conversations_open_unassigned")).toBe(true);
  });


  it("availability per attendant: table attendant_availability exists (spec 13 §3)", () => {
    expect(tableExists("attendant_availability")).toBe(true);
  });

  it("attendant_availability has the eligibility/heartbeat columns (spec 13 §3.4)", () => {
    expect(columnExists("attendant_availability", "is_available")).toBe(true);
    expect(columnExists("attendant_availability", "capacity")).toBe(true);
    expect(columnExists("attendant_availability", "schedule")).toBe(true);
    expect(columnExists("attendant_availability", "last_heartbeat_at")).toBe(true);
    expect(indexExists("idx_attendant_availability_available")).toBe(true);
  });



  const insertAvail = (userId: string) =>
    `insert into public.attendant_availability (organization_id, user_id, is_available)
       values ('${GOV_ORG}', '${userId}', true)`;

  it("agent writes OWN availability (user_id = auth.uid())", () => {
    expect(writeCountAs(GOV_AGENT_A, insertAvail(GOV_AGENT_A))).toBe(1);
  });

  it("agent DOES NOT record the availability of ANOTHER agent (own-scope)", () => {
    expect(writeCountAs(GOV_AGENT_A, insertAvail(GOV_AGENT_B))).toBe(0);
  });

  it("manager records the availability of ANY attendant in the organization", () => {
    expect(writeCountAs(GOV_MANAGER, insertAvail(GOV_AGENT_B))).toBe(1);
  });
});
