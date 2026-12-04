
import { beforeAll, describe, expect, it } from "vitest";
import { lastLine, sql } from "./gov-helpers";
const org = "10c00398-0000-4000-8000-000000000001";
const other = "10c00398-0000-4000-8000-000000000002";
const admin = "10c00398-1111-4000-8000-000000000001";
const unexpected = "10c00398-1111-4000-8000-000000000002";
const file = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png";
const path = `${org}/${file}`;
const fn = "public.fn_definir_logo_por_tema_da_organizacao";
const store = (o = org, a = admin, p: string | null = path, theme = "escuro") =>
  sql(`select ${fn}('${o}','${a}',${p === null ? "null" : `'${p}'`},'${theme}');`);
const read = () =>
  JSON.parse(
    lastLine(sql(`select settings->'branding' from public.organizations where id='${org}';`)),
  );
beforeAll(() => {
  sql(`insert into auth.users(id,email) values ('${admin}','logo398a@invariant.test'),('${unexpected}','logo398b@invariant.test');
 insert into public.organizations(id,slug,legal_name,display_name) values ('${org}','logo398a','A','A'),('${other}','logo398b','B','B');
 insert into public.user_organizations(user_id,organization_id,role,accepted_at) values ('${admin}','${org}','admin',now()),('${unexpected}','${other}','admin',now());`);
});
describe("logo by theme in the bank", () => {
  it("records dark without losing light and saving name/color preserves both", () => {
    sql(`select public.fn_definir_logo_da_organizacao('${org}','${admin}','${path}');`);
    store();
    sql(
      `select public.fn_definir_marca_da_organizacao('${org}','${admin}','{"app_name":"Nova marca","logo_dark_path":"injetado"}'::jsonb);`,
    );
    expect(read()).toMatchObject({ logo_path: path, logo_dark_path: path, app_name: "Nova marca" });
    sql(`select public.fn_definir_marca_da_organizacao('${org}','${admin}',null);`);
    expect(read()).toEqual({ logo_path: path, logo_dark_path: path });
  });
  it("dark removal keeps pattern", () => {
    store();
    store(org, admin, null);
    expect(read().logo_dark_path).toBeUndefined();
    expect(read().logo_path).toBe(path);
  });
  it("refuses actor from another organization", () => expect(() => store(org, unexpected)).toThrow());
  it("refuses path from other organization and installation", () => {
    expect(() => store(org, admin, `${other}/${file}`)).toThrow();
    expect(() => store(org, admin, `platform/${file}`)).toThrow();
  });
  it("refuse unknown topic", () =>
    expect(() => store(org, admin, path, "inventado")).toThrow());
  it("does not grant execution to anon nor authenticated", () => {
    for (const role of ["anon", "authenticated"])
      expect(
        lastLine(
          sql(`select has_function_privilege('${role}','${fn}(uuid,uuid,text,text)','EXECUTE');`),
        ),
      ).toBe("f");
  });
  it("installation column refuses tenant path", () => {
    expect(() =>
      sql(
        `insert into public.platform_branding(id,logo_dark_path) values(1,'${path}') on conflict(id) do update set logo_dark_path=excluded.logo_dark_path;`,
      ),
    ).toThrow();
  });
});
