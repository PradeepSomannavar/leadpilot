import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

function novaOrg(slug: string): string {
  sql(`
    insert into public.organizations (slug, legal_name, display_name)
    values ('${slug}', 'inv 0087', 'inv 0087');
  `);
  return sql(`select id from public.organizations where slug = '${slug}'`).trim();
}

/** Insere uma sessão como service_role (RLS fora do caminho — o alvo é a constraint). */
function insertSession(org: string, cols: Record<string, string>): string {
  const nomes = ["organization_id", "webhook_secret_encrypted", ...Object.keys(cols)];
  const vals = [`'${org}'`, `'\\x00'::bytea`, ...Object.values(cols)];
  return sql(`
    insert into public.channel_sessions (${nomes.join(", ")})
    values (${vals.join(", ")});
    select 'ok';
  `);
}

function erroDe(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    // execFileSync joga o stderr do psql em `stderr`; a mensagem do Error só traz o exit.
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("o INSERT passou — a trava não existe neste banco");
}

describe("0087 · o canal da sessão chega ao clone", () => {
  it("a coluna existe no baseline, com default 'waha' e not null", () => {
    expect(
      sql(`select column_default, is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'channel_sessions'
              and column_name = 'provider'`),
    ).toBe("'waha'::text|NO");
  });

  it("as três colunas do ramo meta_cloud existem", () => {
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

  it("waha_session_name deixou de ser obrigatório — senão meta_cloud é inexprimível", () => {
    expect(
      sql(`select attnotnull from pg_attribute
            where attrelid = 'public.channel_sessions'::regclass and attname = 'waha_session_name'`),
    ).toBe("f");
  });

  it("sessão meta_cloud sem meta_phone_number_id é RECUSADA pelo banco", () => {
    const org = novaOrg(`inv-0087-a-${Date.now()}`);
    const msg = erroDe(() =>
      insertSession(org, { provider: `'meta_cloud'`, waha_session_name: "null" }),
    );
    expect(msg).toMatch(/channel_sessions_provider_ref_check/);
  });

  it("sessão waha sem waha_session_name é RECUSADA — a união vale nos DOIS ramos", () => {
    const org = novaOrg(`inv-0087-b-${Date.now()}`);
    const msg = erroDe(() => insertSession(org, { waha_session_name: "null" }));
    expect(msg).toMatch(/channel_sessions_provider_ref_check/);
  });

  it("provider fora do vocabulário é RECUSADO", () => {
    const org = novaOrg(`inv-0087-c-${Date.now()}`);
    const msg = erroDe(() =>
      insertSession(org, { provider: `'canal_inexistente'`, waha_session_name: `'s-c'` }),
    );
    expect(msg).toMatch(/channel_sessions_provider_check/);
  });

  it("o mesmo número em DOIS providers na mesma org é RECUSADO", () => {
    const org = novaOrg(`inv-0087-d-${Date.now()}`);
    const fone = `'+5531999998888'`;
    insertSession(org, { waha_session_name: `'s-d1'`, phone_number: fone });
    const msg = erroDe(() =>
      insertSession(org, {
        provider: `'meta_cloud'`,
        waha_session_name: "null",
        meta_phone_number_id: `'123456'`,
        phone_number: fone,
      }),
    );
    expect(msg).toMatch(/channel_sessions_phone_per_org_unique/);
  });

  it("o vocabulário do CHECK é o mesmo do ChannelProvider em lib/channels/types.ts", () => {
    const def = sql(`select pg_get_constraintdef(oid) from pg_constraint
                      where conrelid = 'public.channel_sessions'::regclass
                        and conname = 'channel_sessions_provider_check'`);
    const doBanco = [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!).sort();
    expect(doBanco.length).toBeGreaterThan(0);

    const fonte = readFileSync("lib/channels/types.ts", "utf8");
    const decl = /type\s+ChannelProvider\s*=([^;]*);/s.exec(fonte);
    if (!decl) {
      throw new Error(
        "extrator: não achei `type ChannelProvider = ...` em lib/channels/types.ts. " +
          "Corrigir o extrator é o conserto; apagar a asserção NÃO.",
      );
    }
    const doTs = [...decl[1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!).sort();
    expect(doTs.length).toBeGreaterThan(0);

    expect(doTs).toEqual(doBanco);
  });

  it("o arquivo do webhook aceita o robô do Telegram (9342): o corpo cru não se perde", () => {
    const org = novaOrg(`inv-0087-tg-${Date.now()}`);
    expect(
      sql(`
        insert into public.webhook_events_log (organization_id, provider, raw_body, valid_signature, status, received_at)
        values ('${org}', 'telegram', '{}', true, 'received', now());
        select count(*) from public.webhook_events_log where organization_id = '${org}' and provider = 'telegram';
      `).split("\n").pop(),
    ).toBe("1");
    // E a guarda continua: provedor que ninguém decidiu segue recusado.
    const msg = erroDe(() =>
      sql(`insert into public.webhook_events_log (organization_id, provider, raw_body, valid_signature, status, received_at)
           values ('${org}', 'canal_inexistente', '{}', true, 'received', now()); select 'ok';`),
    );
    expect(msg).toMatch(/webhook_events_log_provider_check/);
  });

  it("sessões meta_cloud convivem: a UNIQUE de waha_session_name não barra NULLs", () => {
    // Consequência do `drop not null` que passa despercebida até o segundo número
    // Cloud API não entrar: no Postgres NULLs são distintos entre si numa UNIQUE.
    const org = novaOrg(`inv-0087-e-${Date.now()}`);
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
