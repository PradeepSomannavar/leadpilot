import { describe, it, expect, beforeAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { sql } from "./gov-helpers";

function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}


function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) out.push(current);
  return out;
}

function orNodeToSql(node: string): string {
  const n = node.trim();
  if (n.startsWith("and(") && n.endsWith(")")) {
    return `(${splitTopLevel(n.slice(4, -1)).map(orNodeToSql).join(" and ")})`;
  }
  const i = n.indexOf(".");
  const j = n.indexOf(".", i + 1);
  if (i < 0 || j < 0) throw new Error(`FakeQuery: cláusula .or() irreconhecível: ${node}`);
  const col = n.slice(0, i);
  const op = n.slice(i + 1, j);
  const val = n.slice(j + 1);
  const sqlOp = { lt: "<", gt: ">", lte: "<=", gte: ">=", eq: "=" }[op];


  if (!sqlOp) throw new Error(`FakeQuery: operador .or() não suportado: ${op}`);
  return `${col} ${sqlOp} ${sqlString(val)}`;
}

type Res = { data: unknown; error: { message: string } | null };

class FakeQuery implements PromiseLike<Res> {
  private cols = "*";
  private eqs: Array<{ col: string; val: unknown }> = [];
  private ors: string[] = [];
  private orders: Array<{ col: string; asc: boolean }> = [];
  private limitN?: number;

  constructor(private table: string) {}

  select(cols: string): this {
    this.cols = cols;
    return this;
  }
  eq(col: string, val: unknown): this {
    this.eqs.push({ col, val });
    return this;
  }
  or(raw: string): this {
    this.ors.push(`(${splitTopLevel(raw).map(orNodeToSql).join(" or ")})`);
    return this;
  }
  order(col: string, opts: { ascending: boolean }): this {
    this.orders.push({ col, asc: opts.ascending });
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }

  private toSql(): string {
    const where = [
      ...this.eqs.map((f) => `${f.col} = ${sqlString(String(f.val))}`),
      ...this.ors,
    ];
    let q = `select ${this.cols} from public.${this.table}`;
    if (where.length) q += ` where ${where.join(" and ")}`;
    if (this.orders.length) {
      q += ` order by ${this.orders.map((o) => `${o.col} ${o.asc ? "asc" : "desc"}`).join(", ")}`;
    }
    if (this.limitN !== undefined) q += ` limit ${this.limitN}`;
    return q;
  }

  private async execute(): Promise<Res> {
    try {
      const out = sql(`select coalesce(json_agg(t), '[]') from (${this.toSql()}) t;`);
      return { data: JSON.parse(out), error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  then<T_1 = Res, T_2 = never>(
    onfulfilled?: ((v: Res) => T_1 | PromiseLike<T_1>) | null,
    onrejected?: ((r: unknown) => T_2 | PromiseLike<T_2>) | null,
  ): PromiseLike<T_1 | T_2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function fakeAdminClient(): SupabaseClient {
  return { from: (t: string) => new FakeQuery(t) } as unknown as SupabaseClient;
}

const ORG = "aaaabbbb-1111-4000-8000-000000000001";
const ORGNEIGHBOR = "aaaabbbb-1111-4000-8000-0000000000ff";
const CONTACT = "aaaabbbb-2222-4000-8000-000000000001";


const CONTACT_SHORT = "aaaabbbb-2222-4000-8000-0000000000ff";
const SESSION = "aaaabbbb-3333-4000-8000-000000000001";
const CONV = "aaaabbbb-4444-4000-8000-000000000001";
const CONV_SHORT = "aaaabbbb-4444-4000-8000-0000000000ff";
const USER = "aaaabbbb-5555-4000-8000-000000000001";
const SHORT_TOTAL = 3;

const TOTAL = 64;
const LIMIT = 50;

const TIED = 4;
const BASE_MS = Date.parse("2026-08-03T16:00:00.000Z");

function msgId(i: number): string {
  return `aaaabbbb-6666-4000-8000-${String(TOTAL - i).padStart(12, "0")}`;
}

function sentAt(i: number): string {

  const idx = i >= TOTAL - TIED ? TOTAL - TIED : i;
  return new Date(BASE_MS + idx * 60_000).toISOString();
}

function body(i: number): string {
  return `msg-${String(i + 1).padStart(2, "0")}`;
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "invariante-messages-list",
};

beforeAll(() => {
  const rows = Array.from({ length: TOTAL }, (_, i) =>
    `('${msgId(i)}','${ORG}','${CONV}','${SESSION}','${CONTACT}','text',` +
    `'${i % 2 === 0 ? "inbound" : "outbound"}','${i % 2 === 0 ? "received" : "sent"}',` +
    `'${i % 2 === 0 ? "crm" : "user"}','${body(i)}','${sentAt(i)}')`,
  ).join(",\n      ");

  const rowsShort = Array.from({ length: SHORT_TOTAL }, (_, i) =>
    `('aaaabbbb-7777-4000-8000-${String(i).padStart(12, "0")}','${ORG}','${CONV_SHORT}','${SESSION}',` +
    `'${CONTACT_SHORT}','text','inbound','received','crm','curta-${i + 1}',` +
    `'${new Date(BASE_MS + i * 60_000).toISOString()}')`,
  ).join(",\n      ");

  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-msgs-list', 'Invariante Mensagens LTDA', 'Invariante Mensagens'),
      ('${ORGNEIGHBOR}', 'inv-msgs-vizinha', 'Vizinha LTDA', 'Vizinha')
      on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, name, phone_number) values
      ('${CONTACT}', '${ORG}', 'Contato Invariante', '+5511900000064'),
      ('${CONTACT_SHORT}', '${ORG}', 'Contato Conversa Curta', '+5511900000003')
      on conflict (id) do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
      values ('${SESSION}', '${ORG}', 'inv-msgs-session', '\\x00'::bytea, 'WORKING')
      on conflict (id) do nothing;

    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONV}', '${ORG}', '${CONTACT}', '${SESSION}', 'open'),
      ('${CONV_SHORT}', '${ORG}', '${CONTACT_SHORT}', '${SESSION}', 'open')
      on conflict (id) do nothing;

    delete from public.messages where conversation_id in ('${CONV}', '${CONV_SHORT}');

    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values
      ${rows};

    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values
      ${rowsShort};
  `);
});


function moreRecentesBySql(n: number): string[] {
  const out = sql(`
    select string_agg(body, ',' order by sent_at asc, created_at asc, id asc) from (
      select body, sent_at, created_at, id from public.messages
      where conversation_id = '${CONV}' and organization_id = '${ORG}'
      order by sent_at desc, created_at desc, id desc
      limit ${n}
    ) t;
  `).trim();
  return out ? out.split(",") : [];
}

describe("listMessagesHandler — thread pagination", () => {
  it("[DISCRIMINATE] the first page has the MOST RECENT messages", async () => {
    const r = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT });

    expect(r.messages).toHaveLength(LIMIT);
    expect(r.has_more).toBe(true);

    const corpos = r.messages.map((m) => m.body);
    expect(corpos).toContain(body(TOTAL - 1));
    expect(corpos).not.toContain(body(0));


    expect(corpos).toEqual(moreRecentesBySql(LIMIT));
  });

  it("[DISCRIMINATE] the cursor moves to the PAST (the next page is previous in time)", async () => {
    const p1 = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT });
    expect(p1.cursor).toBeTruthy();

    const p2 = await listMessagesHandler(fakeAdminClient(), ctx, CONV, {
      limit: LIMIT,
      cursor: p1.cursor!,
    });

    expect(p2.messages.length).toBeGreaterThan(0);

    const moreOldP1 = p1.messages[0]!;
    for (const m of p2.messages) {
      expect(Date.parse(m.sent_at)).toBeLessThanOrEqual(Date.parse(moreOldP1.sent_at));
    }
    expect(p2.messages.map((m) => m.body)).toContain(body(0));


    const idsP1 = new Set(p1.messages.map((m) => m.id));
    expect(p2.messages.some((m) => idsP1.has(m.id))).toBe(false);
  });

  it("the response comes out chronologically (old → new), as the MCP consumer expects", async () => {


    const r = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT });
    const ts = r.messages.map((m) => Date.parse(m.sent_at));
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
  });

  it("paging to the end covers ALL messages, without holes and without duplicates", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const r = await listMessagesHandler(fakeAdminClient(), ctx, CONV, {
        limit: LIMIT,
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...r.messages.map((m) => m.body!));
      cursor = r.cursor;

      expect(++pages).toBeLessThanOrEqual(5);
    } while (cursor);



    expect(new Set(seen).size).toBe(TOTAL);
    expect(seen).toHaveLength(TOTAL);
    expect(new Set(seen)).toEqual(new Set(Array.from({ length: TOTAL }, (_, i) => body(i))));
  });

  it("has_more is false and the cursor is null on the last page", async () => {
    const p1 = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT });
    const last = await listMessagesHandler(fakeAdminClient(), ctx, CONV, {
      limit: LIMIT,
      cursor: p1.cursor!,
    });

    expect(last.messages).toHaveLength(TOTAL - LIMIT);
    expect(last.has_more).toBe(false);
    expect(last.cursor).toBeNull();
  });

  it("invalid cursor becomes ApiError 400 invalid_cursor (not 500, not silent page)", async () => {
    await expect(
      listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT, cursor: "%%nao-e-base64%%" }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_cursor" });


    const enganoso = Buffer.from(JSON.stringify({ foo: "bar" }), "utf8").toString("base64url");
    await expect(
      listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT, cursor: enganoso }),
    ).rejects.toBeInstanceOf(ApiError);



    const forged = Buffer.from(
      JSON.stringify({ sent_at: "2026-01-01T00:00:00Z),id.gt.0", id: "x" }),
      "utf8",
    ).toString("base64url");
    await expect(
      listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT, cursor: forged }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_cursor" });
  });

  it("filters by organization_id: the neighboring org does not read the thread", async () => {
    const r = await listMessagesHandler(
      fakeAdminClient(),
      { ...ctx, organization_id: ORGNEIGHBOR },
      CONV,
      { limit: LIMIT },
    );
    expect(r.messages).toHaveLength(0);
    expect(r.has_more).toBe(false);
  });

  it("conversation shorter than the limit returns in full, chronological and without cursor", async () => {
    const r = await listMessagesHandler(fakeAdminClient(), ctx, CONV_SHORT, { limit: LIMIT });
    expect(r.messages).toHaveLength(SHORT_TOTAL);
    expect(r.has_more).toBe(false);
    expect(r.cursor).toBeNull();


    expect(r.messages.map((m) => m.body)).toEqual(["curta-1", "curta-2", "curta-3"]);
  });
});

const CONV_BURST = "aaaabbbb-4444-4000-8000-0000000000aa";
const CONTACT_BURST = "aaaabbbb-2222-4000-8000-0000000000aa";
const BURST_SENT = "2026-11-09T17:14:30.000Z";
const BURST_ARRIVAL = (i: number) => `2026-11-09T17:14:31.${String(100 + i)}000Z`;

const burstId = (i: number) => `aaaabbbb-8888-4000-8000-${String(9 - i).padStart(12, "0")}`;

describe("listMessagesHandler — messages in the same second", () => {
  beforeAll(() => {
    const rows = [1, 2, 3]
      .map(
        (i) =>
          `('${burstId(i)}','${ORG}','${CONV_BURST}','${SESSION}','${CONTACT_BURST}','image',` +
          `'inbound','received','crm','Foto ${i}','${BURST_SENT}','${BURST_ARRIVAL(i)}')`,
      )
      .join(",\n      ");
    sql(`
      insert into public.contacts (id, organization_id, name, phone_number) values
        ('${CONTACT_BURST}', '${ORG}', 'Contato Rajada', '+5511900000333')
        on conflict (id) do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
        ('${CONV_BURST}', '${ORG}', '${CONTACT_BURST}', '${SESSION}', 'open')
        on conflict (id) do nothing;
      delete from public.messages where conversation_id = '${CONV_BURST}';
      insert into public.messages
        (id, organization_id, conversation_id, channel_session_id, contact_id, type,
         direction, status, sent_via, body, sent_at, created_at)
      values
        ${rows};
    `);
  });

  it("[DISCRIMINATE] three photos in the same second are output in the order in which they arrived", async () => {
    const r = await listMessagesHandler(fakeAdminClient(), ctx, CONV_BURST, { limit: LIMIT });
    expect(r.messages.map((m) => m.body)).toEqual(["Foto 1", "Foto 2", "Foto 3"]);
  });

  it("[DISCRIMINATES] page turning in the middle of the burst does not skip or repeat, and maintains order", async () => {
    const p1 = await listMessagesHandler(fakeAdminClient(), ctx, CONV_BURST, { limit: 2 });
    expect(p1.messages.map((m) => m.body)).toEqual(["Foto 2", "Foto 3"]);
    const p2 = await listMessagesHandler(fakeAdminClient(), ctx, CONV_BURST, {
      limit: 2,
      cursor: p1.cursor!,
    });
    expect(p2.messages.map((m) => m.body)).toEqual(["Foto 1"]);
    expect(p2.has_more).toBe(false);
  });

  it("old cursor, without created_at, keeps paging (open tab during update)", async () => {
    const p1 = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT });
    const decod = JSON.parse(Buffer.from(p1.cursor!, "base64url").toString("utf8")) as Record<string, string>;
    const old = Buffer.from(JSON.stringify({ sent_at: decod.sent_at, id: decod.id }), "utf8").toString("base64url");
    const p2 = await listMessagesHandler(fakeAdminClient(), ctx, CONV, { limit: LIMIT, cursor: old });
    expect(p2.messages).toHaveLength(TOTAL - LIMIT);
  });
});
