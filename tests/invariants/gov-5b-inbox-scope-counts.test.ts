import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";

const ORG = "a1b2c3d4-0000-4000-8000-000000000001";
const AGENT = "a1b2c3d4-1111-4000-8000-000000000001";
const OTHER_AGENT = "a1b2c3d4-1111-4000-8000-000000000002";
const MANAGER = "a1b2c3d4-1111-4000-8000-000000000003";
const SESSION = "a1b2c3d4-2222-4000-8000-000000000001";
const CONTACT_MINE = "a1b2c3d4-3333-4000-8000-000000000001";
const CONTACT_QUEUE = "a1b2c3d4-3333-4000-8000-000000000002";
const CONTACT_OTHER = "a1b2c3d4-3333-4000-8000-000000000003";
const CONV_MINE = "a1b2c3d4-4444-4000-8000-000000000001";
const CONV_QUEUE = "a1b2c3d4-4444-4000-8000-000000000002";
const CONV_OTHER = "a1b2c3d4-4444-4000-8000-000000000003";

const ALL = `select count(*) from public.conversations where organization_id = '${ORG}';`;
const UNASSIGNED = `select count(*) from public.conversations
  where organization_id = '${ORG}' and assigned_to_user_id is null and status = 'open';`;
const mineFor = (uid: string) => `select count(*) from public.conversations
  where organization_id = '${ORG}' and assigned_to_user_id = '${uid}';`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'gov5b-agent@invariant.test'),
      ('${OTHER_AGENT}', 'gov5b-other@invariant.test'),
      ('${MANAGER}', 'gov5b-manager@invariant.test')
      on conflict do nothing;

    -- Org em modo default own_and_unassigned (explícito p/ não depender do fallback).
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'gov5b', 'Gov 5b Org', 'Gov 5b',
              jsonb_build_object('visibility_mode', 'own_and_unassigned'))
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}', '${ORG}', 'agent', now()),
      ('${OTHER_AGENT}', '${ORG}', 'agent', now()),
      ('${MANAGER}', '${ORG}', 'manager', now())
      on conflict do nothing;

    do $gov$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'gov5b', '\\x00'::bytea);
    exception when unique_violation then null; end $gov$;

    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT_MINE}', '${ORG}', 'Gov5b Mine'),
      ('${CONTACT_QUEUE}', '${ORG}', 'Gov5b Queue'),
      ('${CONTACT_OTHER}', '${ORG}', 'Gov5b Other')
      on conflict do nothing;

    -- 1 minha (AGENT), 1 fila (sem dono), 1 de outro agent (fora do escopo).
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at) values
      ('${CONV_MINE}', '${ORG}', '${CONTACT_MINE}', '${SESSION}', 'claimed', '${AGENT}', now())
      on conflict do nothing;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONV_QUEUE}', '${ORG}', '${CONTACT_QUEUE}', '${SESSION}', 'open')
      on conflict do nothing;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at) values
      ('${CONV_OTHER}', '${ORG}', '${CONTACT_OTHER}', '${SESSION}', 'claimed', '${OTHER_AGENT}', now())
      on conflict do nothing;
  `);
});

describe("G4-02 — counts per vision are RLS-scoped", () => {
  it("agent in the 'All' view only counts the scope (own + queue), NOT the total of the org", () => {

    expect(countAs(AGENT, ALL)).toBe(2);
  });

  it("manager in the 'All' view counts the total of the org (org-wide read)", () => {
    expect(countAs(MANAGER, ALL)).toBe(3);
  });

  it("anti-admin proof: agent (2) < manager (3) — the count inherits the RLS of the caller", () => {
    expect(countAs(AGENT, ALL)).toBeLessThan(countAs(MANAGER, ALL));
  });

  it("agent 'Queue' = open conversations with no owner in their scope", () => {
    expect(countAs(AGENT, UNASSIGNED)).toBe(1);
  });

  it("agent 'My' = only those assigned to him", () => {
    expect(countAs(AGENT, mineFor(AGENT))).toBe(1);
  });

  it("forcing ?filter=all does not leak: agent does not count another agent's conversation", () => {
    expect(
      countAs(
        AGENT,
        `select count(*) from public.conversations where id = '${CONV_OTHER}';`,
      ),
    ).toBe(0);
  });
});
