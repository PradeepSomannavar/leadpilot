import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminOnConnection, newCadenceConnection } from "../support/cadencias-pg";
const pg = newCadenceConnection();
const admin = adminOnConnection(pg);
const now = "2026-10-26T12:00:00Z";
beforeAll(async () => { await pg.connect(); await pg.query("create table public.sonda_cadencias_pg(id integer primary key,vence timestamptz,claim timestamptz,grupo text); create table public.sonda_cadencias_arrays(id integer primary key,documento jsonb check(jsonb_typeof(documento)='array'), legado json check(json_typeof(legado)='array'), etiquetas text[])"); });
afterAll(async () => { await pg.end(); });
beforeEach(async () => { await pg.query(`truncate public.sonda_cadencias_pg; insert into public.sonda_cadencias_pg values
  (1,'2026-10-25',null,'a'),(2,'2026-10-27','2026-10-25','b'),(3,'2026-10-25','2026-10-27','a'),(4,'2026-10-25','2026-10-25','a')`); });
describe("the competition instrument does not ignore filters or counting", () => {
  it("UPDATE respects lte E (missing OR expired lock)", async () => {
    const { data: date, error } = await admin.from("sonda_cadencias_pg").update({ grupo: "feito" }).lte("vence", now).or(`claim.is.null,claim.lt.${now}`).select("id");
    expect(error).toBeNull(); expect(date?.map((r) => r.id).sort()).toEqual([1, 4]);
    expect((await pg.query("select id from public.sonda_cadencias_pg where grupo<>'feito' order by id")).rows.map((r) => r.id)).toEqual([2, 3]);
  });
  it("exact count counts the clipping before the limit and HEAD does not return data", async () => {
    const { data: date, count, error } = await admin.from("sonda_cadencias_pg").select("id", { count: "exact", head: true }).eq("grupo", "a").lte("vence", now).limit(1);
    expect(error).toBeNull(); expect(date).toBeNull(); expect(count).toBe(3);
  });
  it("Unimplemented OR overflows instead of becoming empty success", () => {
    expect(() => admin.from("sonda_cadencias_pg").update({ grupo: "x" }).or("grupo.eq.a,grupo.eq.b")).toThrow("não está implementado");
  });
  it("INSERT and UPDATE distinguish [] JSON from empty text[] and preserve their elements", async () => {


    expect((await pg.query("select jsonb_typeof($1::jsonb) tipo, cardinality($2::text[]) total", [[], []])).rows).toEqual([{ tipo: "object", total: 0 }]);
    await expect(pg.query("insert into public.sonda_cadencias_arrays(id,documento) values(99,$1)", [[]])).rejects.toMatchObject({ code: "23514" });
    const insert = await admin.from("sonda_cadencias_arrays").insert({ id: 1, documento: [], legado: [], etiquetas: [] }).select("*").single();
    expect(insert.error).toBeNull(); expect(insert.data).toMatchObject({ documento: [], legado: [], etiquetas: [] });
    const change = await admin.from("sonda_cadencias_arrays").update({ documento: [{ nome: "a,b" }], legado: ["x", "y"], etiquetas: ["a,b", 'c"d'] }).eq("id", 1).select("*").single();
    expect(change.error).toBeNull(); expect(change.data).toMatchObject({ documento: [{ nome: "a,b" }], legado: ["x", "y"], etiquetas: ["a,b", 'c"d'] });
    const returnValue = await admin.from("sonda_cadencias_arrays").update({ documento: [], legado: [], etiquetas: [] }).eq("id", 1);
    expect(returnValue.error).toBeNull();
    expect((await pg.query("select jsonb_typeof(documento) as tipo, json_typeof(legado) as legado, cardinality(etiquetas) as total from public.sonda_cadencias_arrays")).rows).toEqual([{ tipo: "array", legado: "array", total: 0 }]);
  });
});
