import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");


function backfillOf0202(): string {
  const start = BASELINE.indexOf(
    "update public.conversations c\n   set assigned_to_user_name = u.raw_user_meta_data ->> 'full_name'",
  );
  if (start < 0) throw new Error("backfill da 0202 não encontrado em supabase/baseline.sql");
  const end = BASELINE.indexOf(";\n", start);
  return BASELINE.slice(start, end + 2);
}

const MARCADOR_9219 = "-- ---- nome de atendente só para quem tem vínculo com a organização (migration 9219)";


function blockOf9219(): string {
  const start = BASELINE.indexOf(MARCADOR_9219);
  if (start < 0) throw new Error("bloco da 9219 não encontrado em supabase/baseline.sql");
  const end = BASELINE.indexOf("\n-- ---- ", start + MARCADOR_9219.length);
  const block = end < 0 ? BASELINE.slice(start) : BASELINE.slice(start, end);
  if (!/set assigned_to_user_name = null/.test(block)) {
    throw new Error("bloco extraído não zera o nome (extração quebrada)");
  }
  return block;
}

const ORG = "9219cccc-0000-4000-8000-000000000001";
const OTHER_ORG = "9219cccc-0000-4000-8000-000000000002";
const SESSION = "9219cccc-2222-4000-8000-000000000001";

const MEMBER = "9219cccc-1111-4000-8000-000000000001";
const EXMEMBER = "9219cccc-1111-4000-8000-000000000002";
const DEOTHERORG = "9219cccc-1111-4000-8000-000000000003";
const WITHOUTVINCULO = "9219cccc-1111-4000-8000-000000000004";

const USERS: Array<[string, string]> = [
  [MEMBER, "Ana Membro"],
  [EXMEMBER, "Bia Ex-Membro"],
  [DEOTHERORG, "Caio Outra Org"],
  [WITHOUTVINCULO, "Davi Sem Vinculo"],
];


const CONVERSATION: Record<string, string> = Object.fromEntries(
  USERS.map(([id], i) => [id, `9219cccc-4444-4000-8000-00000000000${i + 1}`]),
);

beforeAll(() => {
  const users = USERS.map(
    ([id, name]) =>
      `insert into auth.users (id, email, raw_user_meta_data)
         values ('${id}', '${id}@invariant.test', '{"full_name": "${name}"}'::jsonb)
         on conflict do nothing;`,
  ).join("\n");
  const conversations = USERS.map(([id], i) => {
    const contact = `9219cccc-3333-4000-8000-00000000000${i + 1}`;
    return `
      insert into public.contacts (id, organization_id, display_name)
        values ('${contact}', '${ORG}', 'Contato 9219 ${i + 1}') on conflict do nothing;
      insert into public.conversations
          (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at)
        values ('${CONVERSATION[id]}', '${ORG}', '${contact}', '${SESSION}', 'claimed', '${id}', now())
        on conflict do nothing;`;
  }).join("\n");

  sql(`
    ${users}
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'inv-9219', 'Org 9219', 'Org 9219'),
             ('${OTHER_ORG}', 'inv-9219-outra', 'Outra 9219', 'Outra 9219')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at)
      values ('${MEMBER}', '${ORG}', 'agent', now(), null),
             ('${EXMEMBER}', '${ORG}', 'agent', now(), now()),
             ('${DEOTHERORG}', '${OTHER_ORG}', 'agent', now(), null)
      on conflict do nothing;
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'inv-9219', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    ${conversations}
  `);
});


function namesAfter(preparation: string, block: string): Record<string, string | null> {
  const ids = USERS.map(([id]) => `'${CONVERSATION[id]}'`).join(", ");
  const out = sql(`
    begin;
    ${preparation}
    ${block}
    select assigned_to_user_id || '=' || coalesce(assigned_to_user_name, '<null>')
      from public.conversations where id in (${ids});
    rollback;
  `);
  const names: Record<string, string | null> = {};
  for (const row of out.split("\n")) {
    const m = /^([0-9a-f-]{36})=(.*)$/.exec(row.trim());
    const [, id, name] = m ?? [];
    if (id) names[id] = name === "<null>" ? null : (name ?? null);
  }
  if (Object.keys(names).length !== USERS.length) {
    throw new Error(`esperava ${USERS.length} conversas, li: ${out}`);
  }
  return names;
}

const IDS = USERS.map(([id]) => `'${CONVERSATION[id]}'`).join(", ");

describe("backfill from 0202 (re-applied by update.sh)", () => {
  it("only fill in the name of those who have or had ties to the organization of the conversation", () => {
    const names = namesAfter(
      `update public.conversations set assigned_to_user_name = null where id in (${IDS});`,
      backfillOf0202(),
    );
    expect(names[MEMBER]).toBe("Ana Membro");
    expect(names[EXMEMBER]).toBe("Bia Ex-Membro");
    expect(names[DEOTHERORG]).toBeNull();
    expect(names[WITHOUTVINCULO]).toBeNull();
  });
});

describe("block 9219 (forward-fix, re-applied by update.sh)", () => {
  const namesRecorded = USERS.map(
    ([id, name]) =>
      `update public.conversations set assigned_to_user_name = '${name}' where id = '${CONVERSATION[id]}';`,
  ).join("\n");

  it("resets the name of those who have no ties and maintains that of a member and former member", () => {
    const names = namesAfter(namesRecorded, blockOf9219());
    expect(names[MEMBER]).toBe("Ana Membro");
    expect(names[EXMEMBER]).toBe("Bia Ex-Membro");
    expect(names[DEOTHERORG]).toBeNull();
    expect(names[WITHOUTVINCULO]).toBeNull();
  });

  it("re-applied twice, ends in the same state", () => {
    const block = blockOf9219();
    expect(namesAfter(namesRecorded, `${block}\n${block}`)).toEqual(namesAfter(namesRecorded, block));
  });
});
