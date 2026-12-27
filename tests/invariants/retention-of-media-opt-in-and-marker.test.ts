import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";


const id = (n: number, k: string) => `4370000${n}-0000-4000-8000-${k.padStart(12, "0")}`;

const DISABLED = 1;
const ENABLED = 2;
const PADRAO = 3;
const WITH_LGPD = 4;
const REAPLICA_OFF = 5;
const REAPLICA_ON = 6;
const VPS_OLD = 7;

const org = (n: number) => id(n, "1");
const old = (n: number) => id(n, "d1");
const newValue = (n: number) => id(n, "d2");
const path = (n: number, name: string) => `${org(n)}/${id(n, "b2")}/${name}`;

const inQueue = (p: string) =>
  Number(lastLine(sql(`select count(*) from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${p}'`)));
const status = (msg: string) =>
  lastLine(sql(`select coalesce(metadata->>'media_status', '') from messages where id = '${msg}'`));
const ponteirosNulos = (msg: string) =>
  lastLine(sql(`select (media_storage_path is null)::text || '|' || (media_url is null)::text from messages where id = '${msg}'`));
const switchValue = (n: number) =>
  lastLine(sql(`select media_retention_enforced::text from organizations where id = '${org(n)}'`));
const run = () => JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));

function builds(n: number, enabled: boolean | null): void {
  const o = org(n);
  const [account, conv, sess] = [id(n, "b1"), id(n, "b2"), id(n, "b3")];
  const pv = path(n, "v.jpg");
  const pn = path(n, "n.jpg");
  const column = enabled === null ? "" : ", media_retention_enforced";
  const value = enabled === null ? "" : `, ${enabled}`;
  sql(`
    insert into storage.buckets (id, name) values ('whatsapp-media', 'whatsapp-media') on conflict (id) do nothing;
    insert into organizations (id, slug, legal_name, display_name, media_retention_days${column})
      values ('${o}', 'org-midia-0557-${n}', 'Org ${n}', 'Org ${n}', 10${value});
    insert into contacts (id, organization_id, name, phone_number)
      values ('${account}', '${o}', 'Cliente', '+55119000557${n}');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${sess}', '${o}', 'midia-0557-${n}', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${conv}', '${o}', '${account}', '${sess}', 'open', false);
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, sent_via, sent_at, created_at, media_storage_path, media_url)
      values ('${old(n)}', '${o}', '${conv}', '${sess}', '${account}', 'image', 'inbound', 'delivered', 'external_device',
              now() - interval '100 days', now() - interval '100 days', '${pv}', 'https://p.test/${pv}'),
             ('${newValue(n)}', '${o}', '${conv}', '${sess}', '${account}', 'image', 'inbound', 'delivered', 'external_device',
              now() - interval '5 days', now() - interval '5 days', '${pn}', 'https://p.test/${pn}');
    insert into storage.objects (bucket_id, name, metadata, created_at) values
      ('whatsapp-media', '${pv}', '{"size": 100}'::jsonb, now() - interval '100 days'),
      ('whatsapp-media', '${pn}', '{"size": 100}'::jsonb, now() - interval '5 days');
  `);
}


function excerptOfAppendix(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf("(migration 0557) ----");
  const end = baseline.indexOf("create or replace function public.fn_enfileirar_midia_vencida", start);
  if (start < 0 || end < 0) throw new Error("INSTRUMENTO: bloco da 0557 não achado no baseline");
  const excerpt = baseline.slice(baseline.lastIndexOf("\n", start) + 1, end);

  if (!excerpt.includes("add column if not exists media_retention_enforced")) {
    throw new Error("INSTRUMENTO: o trecho não contém o alter table da 0557");
  }
  return excerpt;
}

describe("fn_enfileirar_midia_vencida — switch, floor, insulation, LGPD and marker (0557)", () => {
  it("the default is ON: whoever did not choose anything continues with the cleaning, on the 30-day floor", () => {
    builds(PADRAO, null);
    expect(switchValue(PADRAO)).toBe("true");

    run();

    expect(inQueue(path(PADRAO, "v.jpg"))).toBe(1);
    expect(inQueue(path(PADRAO, "n.jpg"))).toBe(0);
    expect(status(old(PADRAO))).toBe("expired");
    expect(ponteirosNulos(old(PADRAO))).toBe("true|true");
    expect(lastLine(sql(`select metadata->>'media_retention_days' from messages where id = '${old(PADRAO)}'`))).toBe("30");
    expect(status(newValue(PADRAO))).toBe("");
  });

  it("when turned off, nothing expires, and the connected neighbor expires (isolation)", () => {
    builds(DISABLED, false);
    builds(ENABLED, true);

    run();
    expect(inQueue(path(DISABLED, "v.jpg"))).toBe(0);
    expect(status(old(DISABLED))).toBe("");
    expect(ponteirosNulos(old(DISABLED))).toBe("false|false");
    expect(inQueue(path(ENABLED, "v.jpg"))).toBe(1);
    expect(status(old(ENABLED))).toBe("expired");
  });

  it("LGPD order in progress suspends expiration; finished, she comes back", () => {
    builds(WITH_LGPD, true);
    const order = id(WITH_LGPD, "e1");
    sql(`insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
           values ('${order}', '${org(WITH_LGPD)}', 'data_request', 'manual', 'tenant', now() + interval '7 days');`);

    run();
    expect(inQueue(path(WITH_LGPD, "v.jpg"))).toBe(0);
    expect(status(old(WITH_LGPD))).toBe("");

    sql(`update lgpd_requests set status = 'completed', completed_at = now() where id = '${order}';`);
    run();
    expect(inQueue(path(WITH_LGPD, "v.jpg"))).toBe(1);
    expect(status(old(WITH_LGPD))).toBe("expired");
  });

  it("reapplying the appendix (update.sh) twice doesn't flip anyone's switch", () => {
    builds(REAPLICA_OFF, false);
    builds(REAPLICA_ON, true);
    const excerpt = excerptOfAppendix();

    sql(excerpt);
    sql(excerpt);
    expect(switchValue(REAPLICA_OFF)).toBe("false");
    expect(switchValue(REAPLICA_ON)).toBe("true");
  });

  it("when updating a VPS without the column, the organization that already existed is CONNECTED", () => {
    builds(VPS_OLD, null);
    const after = lastLine(
      sql(`
        begin;
        alter table public.organizations drop column media_retention_enforced;
        ${excerptOfAppendix()}
        select media_retention_enforced::text from organizations where id = '${org(VPS_OLD)}';
        commit;
      `)
        .split("\n")
        .filter((l) => l === "true" || l === "false")
        .join("\n"),
    );
    expect(after).toBe("true");
  });
});
