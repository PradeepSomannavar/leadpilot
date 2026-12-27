import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { countAs, lastLine, sql } from "./gov-helpers";


const ORG = "b9017000-0000-4000-8000-000000000001";
const OTHER_ORG = "b9017000-0000-4000-8000-000000000002";
const A = "b9017000-1111-4000-8000-000000000001";
const B = "b9017000-1111-4000-8000-000000000002";
const CHANNEL = "b9017000-2222-4000-8000-000000000001";
const OTHERCANAL = "b9017000-2222-4000-8000-000000000002";
const CONTACT = "b9017000-3333-4000-8000-000000000001";
const OTHERCONTACT = "b9017000-3333-4000-8000-000000000002";
const CONVERSATION = "b9017000-4444-4000-8000-000000000001";
const OTHERCONVERSATION = "b9017000-4444-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into auth.users(id,email) values
      ('${A}','claim-cas-a@invariant.test'), ('${B}','claim-cas-b@invariant.test') on conflict do nothing;
    insert into organizations(id,slug,legal_name,display_name,settings) values
      ('${ORG}','claim-cas-a','Claim CAS A','Claim CAS A','{"visibility_mode":"own"}'),
      ('${OTHER_ORG}','claim-cas-b','Claim CAS B','Claim CAS B','{"visibility_mode":"own"}') on conflict do nothing;
    insert into user_organizations(user_id,organization_id,role,accepted_at) values
      ('${A}','${ORG}','agent',now()), ('${B}','${ORG}','agent',now()) on conflict do nothing;
    insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted) values
      ('${CHANNEL}','${ORG}','claim-cas-a','\\x00'::bytea),
      ('${OTHERCANAL}','${OTHER_ORG}','claim-cas-b','\\x00'::bytea) on conflict do nothing;
    insert into contacts(id,organization_id,name,phone_number) values
      ('${CONTACT}','${ORG}','Claim CAS A','+5511999017001'),
      ('${OTHERCONTACT}','${OTHER_ORG}','Claim CAS B','+5511999017002') on conflict do nothing;
    insert into conversations(id,organization_id,contact_id,channel_session_id,status) values
      ('${CONVERSATION}','${ORG}','${CONTACT}','${CHANNEL}','open'),
      ('${OTHERCONVERSATION}','${OTHER_ORG}','${OTHERCONTACT}','${OTHERCANAL}','open') on conflict do nothing;
  `);
});

beforeEach(() => {
  sql(`update conversations set assigned_to_user_id=null, assigned_to_user_name=null,
    assigned_at=null, assignee_kind=null, status='open' where id in ('${CONVERSATION}','${OTHERCONVERSATION}');`);
});

const request = (conversation: string, target: string, reason: string, cas: boolean) =>
  `select count(*) from fn_conversation_assign('${ORG}','${conversation}','${target}','${reason}',null,${cas})`;

describe("invisible free conversation: exception restricted to claim with CAS", () => {
  it.each([
    ["transfer", true],
    ["transfer", false],
    ["routing", true],
    ["claim", false],
  ] as const)("%s with CAS=%s does not cross visibility", (reason, cas) => {
    const before = sql(
      `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}'`,
    );
    expect(countAs(A, request(CONVERSATION, A, reason, cas))).toBe(0);
    expect(
      sql(
        `select count(*) from conversations where id='${CONVERSATION}' and assigned_to_user_id is null`,
      ),
    ).toBe("1");
    expect(
      sql(
        `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}'`,
      ),
    ).toBe(before);
  });

  it("claim with CAS takes over for you, preserving the organization and authorship", () => {
    const before = Number(
      sql(
        `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}' and changed_by='${A}' and to_user_id='${A}' and reason='claim'`,
      ),
    );
    expect(countAs(A, request(CONVERSATION, A, "claim", true))).toBe(1);
    expect(countAs(A, `select count(*) from conversations where id='${CONVERSATION}'`)).toBe(1);
    const after = Number(
      sql(
        `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}' and changed_by='${A}' and to_user_id='${A}' and reason='claim'`,
      ),
    );
    expect(after - before).toBe(1);
  });

  it("does not assign to a third party and does not reach conversations from another organization", () => {
    expect(countAs(A, request(CONVERSATION, B, "claim", true))).toBe(0);
    expect(countAs(A, request(OTHERCONVERSATION, A, "claim", true))).toBe(0);
    expect(
      sql(
        `select count(*) from conversations where id='${OTHERCONVERSATION}' and assigned_to_user_id is null`,
      ),
    ).toBe("1");
  });

  it("two attendants in competing sessions: only one wins and only one event is born", async () => {
    const before = Number(
      sql(
        `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}'`,
      ),
    );
    const execute = promisify(execFile);
    const container = process.env.TEST_DB_CONTAINER;
    if (!container) throw new Error("rode pelo pnpm test:db");
    async function disputar(user: string) {
      const script = `set role authenticated; select set_config('request.jwt.claims','{"sub":"${user}"}',false); ${request(CONVERSATION, user, "claim", true)};`;
      const { stdout } = await execute("docker", [
        "exec",
        container!,
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-tA",
        "-c",
        script,
      ]);


      const lastRow = lastLine(stdout.trim());
      if (!/^\d+$/.test(lastRow)) {
        throw new Error("O claim concorrente não devolveu uma contagem inteira.");
      }
      return Number(lastRow);
    }
    const vencedores = await Promise.all([disputar(A), disputar(B)]);
    expect(vencedores.sort()).toEqual([0, 1]);
    expect(
      sql(
        `select count(*) from conversations where id='${CONVERSATION}' and assigned_to_user_id in ('${A}','${B}')`,
      ),
    ).toBe("1");
    const after = Number(
      sql(
        `select count(*) from conversation_assignment_events where conversation_id='${CONVERSATION}'`,
      ),
    );
    expect(after - before).toBe(1);
  });
});
