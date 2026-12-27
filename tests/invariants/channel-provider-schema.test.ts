import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

function newOrg(slug: string): string {
  sql(`
    insert into public.organizations (slug, legal_name, display_name)
    values ('${slug}', 'inv 0087', 'inv 0087');
  `);
  return sql(`select id from public.organizations where slug = '${slug}'`).trim();
}


function insertSession(org: string, cols: Record<string, string>): string {
  const names = ["organization_id", "webhook_secret_encrypted", ...Object.keys(cols)];
  const vals = [`'${org}'`, `'\\x00'::bytea`, ...Object.values(cols)];
  return sql(`
    insert into public.channel_sessions (${names.join(", ")})
    values (${vals.join(", ")});
    select 'ok';
  `);
}

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {

    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("o INSERT passou — a trava não existe neste banco");
}

describe("0087 · the session channel reaches the clone", () => {
  it("the column exists in the baseline, with default 'waha' and not null", () => {
    expect(
      sql(`select column_default, is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'channel_sessions'
              and column_name = 'provider'`),
    ).toBe("'waha'::text|NO");
  });

  it("the three columns of the meta_cloud branch exist", () => {
    const cols = sql(`select column_name from information_schema.columns
                       where table_schema = 'public' and table_name = 'channel_sessions'
                         and column_name like 'meta\\_%' order by 1`).split("\n");
    expect(cols).toEqual([
      "meta_connection_origin",
      "meta_phone_number_id",
      "meta_token_encrypted",
      "meta_waba_id",
      "meta_webhook_override_em",
      "meta_webhook_override_erro",
      "meta_webhook_override_uri",
    ]);
  });

  it("waha_session_name is no longer mandatory — otherwise meta_cloud is inexpressible", () => {
    expect(
      sql(`select attnotnull from pg_attribute
            where attrelid = 'public.channel_sessions'::regclass and attname = 'waha_session_name'`),
    ).toBe("f");
  });

  it("meta_cloud session without meta_phone_number_id is REFUSED by bank", () => {
    const org = newOrg(`inv-0087-a-${Date.now()}`);
    const msg = errorOf(() =>
      insertSession(org, { provider: `'meta_cloud'`, waha_session_name: "null" }),
    );
    expect(msg).toMatch(/channel_sessions_provider_ref_check/);
  });

  it("waha session without waha_session_name is REFUSED — the union is valid in BOTH branches", () => {
    const org = newOrg(`inv-0087-b-${Date.now()}`);
    const msg = errorOf(() => insertSession(org, { waha_session_name: "null" }));
    expect(msg).toMatch(/channel_sessions_provider_ref_check/);
  });

  it("provider outside the vocabulary is REFUSED", () => {
    const org = newOrg(`inv-0087-c-${Date.now()}`);
    const msg = errorOf(() =>
      insertSession(org, { provider: `'canal_inexistente'`, waha_session_name: `'s-c'` }),
    );
    expect(msg).toMatch(/channel_sessions_provider_check/);
  });

  it("the same number in TWO providers in the same org is REFUSED", () => {
    const org = newOrg(`inv-0087-d-${Date.now()}`);
    const phone = `'+5531999998888'`;
    insertSession(org, { waha_session_name: `'s-d1'`, phone_number: phone });
    const msg = errorOf(() =>
      insertSession(org, {
        provider: `'meta_cloud'`,
        waha_session_name: "null",
        meta_phone_number_id: `'123456'`,
        phone_number: phone,
      }),
    );
    expect(msg).toMatch(/channel_sessions_phone_per_org_unique/);
  });

  it("CHECK vocabulary is the same as ChannelProvider in lib/channels/types.ts", () => {
    const def = sql(`select pg_get_constraintdef(oid) from pg_constraint
                      where conrelid = 'public.channel_sessions'::regclass
                        and conname = 'channel_sessions_provider_check'`);
    const ofDatabase = [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!).sort();
    expect(ofDatabase.length).toBeGreaterThan(0);

    const source = readFileSync("lib/channels/types.ts", "utf8");
    const decl = /type\s+ChannelProvider\s*=([^;]*);/s.exec(source);
    if (!decl) {
      throw new Error(
        "extrator: não achei `type ChannelProvider = ...` em lib/channels/types.ts. " +
          "Corrigir o extrator é o conserto; apagar a asserção NÃO.",
      );
    }
    const ofTs = [...decl[1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!).sort();
    expect(ofTs.length).toBeGreaterThan(0);

    expect(ofTs).toEqual(ofDatabase);
  });

  it("the webhook file accepts the Telegram robot (9342): the raw body is not lost", () => {
    const org = newOrg(`inv-0087-tg-${Date.now()}`);
    expect(
      sql(`
        insert into public.webhook_events_log (organization_id, provider, raw_body, valid_signature, status, received_at)
        values ('${org}', 'telegram', '{}', true, 'received', now());
        select count(*) from public.webhook_events_log where organization_id = '${org}' and provider = 'telegram';
      `).split("\n").pop(),
    ).toBe("1");

    const msg = errorOf(() =>
      sql(`insert into public.webhook_events_log (organization_id, provider, raw_body, valid_signature, status, received_at)
           values ('${org}', 'canal_inexistente', '{}', true, 'received', now()); select 'ok';`),
    );
    expect(msg).toMatch(/webhook_events_log_provider_check/);
  });

  it("meta_cloud sessions coexist: the UNIQUE of waha_session_name does not bar NULLs", () => {


    const org = newOrg(`inv-0087-e-${Date.now()}`);
    insertSession(org, {
      provider: `'meta_cloud'`,
      waha_session_name: "null",
      meta_phone_number_id: `'111'`,
    });
    insertSession(org, {
      provider: `'meta_cloud'`,
      waha_session_name: "null",
      meta_phone_number_id: `'222'`,
    });
    expect(
      sql(`select count(*) from public.channel_sessions
            where organization_id = '${org}' and provider = 'meta_cloud'`),
    ).toBe("2");
  });
});
