// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  arquivosForaDaOrganizacao,
  cadeiasDeEscrita,
  cadeiasForaDaOrganizacao,
  criarClienteAdminFalso,
  rpcsForaDaOrganizacao,
  type ArquivoRegistrado,
  type OpcoesDoFalso,
} from "@/tests/unit/helpers/cliente-admin-falso";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown; count: number | null; status: number };


interface Query extends PromiseLike<Result> {
  select(columns?: string, options?: { count?: string; head?: boolean }): Query;
  insert(payload: unknown): Query;
  upsert(payload: unknown): Query;
  update(payload: unknown): Query;
  delete(): Query;
  eq(column: string, value: unknown): Query;
  neq(column: string, value: unknown): Query;
  in(column: string, values: readonly unknown[]): Query;
  is(column: string, value: unknown): Query;
  match(values: Record<string, unknown>): Query;
  gt(column: string, value: unknown): Query;
  gte(column: string, value: unknown): Query;
  lt(column: string, value: unknown): Query;
  lte(column: string, value: unknown): Query;
  like(column: string, value: unknown): Query;
  ilike(column: string, value: unknown): Query;
  contains(column: string, value: unknown): Query;
  or(expression: string): Query;
  not(column: string, operador: string, value: unknown): Query;
  filter(column: string, operador: string, value: unknown): Query;
  limit(n: number): Query;
  range(ofValue: number, until: number): Query;
  single(): Query;
  maybeSingle(): Query;
}

interface CallRpc extends PromiseLike<Result> {
  single(): CallRpc;
  maybeSingle(): CallRpc;
}

interface Bucket {
  upload(path: string, body?: unknown, options?: unknown): Promise<{ data: unknown; error: unknown }>;
  download(path: string): Promise<{ data: unknown; error: unknown }>;
  remove(paths: string[]): Promise<{ data: unknown; error: unknown }>;
  createSignedUrl(path: string, seconds?: number): Promise<{ data: unknown; error: unknown }>;
  list(prefix?: string): Promise<{ data: unknown; error: unknown }>;
}

interface Db {
  from(table: string): Query;
  rpc(name: string, args?: Record<string, unknown>): CallRpc;
  storage: { from(bucket: string): Bucket };
}


type Open = Record<string, () => unknown>;


function contacts(): Row[] {
  return [
    { id: "c1", organization_id: ORG, nome: "Ana", status: "novo", n: 1, nota: null },
    { id: "c2", organization_id: ORG, nome: "Bia", status: "aberto", n: 2, nota: "x" },
    { id: "c3", organization_id: ORG, nome: "Caio", status: "aberto", n: 3, nota: "y" },
    { id: "c4", organization_id: ORG_B, nome: "Dora", status: "novo", n: 1, nota: null },
  ];
}

function newValue(options: Partial<OpcoesDoFalso> = {}) {
  const falseValue = criarClienteAdminFalso({ orgDona: ORG, ...options });
  return { ...falseValue, db: falseValue.cliente as Db };
}

function idsOf(result: Result): string[] {
  return (result.data as Row[]).map((row) => String(row.id));
}

const SHAPE_OF_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("fake admin client — chain record", () => {
  it("register the chain (table, operation and filters) before await", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    const query = db.from("contacts").select("*").eq("organization_id", ORG);

    expect(cadeias).toEqual([
      { tabela: "contacts", operacao: "select", filtros: [["organization_id", ORG]] },
    ]);

    const result = await query;
    expect(result.error).toBeNull();
    expect(cadeias).toHaveLength(1);
  });

  it("only executes the chain when it is awaited: insert does not write before await", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const insertion = db.from("contacts").insert({ organization_id: ORG, nome: "Eva" });

    expect(rows.contacts).toHaveLength(4);
    await insertion;
    expect(rows.contacts).toHaveLength(5);
  });

  it("waiting for the same string twice executes it once", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const insertion = db.from("contacts").insert({ organization_id: ORG, nome: "Unico" });

    await insertion;
    await insertion;

    expect(rows.contacts?.filter((row) => row.nome === "Unico")).toHaveLength(1);
  });
});

describe("fake admin client — what the chain achieves", () => {
  it("select with organization_id eq returns only the organization's rows, never B's", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG);

    expect(idsOf(result)).toEqual(["c1", "c2", "c3"]);
    expect(result.data).not.toContainEqual(expect.objectContaining({ organization_id: ORG_B }));
  });

  it("the same select filtered by B returns only the line of B (the line of B exists in the double)", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG_B);

    expect(idsOf(result)).toEqual(["c4"]);
  });

  it("select without organization filter does not reach any line and the chain is accused", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("id", "c4");

    expect(result.data).toEqual([]);
    expect(cadeias).toHaveLength(1);
    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("table in mesasSemOrganizacao reaches the row without the filter and is not accused", async () => {
    const tablesWithoutOrganization = ["calendar_service_schedule"];
    const { db, cadeias } = newValue({
      linhas: { calendar_service_schedule: [{ id: "h1", event_type_id: "t1" }] },
      tabelasSemOrganizacao: tablesWithoutOrganization,
    });
    const result = await db.from("calendar_service_schedule").select("*").eq("event_type_id", "t1");

    expect(idsOf(result)).toEqual(["h1"]);
    expect(cadeiasForaDaOrganizacao(cadeias, ORG, { tabelasSemOrganizacao: tablesWithoutOrganization })).toEqual([]);

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("organizations with id eq reaches the organization line and is not accused", async () => {
    const { db, cadeias } = newValue({
      linhas: { organizations: [{ id: ORG, nome: "Org A" }, { id: ORG_B, nome: "Org B" }] },
    });
    const result = await db.from("organizations").select("*").eq("id", ORG);

    expect(idsOf(result)).toEqual([ORG]);
    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual([]);
  });

  it("organizations filtered by the id of another organization is accused", async () => {
    const { db, cadeias } = newValue({
      linhas: { organizations: [{ id: ORG, nome: "Org A" }, { id: ORG_B, nome: "Org B" }] },
    });
    await db.from("organizations").select("*").eq("id", ORG_B);

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });
});

describe("fake admin client — filters", () => {
  const APPLIED: Array<[nome: string, aplicar: (q: Query) => Query, esperados: string[]]> = [
    ["eq", (q) => q.eq("status", "novo"), ["c1"]],
    ["neq", (q) => q.neq("status", "novo"), ["c2", "c3"]],
    ["in", (q) => q.in("id", ["c1", "c3"]), ["c1", "c3"]],
    ["is com nulo", (q) => q.is("nota", null), ["c1"]],
    ["match", (q) => q.match({ status: "aberto", n: 3 }), ["c3"]],
    ["gt", (q) => q.gt("n", 1), ["c2", "c3"]],
    ["gte", (q) => q.gte("n", 2), ["c2", "c3"]],
    ["lt", (q) => q.lt("n", 3), ["c1", "c2"]],
    ["lte", (q) => q.lte("n", 2), ["c1", "c2"]],
  ];

  it.each(APPLIED)("%s applies the filter to the organization lines", async (nameLocal, apply, expected) => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await apply(db.from("contacts").select("*").eq("organization_id", ORG));

    expect(idsOf(result)).toEqual(expected);
  });

  const ONLY_REGISTERED: Array<[nome: string, aplicar: (q: Query) => Query, filtro: [string, unknown]]> = [
    ["like", (q) => q.like("nome", "A%"), ["nome", "A%"]],
    ["ilike", (q) => q.ilike("nome", "a%"), ["nome", "a%"]],
    ["or", (q) => q.or("status.eq.novo,status.eq.aberto"), ["or", "status.eq.novo,status.eq.aberto"]],
    ["not", (q) => q.not("status", "eq", "novo"), ["status", { not: ["eq", "novo"] }]],
    ["filter", (q) => q.filter("n", "gt", 1), ["n", "gt.1"]],
    ["contains", (q) => q.contains("tags", ["vip"]), ["tags", ["vip"]]],
  ];

  it.each(ONLY_REGISTERED)("%s only registers the filter and does not restrict the lines", async (nameLocal, apply, filterLocal) => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    const result = await apply(db.from("contacts").select("*").eq("organization_id", ORG));

    expect(idsOf(result)).toEqual(["c1", "c2", "c3"]);
    expect(cadeias[0]?.filtros).toContainEqual(filterLocal);
  });

  it("limit and range cut the result after filters", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const limited = await db.from("contacts").select("*").eq("organization_id", ORG).limit(2);
    const paginado = await db.from("contacts").select("*").eq("organization_id", ORG).range(1, 2);

    expect(idsOf(limited)).toEqual(["c1", "c2"]);
    expect(idsOf(paginado)).toEqual(["c2", "c3"]);
  });
});

describe("Fake admin client — single, maybeSingle and count", () => {
  it("single with one line returns the line in data, without error", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG).eq("id", "c1").single();

    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ id: "c1", nome: "Ana", organization_id: ORG });
  });

  it("single without any lines returns the PGRST116 error and null data", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG).eq("id", "zzz").single();

    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: "PGRST116" });
  });

  it("single with more than one line also returns PGRST116", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG).single();

    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: "PGRST116" });
  });

  it("maybeSingle without any lines returns null date and NO error", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .select("*")
      .eq("organization_id", ORG)
      .eq("id", "zzz")
      .maybeSingle();

    expect(result.data).toBeNull();
    expect(result.error).toBeNull();
  });

  it("maybeSingle with a line returns the line", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .select("*")
      .eq("organization_id", ORG)
      .eq("id", "c2")
      .maybeSingle();

    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ id: "c2", nome: "Bia" });
  });

  it("select with count exact and head returns null data and the count of the organization's rows", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", ORG);

    expect(result.data).toBeNull();
    expect(result.error).toBeNull();
    expect(result.count).toBe(3);
  });

  it("select with count exact without head returns the lines and the count", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .select("*", { count: "exact" })
      .eq("organization_id", ORG);

    expect(idsOf(result)).toEqual(["c1", "c2", "c3"]);
    expect(result.count).toBe(3);
  });

  it("select without count returns null count", async () => {
    const { db } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").select("*").eq("organization_id", ORG);

    expect(result.count).toBeNull();
  });
});

describe("fake admin client — insert and upsert", () => {
  it("insert without organization_id in the payload is accused", async () => {
    const { db, cadeias } = newValue();
    await db.from("contacts").insert({ nome: "Sem org" });

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("insert with the organization_id of B is accused when the organization is A", async () => {
    const { db, cadeias } = newValue();
    await db.from("contacts").insert({ organization_id: ORG_B, nome: "De B" });

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("insert with the organization_id of the organization is not accused", async () => {
    const { db, cadeias } = newValue();
    await db.from("contacts").insert({ organization_id: ORG, nome: "De A" });

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual([]);
  });

  it("insertion of multiple lines is accused if ONE of them is from another organization", async () => {
    const { db, cadeias } = newValue();
    await db.from("contacts").insert([
      { organization_id: ORG, nome: "De A" },
      { organization_id: ORG_B, nome: "De B" },
    ]);

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("insert without select does not return rows in data", async () => {
    const { db } = newValue();
    const result = await db.from("contacts").insert({ organization_id: ORG, nome: "Eva" });

    expect(result.error).toBeNull();
    expect(result.data).toBeNull();
  });

  it("insert followed by select and single returns the row with id, and it appears in rows[table]", async () => {
    const { db, cadeias, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .insert({ organization_id: ORG, nome: "Eva" })
      .select()
      .single();
    const recorded = result.data as Row;

    expect(result.error).toBeNull();
    expect(recorded).toMatchObject({ organization_id: ORG, nome: "Eva" });
    expect(recorded.id).toEqual(expect.stringMatching(SHAPE_OF_UUID));
    expect(rows.contacts).toContainEqual(recorded);
    expect(cadeias[0]).toMatchObject({
      operacao: "insert",
      payload: { organization_id: ORG, nome: "Eva" },
    });
  });

  it("upsert with existing id updates the row instead of duplicating", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").upsert({ id: "c1", organization_id: ORG, nome: "Ana Maria" });

    expect(rows.contacts).toHaveLength(4);
    expect(rows.contacts?.find((row) => row.id === "c1")).toMatchObject({
      nome: "Ana Maria",
      status: "novo",
    });
  });

  it("upsert with new id inserts the line", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").upsert({ id: "c9", organization_id: ORG, nome: "New" });

    expect(rows.contacts).toHaveLength(5);
    expect(rows.contacts?.find((row) => row.id === "c9")).toMatchObject({ nome: "New" });
  });

  it("upsert from another organization is accused", async () => {
    const { db, cadeias } = newValue();
    await db.from("contacts").upsert({ id: "c9", organization_id: ORG_B, nome: "De B" });

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });
});

describe("fake admin client — update and delete", () => {
  it("update with organization filter merges the payload in the row and preserves the other columns", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .update({ status: "fechado" })
      .eq("organization_id", ORG)
      .eq("id", "c1")
      .select();

    expect(idsOf(result)).toEqual(["c1"]);
    expect(rows.contacts?.find((row) => row.id === "c1")).toMatchObject({
      status: "fechado",
      nome: "Ana",
    });
  });

  it("update that targets B's line with A's filter doesn't change anything", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const result = await db
      .from("contacts")
      .update({ status: "fechado" })
      .eq("organization_id", ORG)
      .eq("id", "c4")
      .select();

    expect(result.data).toEqual([]);
    expect(rows.contacts?.find((row) => row.id === "c4")).toMatchObject({ status: "novo" });
  });

  it("update without the organization filter does not reach the line and is accused", async () => {
    const { db, cadeias, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").update({ status: "fechado" }).eq("id", "c1");

    expect(rows.contacts?.find((row) => row.id === "c1")).toMatchObject({ status: "novo" });
    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("update that changes organization_id to another organization is accused even with the filter", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    await db
      .from("contacts")
      .update({ organization_id: ORG_B })
      .eq("organization_id", ORG)
      .eq("id", "c1");

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });

  it("update that reaffirms the organization itself, with the filter, is not accused", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    await db
      .from("contacts")
      .update({ organization_id: ORG, status: "fechado" })
      .eq("organization_id", ORG)
      .eq("id", "c1");

    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual([]);
  });

  it("delete with the organization filter removes the line and only it", async () => {
    const { db, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    const result = await db.from("contacts").delete().eq("organization_id", ORG).eq("id", "c1");

    expect(result.error).toBeNull();
    expect(rows.contacts?.map((row) => row.id)).toEqual(["c2", "c3", "c4"]);
  });

  it("delete without the organization filter does not remove anything and is accused", async () => {
    const { db, cadeias, linhas: rows } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").delete().eq("id", "c1");

    expect(rows.contacts).toHaveLength(4);
    expect(cadeiasForaDaOrganizacao(cadeias, ORG)).toEqual(cadeias);
  });
});

describe("fake admin client — writingstrings", () => {
  it("returns only non-select strings, in the order they were created", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").select("*").eq("organization_id", ORG);
    await db.from("contacts").insert({ organization_id: ORG, nome: "Eva" });
    await db.from("contacts").update({ nome: "Ana 2" }).eq("organization_id", ORG).eq("id", "c1");
    await db.from("contacts").upsert({ organization_id: ORG, nome: "Fabio" });
    await db.from("contacts").delete().eq("organization_id", ORG).eq("id", "c2");

    expect(cadeias).toHaveLength(5);
    expect(cadeiasDeEscrita(cadeias).map((chain) => chain.operacao)).toEqual([
      "insert",
      "update",
      "upsert",
      "delete",
    ]);
  });

  it("returns empty list when read only", async () => {
    const { db, cadeias } = newValue({ linhas: { contacts: contacts() } });
    await db.from("contacts").select("*").eq("organization_id", ORG);

    expect(cadeiasDeEscrita(cadeias)).toEqual([]);
  });
});

describe("fake admin client — rpc", () => {
  it("records the name and arguments of the call", async () => {
    const { db, rpcs } = newValue();
    await db.rpc("fn_qualquer", { p_org: ORG, p_valor: 1 });

    expect(rpcs).toEqual([{ nome: "fn_qualquer", args: { p_org: ORG, p_valor: 1 } }]);
  });

  it("without configured value resolves null date and without error", async () => {
    const { db } = newValue();
    const result = await db.rpc("fn_nao_configurada", { p_org: ORG });

    expect(result.data).toBeNull();
    expect(result.error).toBeNull();
  });

  it("resolves the configured value for the function name", async () => {
    const { db } = newValue({ rpc: { fn_lista: [{ id: 1 }, { id: 2 }] } });
    const result = await db.rpc("fn_lista", { p_org: ORG });

    expect(result.data).toEqual([{ id: 1 }, { id: 2 }]);
    expect(result.error).toBeNull();
  });

  it("resolves the return of the configured function, which receives the arguments", async () => {
    const { db } = newValue({
      rpc: { fn_eco: (args: Record<string, unknown>) => ({ data: { recebido: args.p_org } }) },
    });
    const result = await db.rpc("fn_eco", { p_org: ORG });

    expect(result.data).toEqual({ recebido: ORG });
    expect(result.error).toBeNull();
  });

  it("returns the error of the function configured with null date", async () => {
    const { db } = newValue({
      rpc: { fn_nega: () => ({ error: { code: "42501", message: "service_actor_forbidden" } }) },
    });
    const result = await db.rpc("fn_nega", { p_org: ORG });

    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: "42501" });
  });

  it("accepts chaining single and maybeSingle without releasing", async () => {
    const { db } = newValue({ rpc: { fn_um: { id: 7 } } });
    const unique = await db.rpc("fn_um", { p_org: ORG }).single();
    const maybe = await db.rpc("fn_um", { p_org: ORG }).maybeSingle();

    expect(unique.data).toEqual({ id: 7 });
    expect(maybe.data).toEqual({ id: 7 });
  });

  it.each(["p_org", "p_org_id", "p_organization_id", "organization_id"])(
    "rpcsForaDaOrganizacao accuses the call whose %s is from another organization",
    async (key) => {
      const { db, rpcs } = newValue();
      await db.rpc("fn_de_b", { [key]: ORG_B });

      expect(rpcsForaDaOrganizacao(rpcs, ORG)).toEqual(["fn_de_b"]);
    },
  );

  it("rpcsForaDaOrganizacao does not indicate the call with the right organization", async () => {
    const { db, rpcs } = newValue();
    await db.rpc("fn_de_a", { p_org: ORG });

    expect(rpcsForaDaOrganizacao(rpcs, ORG)).toEqual([]);
  });

  it("rpcsForaDaOrganizacao ignores null or missing organization argument", async () => {
    const { db, rpcs } = newValue();
    await db.rpc("fn_nula", { p_org: null });
    await db.rpc("fn_sem_org", { p_valor: 1 });

    expect(rpcsForaDaOrganizacao(rpcs, ORG)).toEqual([]);
  });

  it("rpcsForaDaOrganizacao lists the name of each call from another organization, in order", async () => {
    const { db, rpcs } = newValue();
    await db.rpc("fn_ok", { p_org: ORG });
    await db.rpc("fn_ruim_1", { p_org: ORG_B });
    await db.rpc("fn_ruim_2", { p_organization_id: ORG_B });

    expect(rpcsForaDaOrganizacao(rpcs, ORG)).toEqual(["fn_ruim_1", "fn_ruim_2"]);
  });
});

describe("fake admin client — storage", () => {
  it("upload records the bucket, path and operation", async () => {
    const { db, uploads } = newValue();
    const path = `${ORG}/conversa/anexo.png`;
    const result = await db.storage
      .from("internal-media")
      .upload(path, new Uint8Array([1, 2]), { contentType: "image/png" });

    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ path: path });
    expect(uploads).toEqual([{ bucket: "internal-media", caminho: path, operacao: "upload" }]);
  });

  it("download, remove, createSignedUrl and list are registered with the name of the operation", async () => {
    const { db, uploads } = newValue();
    const bucketLocal = db.storage.from("whatsapp-media");
    await bucketLocal.download("p/1");
    await bucketLocal.remove(["p/2", "p/3"]);
    await bucketLocal.createSignedUrl("p/4", 60);
    await bucketLocal.list("p");

    expect(uploads).toEqual([
      { bucket: "whatsapp-media", caminho: "p/1", operacao: "download" },
      { bucket: "whatsapp-media", caminho: "p/2", operacao: "remove" },
      { bucket: "whatsapp-media", caminho: "p/3", operacao: "remove" },
      { bucket: "whatsapp-media", caminho: "p/4", operacao: "createSignedUrl" },
      { bucket: "whatsapp-media", caminho: "p", operacao: "list" },
    ]);
  });

  const file = (path: string): ArquivoRegistrado => ({ bucket: "internal-media", caminho: path, operacao: "upload" });

  it("ArquivosForaDaOrganizacao does not show the path that has the organization as a segment", () => {
    const uploads = [file(`${ORG}/c/a.png`), file(`internal/${ORG}/c/b.png`)];

    expect(arquivosForaDaOrganizacao(uploads, ORG)).toEqual([]);
  });

  it("ArquivosForaDaOrganizacao shows the path of another organization", () => {
    const ofB = file(`${ORG_B}/c/a.png`);

    expect(arquivosForaDaOrganizacao([ofB], ORG)).toEqual([ofB]);
  });

  it("ArquivosForaDaOrganizacao shows path without any organization segment", () => {
    const loose = file("c/a.png");

    expect(arquivosForaDaOrganizacao([loose], ORG)).toEqual([loose]);
  });

  it("ArquivosForaDaOrganizacao indicates a path in which the organization is just the prefix of a segment", () => {
    const similar = file(`${ORG}-copia/c/a.png`);

    expect(arquivosForaDaOrganizacao([similar], ORG)).toEqual([similar]);
  });
});

describe("Fake admin client — method the stuntman doesn't know", () => {
  const call = (target: unknown, name: string): unknown => (target as Open)[name]!();

  const DESCONHECIDOS: Array<[onde: string, executar: (db: Db) => unknown, mensagem: string]> = [
    ["no cliente", (db) => call(db, "naoExiste"), "método naoExiste não suportado pelo cliente falso (cliente)"],
    [
      "na cadeia",
      (db) => call(db.from("contacts"), "naoExiste"),
      'método naoExiste não suportado pelo cliente falso (from("contacts"))',
    ],
    [
      "na cadeia depois de um filtro",
      (db) => call(db.from("contacts").eq("organization_id", ORG), "naoExiste"),
      'método naoExiste não suportado pelo cliente falso (from("contacts"))',
    ],
    [
      "na chamada de rpc",
      (db) => call(db.rpc("fn_x"), "naoExiste"),
      'método naoExiste não suportado pelo cliente falso (rpc("fn_x"))',
    ],
    [
      "no storage",
      (db) => call(db.storage, "naoExiste"),
      "método naoExiste não suportado pelo cliente falso (storage)",
    ],
    [
      "no balde do storage",
      (db) => call(db.storage.from("internal-media"), "naoExiste"),
      'método naoExiste não suportado pelo cliente falso (storage.from("internal-media"))',
    ],
    [
      "em auth.admin",
      (db) => call((db as unknown as { auth: { admin: unknown } }).auth.admin, "listUsers"),
      "método listUsers não suportado pelo cliente falso (auth.admin)",
    ],
  ];

  it.each(DESCONHECIDOS)("unknown method %s throws with its name", (where, run, message) => {
    const { db } = newValue();

    expect(() => run(db)).toThrow(message);
  });
});

describe("fake admin client — the client itself is not thenable", () => {
  it("await the client itself (Promise.resolve) does not throw and return the same client", async () => {
    const { cliente: customer } = newValue();
    const resolvido = await Promise.resolve(customer);

    expect(Object.is(resolvido, customer)).toBe(true);
  });
});
