import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_AGENT_B,
  GOV_ORG,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const NOTE = "d0d0d0d0-0478-4000-8000-000000000040";

const PROBE = "d0d0d0d0-0478-4000-8000-000000000041";
const PROBE_B = "d0d0d0d0-0478-4000-8000-000000000042";

const PLAT_ADMIN = "d0d0d0d0-0478-4000-8000-000000000050";

const insertNote = (id: string, author: string) =>
  `insert into public.conversation_notes (id, organization_id, conversation_id, body, created_by_user_id, created_by_name)
     values ('${id}', '${GOV_ORG}', '${GOV_CONV_AGENT_B}', 'sonda de escrita', '${author}', 'sonda')`;

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.conversation_notes where id in ('${PROBE}', '${PROBE_B}');
    insert into public.conversation_notes
      (id, organization_id, conversation_id, body, created_by_user_id, created_by_name)
      values ('${NOTE}', '${GOV_ORG}', '${GOV_CONV_AGENT_B}', 'nota na conversa do B', '${GOV_AGENT_B}', 'seed')
      on conflict (id) do update set body = excluded.body, created_by_user_id = '${GOV_AGENT_B}';

    insert into auth.users (id, email)
      values ('${PLAT_ADMIN}', 'plat-admin-0478@invariant.test') on conflict do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
      values ('${PLAT_ADMIN}', '${PLAT_ADMIN}', 'full', false, 'Invariante 0478')
      on conflict (user_id) do update set revoked_at = null, scope = 'full';
  `);
});

describe("0478 — writing follows the visibility of the conversation", () => {
  it("anyone who DOESN'T see the conversation doesn't add a note to it", () => {
    expect(writeCountAs(GOV_AGENT_A, insertNote(PROBE, GOV_AGENT_A))).toBe(0);
  });

  it("whoever DOESN'T see the conversation doesn't change its grade", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.conversation_notes set body = 'alterada' where id = '${NOTE}'`,
      ),
    ).toBe(0);
  });

  it("Anyone who DOESN'T see the conversation doesn't delete the note", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.conversation_notes where id = '${NOTE}'`),
    ).toBe(0);
  });

  it("POSITIVE CONTROL: the owner of the conversation inserts and changes notes in it", () => {
    expect(writeCountAs(GOV_AGENT_B, insertNote(PROBE_B, GOV_AGENT_B))).toBe(1);
    expect(
      writeCountAs(
        GOV_AGENT_B,
        `update public.conversation_notes set body = 'nota na conversa do B' where id = '${NOTE}'`,
      ),
    ).toBe(1);
  });
});

describe("0478 — platform admin continues to see", () => {
  it("platform admin not linked to the org reads the note", () => {
    const count = `select count(*) from public.conversation_notes where id = '${NOTE}';`;
    expect(countAs(PLAT_ADMIN, count)).toBe(1);
  });
});
