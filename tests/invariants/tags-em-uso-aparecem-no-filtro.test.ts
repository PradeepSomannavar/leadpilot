import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_VIEWER, GOV_CONV_UNASSIGNED, seedGov, sql } from "./gov-helpers";

const NEIGHBOR_ORG = "eeeeeeee-0000-4000-8000-000000000001";
const NEIGHBOR_CONTACT = "eeeeeeee-3333-4000-8000-000000000001";
const NEIGHBOR_SESSION = "eeeeeeee-2222-4000-8000-000000000001";
const NEIGHBOR_CONV = "eeeeeeee-4444-4000-8000-000000000001";

const TAG_OF_HOME = "etiqueta-em-uso-so-na-casa";
const TAG_OF_NEIGHBOR = "etiqueta-secreta-da-vizinha";
const TAG_THAT_NOBODY_APLICOU = "etiqueta-que-ninguem-aplicou";

function callHow(userId: string, org: string): string[] {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select 'TAG:' || tag from public.fn_tags_de_conversa_em_uso('${org}');
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("TAG:"))
    .map((l) => l.slice("TAG:".length));
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${NEIGHBOR_ORG}', 'viz-tags', 'Vizinha Tags Org', 'Vizinha Tags')
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${NEIGHBOR_CONTACT}', '${NEIGHBOR_ORG}', 'Contato Vizinho')
      on conflict do nothing;
    -- Mesmas colunas que gov-helpers usa: webhook_secret_encrypted e NOT NULL.
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${NEIGHBOR_SESSION}', '${NEIGHBOR_ORG}', 'viz-tags-inv', '\\x00'::bytea)
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, tags)
      values ('${NEIGHBOR_CONV}', '${NEIGHBOR_ORG}', '${NEIGHBOR_CONTACT}', '${NEIGHBOR_SESSION}', 'open',
              array['${TAG_OF_NEIGHBOR}']::text[])
      on conflict (id) do update set tags = excluded.tags;

    update public.conversations
       set tags = array['${TAG_OF_HOME}']::text[]
     where id = '${GOV_CONV_UNASSIGNED}';
  `);
});

describe("fn_tags_de_conversa_em_uso — the tags in use, and only those from the organization itself", () => {
  it("⭐ tag applied to a conversation appears even outside the canonical vocabulary", () => {
    expect(callHow(GOV_VIEWER, GOV_ORG)).toContain(TAG_OF_HOME);
  });

  it("VACUUM GUARD: label that no one applied DOES NOT appear", () => {


    expect(callHow(GOV_VIEWER, GOV_ORG)).not.toContain(TAG_THAT_NOBODY_APLICOU);
  });

  it("⛔ ISOLATION: member of organization A asks for B's tags and receives ZERO", () => {


    const leak = callHow(GOV_VIEWER, NEIGHBOR_ORG);
    expect(leak).toEqual([]);
    expect(leak).not.toContain(TAG_OF_NEIGHBOR);
  });

  it("⛔ `anon` DOES NOT have EXECUTE in the function — asked the catalog", () => {
    const has = sql(`
      select has_function_privilege(
        'anon', 'public.fn_tags_de_conversa_em_uso(uuid)', 'EXECUTE'
      );
    `).trim();
    expect(has, "anon TEM execute na função — o `revoke` sumiu").toBe("f");
  });

  it("CONTROL: `authenticated` HAS EXECUTE — revoke cannot take the legitimate one with it", () => {


    const has = sql(`
      select has_function_privilege(
        'authenticated', 'public.fn_tags_de_conversa_em_uso(uuid)', 'EXECUTE'
      );
    `).trim();
    expect(has, "authenticated perdeu execute — o filtro de tag para de funcionar").toBe("t");
  });
});
