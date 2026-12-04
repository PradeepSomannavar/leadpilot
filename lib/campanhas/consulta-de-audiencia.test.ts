import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { FILTRO_VAZIO, type FiltroDeAudiencia } from "./audiencia";
import { buscarCandidatos } from "./consulta-de-audiencia";

const WALL_OF_GATEWAY = 8_192;
const MAX_ROWS = 1_000;
const uuid = (i: number, p = "1111") => `${String(i).padStart(8, "0")}-${p}-4111-8111-111111111111`;
const ORG = uuid(999, "9999");

interface Deal {
  id: string;
  contact_id: string;
  created_at: string;
  custom_fields: Record<string, unknown>;
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}


const ord = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function applyOrder<T extends Record<string, unknown>>(rows: T[], order: string | null): T[] {
  if (!order) return [...rows];
  const keys = order.split(",").map((part) => {
    const [col, dir] = part.split(".");
    return { col: col!, desc: dir === "desc" };
  });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const c = ord(String(a[col]), String(b[col]));
      if (c !== 0) return desc ? -c : c;
    }
    return 0;
  });
}


function termsOfOr(filter: string): string[] {
  const terms: string[] = [];
  let level = 0;
  let start = 0;
  for (let i = 0; i < filter.length; i++) {
    if (filter[i] === "(") level++;
    else if (filter[i] === ")") level--;
    else if (filter[i] === "," && level === 0) {
      terms.push(filter.slice(start, i));
      start = i + 1;
    }
  }
  terms.push(filter.slice(start));
  return terms;
}

function serves(row: Record<string, unknown>, term: string): boolean {
  if (term.startsWith("and(") && term.endsWith(")")) {
    return termsOfOr(term.slice(4, -1)).every((t) => serves(row, t));
  }
  const [col, op, ...rest] = term.split(".");
  const value = rest.join(".");
  const current = row[col!];
  if (op === "is" && value === "null") return current == null;
  if (current == null) return false;
  const c = ord(String(current), value);
  if (op === "eq") return c === 0;
  if (op === "gt") return c > 0;
  if (op === "lt") return c < 0;

  throw new Error(`dublê: operador desconhecido em or=${term}`);
}

function applyOr<T extends Record<string, unknown>>(rows: T[], ors: string[]): T[] {
  return ors.reduce((acc, orParam) => {
    const filter = orParam.startsWith("(") && orParam.endsWith(")") ? orParam.slice(1, -1) : orParam;
    const terms = termsOfOr(filter);
    return acc.filter((l) => terms.some((t) => serves(l, t)));
  }, rows);
}


function databaseFake(
  contacts: string[],
  deals: Deal[],
  created: Record<string, string> = {},
  maxRows = MAX_ROWS,
) {
  const urls: string[] = [];
  const contactsBase = contacts.map((id, i) => ({ id, created_at: created[id] ?? when(i) }));
  const sb = createClient("http://127.0.0.1:54321", "x".repeat(200), {
    global: {
      fetch: async (entry: RequestInfo | URL) => {
        const raw = String(entry);
        urls.push(raw);
        const url = new URL(raw);
        const order = url.searchParams.get("order");
        const or = url.searchParams.getAll("or");
        const limit = Math.min(Number(url.searchParams.get("limit") ?? maxRows), maxRows);
        if (url.pathname.endsWith("/contacts")) {
          const filterIds = url.searchParams.getAll("id").find((v) => v.startsWith("in."));
          const allowed = filterIds ? new Set(filterIds.slice(4, -1).split(",")) : null;
          const rows = applyOrder(
            applyOr(
              contactsBase.filter((c) => !allowed || allowed.has(c.id)),
              or,
            ),
            order,
          )
            .slice(0, limit)
            .map((c) => ({
              id: c.id,
              created_at: c.created_at,
              name: "Ana Souza",
              display_name: null,
              phone_number: "5511999990000",
              is_blocked: false,
              is_anonymized: false,
              consent: null,
            }));
          return json(rows);
        }
        const filterIn = url.searchParams.getAll("contact_id").find((v) => v.startsWith("in."));
        if (!filterIn) {
          const base = deals.map((n) => ({
            contact_id: n.contact_id,
            created_at: n.created_at,
            id: n.id,
          }));
          return json(applyOrder(applyOr(base, or), order).slice(0, limit));
        }
        const ids = new Set(filterIn.slice(4, -1).split(","));
        const base = deals
          .filter((n) => ids.has(n.contact_id))
          .map((n) => ({
            contact_id: n.contact_id,
            custom_fields: n.custom_fields,
            created_at: n.created_at,
            id: n.id,
          }));
        const rows = applyOrder(applyOr(base, or), order)
          .slice(0, limit)
          .map(({ contact_id, custom_fields, created_at, id }) => ({
            contact_id,
            custom_fields,
            created_at,
            id,
          }));
        return json(rows);
      },
    },
  });
  return {
    sb,
    urls,
    urlsDeNegocio: () => urls.filter((u) => u.includes("/crm_leads")),
    urlsDeContatos: () => urls.filter((u) => u.includes("/contacts")),
  };
}


function boundaryOfOrganization(database: ReturnType<typeof databaseFake>) {
  expect(database.urls.length).toBeGreaterThan(0);
  for (const u of database.urls) expect(u).toContain(`organization_id=eq.${ORG}`);
}

const when = (minutes: number) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000).toISOString();

async function candidates(sb: ReturnType<typeof databaseFake>["sb"]) {
  return (
    await buscarCandidatos(sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, limite: 5000 },
      agora: new Date(Date.UTC(2026, 5, 1)),
      corpo: "Oi {{nome}}, {{lead.gancho}}",
    })
  ).candidatos;
}

describe("contact deals for {{lead.x}}", () => {
  it("positive control: probe DETECTS overflow when all 500 IDs share one URL", async () => {
    const { sb, urls } = databaseFake([], []);
    const ids = Array.from({ length: 500 }, (_, i) => uuid(i));
    await sb.from("crm_leads").select("contact_id, custom_fields").in("contact_id", ids);
    expect(urls[0]!.length).toBeGreaterThan(WALL_OF_GATEWAY);
  });

  it("audience of 500: multiple bounded URLs and every contact finds its deal", async () => {
    const contacts = Array.from({ length: 500 }, (_, i) => uuid(i));
    const deals = contacts.map((c, i) => ({
      id: uuid(i, "2222"),
      contact_id: c,
      created_at: when(i),
      custom_fields: { gancho: `gancho ${i}` },
    }));
    const database = databaseFake(contacts, deals);

    const list = await candidates(database.sb);

    const urls = database.urlsDeNegocio();
    expect(urls.length, "os ids foram numa consulta só").toBeGreaterThan(1);
    for (const u of urls) expect(u.length).toBeLessThan(WALL_OF_GATEWAY);
    expect(list).toHaveLength(500);
    expect(list.filter((c) => c.lead?.gancho === undefined)).toEqual([]);
    expect(list[499]!.lead?.gancho).toBe("gancho 499");
  });

  it("many deals for one contact in a batch do not hide the neighbor's newest deal", async () => {


    const [a, b] = [uuid(1), uuid(2)];
    const deals: Deal[] = Array.from({ length: 1500 }, (_, i) => ({
      id: uuid(i, "3333"),
      contact_id: a,
      created_at: when(10_000 + i),
      custom_fields: { gancho: `a ${i}` },
    }));
    deals.push(
      { id: uuid(1, "4444"), contact_id: b, created_at: when(5), custom_fields: { gancho: "b velho" } },
      { id: uuid(2, "4444"), contact_id: b, created_at: when(6), custom_fields: { gancho: "b novo" } },
    );
    const database = databaseFake([a, b], deals);

    const list = await candidates(database.sb);

    expect(list.find((c) => c.contactId === a)?.lead?.gancho).toBe("a 1499");
    expect(list.find((c) => c.contactId === b)?.lead?.gancho).toBe("b novo");
  });
});

describe("large pipeline filters do not overflow URLs (#2358)", () => {
  const withPipeline = (extra: Partial<FiltroDeAudiencia>) => ({
    ...FILTRO_VAZIO,
    funis: [uuid(900, "8888")],
    ...extra,
  });

  it("positive control: probe DETECTS overflow in the contact query", async () => {
    const { sb, urls } = databaseFake([], []);
    const ids = Array.from({ length: 500 }, (_, i) => uuid(i));
    await sb.from("contacts").select("id").in("id", ids);
    expect(urls[0]!.length).toBeGreaterThan(WALL_OF_GATEWAY);
  });

  it("pipeline with 500 contacts: batched queries, bounded URLs and preserved global order", async () => {
    const contacts = Array.from({ length: 500 }, (_, i) => uuid(i));


    const deals = [...contacts]
      .reverse()
      .map((c, i) => ({ id: uuid(i, "2222"), contact_id: c, created_at: when(i), custom_fields: {} }));
    const database = databaseFake(contacts, deals);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 500 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    const urls = database.urlsDeContatos();
    expect(urls.length, "os ids foram numa consulta só").toBeGreaterThan(1);
    for (const u of urls) expect(u.length).toBeLessThan(WALL_OF_GATEWAY);
    expect(list.map((c) => c.contactId)).toEqual(contacts);
    boundaryOfOrganization(database);
  });

  it("global cutoff spans batches: `limite` slices the sorted union, not each batch", async () => {
    const n = 250;
    const contacts = Array.from({ length: n }, (_, i) => uuid(i));


    const created: Record<string, string> = {};
    contacts.forEach((c, i) => {
      created[c] = when((i * 97) % n);
    });
    const deals = [...contacts]
      .reverse()
      .map((c, i) => ({ id: uuid(i, "2222"), contact_id: c, created_at: when(i), custom_fields: {} }));
    const database = databaseFake(contacts, deals, created);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 50 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    const expected = [...contacts]
      .sort((a, b) => ord(created[a]!, created[b]!) || ord(a, b))
      .slice(0, 50);
    expect(list).toHaveLength(50);
    expect(list.map((c) => c.contactId)).toEqual(expected);
    for (const u of database.urlsDeContatos()) expect(u.length).toBeLessThan(WALL_OF_GATEWAY);
    boundaryOfOrganization(database);
  });

  it("exclusions leave the URL and apply BEFORE the limit on the pipeline path", async () => {
    const contacts = Array.from({ length: 200 }, (_, i) => uuid(i));
    const deals = contacts.map((c, i) => ({
      id: uuid(i, "2222"),
      contact_id: c,
      created_at: when(i),
      custom_fields: {},
    }));
    const database = databaseFake(contacts, deals);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 50, excluir_contatos: contacts.slice(0, 40) }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });


    expect(list.map((c) => c.contactId)).toEqual(contacts.slice(40, 90));
    for (const u of database.urlsDeContatos()) expect(u).not.toContain("not.in");
    boundaryOfOrganization(database);
  });

  it("the same exclusion-before-limit rule applies to keyset queries without deal filters", async () => {
    const contacts = Array.from({ length: 200 }, (_, i) => uuid(i));
    const database = databaseFake(contacts, []);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 50, excluir_contatos: contacts.slice(0, 40) },
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(list.map((c) => c.contactId)).toEqual(contacts.slice(40, 90));
    for (const u of database.urlsDeContatos()) expect(u).not.toContain("not.in");
    boundaryOfOrganization(database);
  });

  it("manually included contacts also batch up to 5,000 IDs with bounded URLs", async () => {
    const contacts = Array.from({ length: 500 }, (_, i) => uuid(i));
    const database = databaseFake(contacts, []);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 50, incluir_contatos: contacts },
      agora: new Date(Date.UTC(2026, 5, 1)),
    });


    expect(list).toHaveLength(500);
    const urls = database.urlsDeContatos();
    expect(urls.length).toBeGreaterThanOrEqual(6);
    for (const u of urls) expect(u.length).toBeLessThan(WALL_OF_GATEWAY);
    boundaryOfOrganization(database);
  });

  it("duplicate inclusions across batches enter only ONCE", async () => {
    const contacts = Array.from({ length: 300 }, (_, i) => uuid(i));
    const database = databaseFake(contacts, []);


    const include = contacts.slice(100, 250);
    include[120] = include[10]!;

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 1, incluir_contatos: include },
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    const ids = list.map((c) => c.contactId);
    expect(ids.filter((id) => id === include[10])).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(1 + 149);
    boundaryOfOrganization(database);
  });

  it("global order matches Postgres: exact second precedes its fractional second", async () => {


    const contacts = Array.from({ length: 150 }, (_, i) => uuid(i));
    const created: Record<string, string> = {};
    contacts.forEach((c, i) => {
      created[c] = when(100_000 + i);
    });
    created[contacts[5]!] = "2026-01-01T12:34:56.5+00:00";
    created[contacts[120]!] = "2026-01-01T12:34:56+00:00";
    const deals = contacts.map((c, i) => ({
      id: uuid(i, "2222"),
      contact_id: c,
      created_at: when(i),
      custom_fields: {},
    }));
    const database = databaseFake(contacts, deals, created);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 1 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(list.map((c) => c.contactId)).toEqual([contacts[120]]);
    boundaryOfOrganization(database);
  });
});

describe("keyset: short pages do not end reads (#2404)", () => {
  const withPipeline = (extra: Partial<FiltroDeAudiencia>) => ({
    ...FILTRO_VAZIO,
    funis: [uuid(900, "8888")],
    ...extra,
  });

  it("max_rows=500: deal-ID queries continue to the EMPTY page for 1,200 deals", async () => {
    const contacts = Array.from({ length: 1200 }, (_, i) => uuid(i));
    const deals = [...contacts].reverse().map((c, k) => ({
      id: uuid(1199 - k, "2222"),
      contact_id: c,
      created_at: when(1199 - k),
      custom_fields: {},
    }));
    const database = databaseFake(contacts, deals, {}, 500);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 1200 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });


    expect(database.urlsDeNegocio()).toHaveLength(4);
    expect(list.map((c) => c.contactId)).toEqual(contacts);
    boundaryOfOrganization(database);
  });

  it("max_rows=500: contact reads without deal filters continue to the EMPTY page", async () => {
    const contacts = Array.from({ length: 1200 }, (_, i) => uuid(i));

    const contactsRev = [...contacts].reverse();
    const database = databaseFake(contactsRev, [], {}, 500);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,


      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 5000 },
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(database.urlsDeContatos()).toHaveLength(4);
    expect(list.map((c) => c.contactId)).toEqual(contactsRev);
    boundaryOfOrganization(database);
  });

  it("max_rows=500: reads each of 1,200 contacts sharing created_at once", async () => {
    const contacts = Array.from({ length: 1200 }, (_, i) => uuid(i));
    const created = Object.fromEntries(contacts.map((c) => [c, when(0)]));
    const database = databaseFake([...contacts].reverse(), [], created, 500);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 5000 },
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    const ids = list.map((c) => c.contactId);
    expect(new Set(ids).size, "algum contato foi lido duas vezes").toBe(ids.length);
    expect(ids, "algum contato ficou de fora").toEqual(contacts);
    expect(database.urlsDeContatos()).toHaveLength(4);
    boundaryOfOrganization(database);
  });

  it("max_rows=500: contact B's older deal remains in the {{lead.x}} read", async () => {
    const [a, b] = [uuid(1), uuid(2)];
    const deals: Deal[] = Array.from({ length: 600 }, (_, i) => ({
      id: uuid(i, "3333"),
      contact_id: a,
      created_at: when(10_000 + i),
      custom_fields: { gancho: `a ${i}` },
    }));
    deals.push({
      id: uuid(1, "4444"),
      contact_id: b,
      created_at: when(5),
      custom_fields: { gancho: "b antigo" },
    });
    const database = databaseFake([a, b], deals, {}, 500);

    const { candidatos: list } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: { ...FILTRO_VAZIO, com_alguma_tag: ["vip"], limite: 2 },
      agora: new Date(Date.UTC(2026, 5, 1)),
      corpo: "Oi {{nome}}, {{lead.gancho}}",
    });

    expect(list.find((c) => c.contactId === a)?.lead?.gancho).toBe("a 599");
    expect(list.find((c) => c.contactId === b)?.lead?.gancho).toBe("b antigo");
    boundaryOfOrganization(database);
  });
});

describe("20,000-row limit and truncation warning (#2404)", () => {
  const withPipeline = (extra: Partial<FiltroDeAudiencia>) => ({
    ...FILTRO_VAZIO,
    funis: [uuid(900, "8888")],
    ...extra,
  });
  const hundredContacts = () => Array.from({ length: 100 }, (_, i) => uuid(i));
  const dealsAtRow = (howMany: number, contacts: string[]): Deal[] =>
    Array.from({ length: howMany }, (_, i) => ({
      id: uuid(i, "2020"),
      contact_id: contacts[i % contacts.length]!,
      created_at: when(i),
      custom_fields: {},
    }));

  it("1,200 rows below the limit: NOT marked truncated", async () => {
    const contacts = hundredContacts();
    const database = databaseFake(contacts, dealsAtRow(1200, contacts));

    const { candidatos: list, truncado: truncated } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 5000 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });


    expect(database.urlsDeNegocio()).toHaveLength(3);
    expect(truncated).toBe(false);
    expect(list).toHaveLength(100);
    boundaryOfOrganization(database);
  });

  it("20,001 rows: cuts at the limit, probes ONE extra and marks truncated", async () => {
    const contacts = hundredContacts();
    const database = databaseFake(contacts, dealsAtRow(20_001, contacts));

    const { candidatos: list, truncado: truncated } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 5000 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });


    expect(database.urlsDeNegocio(), "não parou no teto ou não sondou").toHaveLength(21);
    expect(truncated).toBe(true);
    expect(list).toHaveLength(100);
    boundaryOfOrganization(database);
  });

  it("exactly 20,000 rows: limit reached but empty probe means NOT truncated", async () => {
    const contacts = hundredContacts();
    const database = databaseFake(contacts, dealsAtRow(20_000, contacts));

    const { truncado: truncated } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 5000 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(database.urlsDeNegocio()).toHaveLength(21);
    expect(truncated).toBe(false);
    boundaryOfOrganization(database);
  });
});

describe("#2402: pipeline with 2,500 deals and max_rows=1,000", () => {
  const withPipeline = (extra: Partial<FiltroDeAudiencia>) => ({
    ...FILTRO_VAZIO,
    funis: [uuid(900, "8888")],
    ...extra,
  });

  const dealsOf = (contacts: string[]): Deal[] =>
    contacts.map((c, i) => ({
      id: uuid(i, "2222"),
      contact_id: c,
      created_at: when(i),
      custom_fields: {},
    }));

  it("2,500 distinct contacts: returns the ENTIRE audience, not 1,000", async () => {


    const contacts = Array.from({ length: 2500 }, (_, i) => uuid(i));
    const database = databaseFake(contacts, dealsOf(contacts));

    const { candidatos: list, truncado: truncated } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 5000 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(list.map((c) => c.contactId)).toEqual(contacts);
    expect(truncated).toBe(false);

    expect(database.urlsDeNegocio()).toHaveLength(4);
    boundaryOfOrganization(database);
  });

  it("900 deals below max_rows: one page, unchanged behavior", async () => {
    const contacts = Array.from({ length: 900 }, (_, i) => uuid(i));
    const database = databaseFake(contacts, dealsOf(contacts));

    const { candidatos: list, truncado: truncated } = await buscarCandidatos(database.sb, {
      organizationId: ORG,
      filtro: withPipeline({ limite: 5000 }),
      agora: new Date(Date.UTC(2026, 5, 1)),
    });

    expect(list.map((c) => c.contactId)).toEqual(contacts);
    expect(truncated).toBe(false);
    expect(database.urlsDeNegocio()).toHaveLength(2);
  });
});
