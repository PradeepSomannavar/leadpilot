import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_CLAIM,
  seedGov,
  tableExists,
  writeCountAs,
} from "./gov-helpers";

beforeAll(() => {
  seedGov();
});

describe("axis 3 — transfer", () => {
  it("atomic claim: conditional UPDATE assigns 1x; second competitor claim loses (0 rows)", () => {


    const first = writeCountAs(
      GOV_AGENT_A,
      `update public.conversations
         set assigned_to_user_id = '${GOV_AGENT_A}', assigned_at = now(), status = 'claimed'
         where id = '${GOV_CONV_CLAIM}' and assigned_to_user_id is null`,
    );
    expect(first).toBe(1);

    const second = writeCountAs(
      GOV_AGENT_B,
      `update public.conversations
         set assigned_to_user_id = '${GOV_AGENT_B}', assigned_at = now(), status = 'claimed'
         where id = '${GOV_CONV_CLAIM}' and assigned_to_user_id is null`,
    );
    expect(second).toBe(0);
  });

  it("transfer is audited: conversation_assignment_events table exists (spec 13 §3)", () => {
    expect(tableExists("conversation_assignment_events")).toBe(true);
  });
});
