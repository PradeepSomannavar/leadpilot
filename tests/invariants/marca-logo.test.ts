import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";


const LOGO_ORG = "10c00158-0000-4000-8000-000000000001";
const LOGOORGNEIGHBOR = "10c00158-0000-4000-8000-000000000002";
const LOGO_ADMIN = "10c00158-1111-4000-8000-000000000001";
const LOGO_VIEWER = "10c00158-1111-4000-8000-000000000002";

const LOGO_STRANGE = "10c00158-1111-4000-8000-000000000003";

const LOGO_PLATFORM = "10c00158-1111-4000-8000-000000000004";

const FN_LOGO = "public.fn_definir_logo_da_organizacao(uuid,uuid,text)";
const FNBRAND = "public.fn_definir_marca_da_organizacao(uuid,uuid,jsonb)";


const NAME = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png";
const PATH_OF_ORG = `${LOGO_ORG}/${NAME}`;
const PATH_OF_PLATFORM = `platform/${NAME}`;

const SETTINGS_BASE =
  '{"visibility_mode":"own","routing":{"mode":"round_robin"},"llm":{"provider":"anthropic"}}';

function seed(): void {
  sql(`update public.organizations set settings = '${SETTINGS_BASE}'::jsonb where id = '${LOGO_ORG}';`);
}

function pathLocal(org: string, path: string): string {
  return lastLine(
    sql(`select coalesce(settings #>> '{${path}}', 'AUSENTE') from public.organizations where id = '${org}';`),
  );
}

function setLogo(org: string, actor: string, path: string | null): number {
  const arg = path === null ? "null" : `'${path}'`;
  const out = lastLine(sql(`select public.fn_definir_logo_da_organizacao('${org}', '${actor}', ${arg});`));
  if (!/^-?\d+$/.test(out)) throw new Error(`saída inesperada do psql: ${out}`);
  return Number(out);
}


function errorToSetLogo(org: string, actor: string, path: string | null): string | null {
  try {
    setLogo(org, actor, path);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function setBrand(org: string, actor: string, brand: string): number {
  const out = lastLine(sql(`select public.fn_definir_marca_da_organizacao('${org}', '${actor}', ${brand});`));
  if (!/^-?\d+$/.test(out)) throw new Error(`saída inesperada do psql: ${out}`);
  return Number(out);
}


function errorUnder(role: string, command: string): string | null {
  try {
    sql(`set role ${role};\n${command};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

beforeAll(() => {
  const users = [
    [LOGO_ADMIN, "logo-admin"],
    [LOGO_VIEWER, "logo-viewer"],
    [LOGO_STRANGE, "logo-estranho"],
    [LOGO_PLATFORM, "logo-platform"],
  ]
    .map(([id, tag]) => `insert into auth.users (id, email) values ('${id}', '${tag}@invariant.test') on conflict do nothing;`)
    .join("\n");

  sql(`
    ${users}
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${LOGO_ORG}', 'logo-inv-0158', 'Logo Invariant Org', 'Logo Inv')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${LOGOORGNEIGHBOR}', 'logo-inv-0158-vizinha', 'Logo Invariant Vizinha', 'Logo Viz')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${LOGO_ADMIN}', '${LOGO_ORG}', 'admin', now()) on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${LOGO_VIEWER}', '${LOGO_ORG}', 'viewer', now()) on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${LOGO_STRANGE}', '${LOGOORGNEIGHBOR}', 'admin', now()) on conflict do nothing;
    insert into public.platform_admins (user_id, granted_by, reason)
      values ('${LOGO_PLATFORM}', '${LOGO_ADMIN}', 'invariante do logo da marca')
      on conflict do nothing;
  `);
  seed();
});

describe("void guard — what every case below supposes", () => {
  it("the organization exists and the starting `settings` is what the cases suppose", () => {


    expect(lastLine(sql(`select count(*) from public.organizations where id = '${LOGO_ORG}';`))).toBe("1");
    expect(pathLocal(LOGO_ORG, "visibility_mode")).toBe("own");
    expect(pathLocal(LOGO_ORG, "branding")).toBe("AUSENTE");
  });

  it("both functions exist with the exact signature that the cases call", () => {
    for (const signature of [FN_LOGO, FNBRAND]) {
      expect(
        lastLine(sql(`select '${signature}'::regprocedure::text is not null;`)),
        `${signature} não existe no banco`,
      ).toBe("t");

      const name = signature.slice(signature.indexOf(".") + 1, signature.indexOf("("));
      expect(
        lastLine(sql(`select count(*) from pg_proc p
                        join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = '${name}';`)),
        `${name}: mais de uma função com este nome — sobrecarga muda quem os casos chamam`,
      ).toBe("1");
    }
  });
});

describe("the public bucket is ONE, and it is the one with the logos", () => {
  it("`brand-logos` exists with the ceiling, type and visibility that the product assumes", () => {
    const row = lastLine(
      sql(`select public::text || '|' || file_size_limit::text || '|' ||
                  coalesce(array_to_string(allowed_mime_types, ','), 'NULO')
             from storage.buckets where id = 'brand-logos';`),
    );
    expect(row).toBe("true|524288|image/png,image/jpeg");
  });

  it("NO other buckets are public — the exception remains an exception", () => {
    const publicValue = lastLine(
      sql(`select coalesce(string_agg(id, ',' order by id), 'NENHUM') from storage.buckets where public;`),
    );
    expect(publicValue).toBe("brand-logos");
  });

  it("NO `storage.objects` policy names the bucket — written only by service_role", () => {
    const policies = lastLine(
      sql(`select coalesce(string_agg(policyname, ',' order by policyname), 'NENHUMA')
             from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%brand-logos%';`),
    );
    expect(policies).toBe("NENHUMA");
  });
});

describe("`platform_branding.logo_path` — the form lives in the bank", () => {
  it("accepts the installation path in exact form", () => {
    sql(`insert into public.platform_branding (id, logo_path) values (1, '${PATH_OF_PLATFORM}')
           on conflict (id) do update set logo_path = excluded.logo_path;`);
    expect(lastLine(sql(`select logo_path from public.platform_branding where id = 1;`))).toBe(
      PATH_OF_PLATFORM,
    );
  });

  it("REFUSES way out of shape — and the POSITIVE control above proves that the probe measures", () => {

    for (const torto of [
      `${LOGO_ORG}/${NAME}`,
      "platform/x.png",
      `platform/${NAME.replace(".png", ".svg")}`,
      `platform/sub/${NAME}`,
      `../platform/${NAME}`,
    ]) {
      let error: string | null = null;
      try {
        sql(`update public.platform_branding set logo_path = '${torto}' where id = 1;`);
      } catch (err) {
        error = motivoDoErro(err);
      }
      expect(error, `o banco ACEITOU "${torto}"`).not.toBeNull();
      expect(error).toContain("platform_branding_logo_path");
    }

    expect(lastLine(sql(`select logo_path from public.platform_branding where id = 1;`))).toBe(
      PATH_OF_PLATFORM,
    );
    sql(`delete from public.platform_branding;`);
  });
});

describe("the asserted prefix — the gate that survives the second caller", () => {
  it("the admin writes the path of OWN organization (positive control)", () => {
    seed();
    expect(setLogo(LOGO_ORG, LOGO_ADMIN, PATH_OF_ORG)).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe(PATH_OF_ORG);

    expect(pathLocal(LOGO_ORG, "visibility_mode")).toBe("own");
    expect(pathLocal(LOGO_ORG, "routing,mode")).toBe("round_robin");
  });

  it("REFUSE the PLATFORM path — it is the attack, and it is destructive", () => {
    const error = errorToSetLogo(LOGO_ORG, LOGO_ADMIN, PATH_OF_PLATFORM);
    expect(error, "a função ACEITOU um caminho de outro escopo").not.toBeNull();
    expect(error).toContain("logo_da_organizacao_caminho_fora_do_escopo");

    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe(PATH_OF_ORG);
  });

  it("REFUSE ANOTHER organization path, and directory traversal", () => {
    for (const outside of [
      `${LOGOORGNEIGHBOR}/${NAME}`,
      `${LOGO_ORG}/../platform/${NAME}`,
      `${LOGO_ORG}/sub/${NAME}`,
      `x${LOGO_ORG}/${NAME}`,
    ]) {
      expect(errorToSetLogo(LOGO_ORG, LOGO_ADMIN, outside), `aceitou "${outside}"`).toContain(
        "logo_da_organizacao_caminho_fora_do_escopo",
      );
    }
  });

  it("`null` ERASES the key and preserves the rest of `branding`", () => {
    setBrand(LOGO_ORG, LOGO_ADMIN, `'{"app_name":"Loja da Ana"}'::jsonb`);
    expect(setLogo(LOGO_ORG, LOGO_ADMIN, null)).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe("AUSENTE");
    expect(pathLocal(LOGO_ORG, "branding,app_name")).toBe("Loja da Ana");
  });
});

describe("the paper gate, repeated on the bench", () => {
  beforeAll(() => {
    seed();
  });

  it("`viewer` from the organization itself is BARRED (42501)", () => {
    expect(errorToSetLogo(LOGO_ORG, LOGO_VIEWER, PATH_OF_ORG)).toContain(
      "logo_da_organizacao_sem_permissao",
    );
  });

  it("admin from ANOTHER organization is BLOCKED", () => {
    expect(errorToSetLogo(LOGO_ORG, LOGO_STRANGE, PATH_OF_ORG)).toContain(
      "logo_da_organizacao_sem_permissao",
    );
  });

  it("PASSA platform super-admin — the second gate path", () => {
    expect(setLogo(LOGO_ORG, LOGO_PLATFORM, PATH_OF_ORG)).toBe(1);
  });

  it("non-existent organization returns 0, not exception", () => {


    expect(setLogo("10c00158-0000-4000-8000-0000000000ff", LOGO_PLATFORM, null)).toBe(0);
  });
});

describe("0157 FORWARD-FIX — saving the name cannot erase the logo", () => {
  beforeAll(() => {
    seed();
    setLogo(LOGO_ORG, LOGO_ADMIN, PATH_OF_ORG);
  });

  it("engrave name + color PRESERVES `logo_path`", () => {
    expect(setBrand(LOGO_ORG, LOGO_ADMIN, `'{"app_name":"Loja da Ana","accent_hex":"#b3261e"}'::jsonb`)).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe(PATH_OF_ORG);
    expect(pathLocal(LOGO_ORG, "branding,app_name")).toBe("Loja da Ana");
    expect(pathLocal(LOGO_ORG, "branding,accent_hex")).toBe("#b3261e");
  });

  it("recording ONLY the color (with `app_name` null) preserves the logo AND the null", () => {
    expect(setBrand(LOGO_ORG, LOGO_ADMIN, `'{"app_name":null,"accent_hex":"#2563eb"}'::jsonb`)).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe(PATH_OF_ORG);
    expect(pathLocal(LOGO_ORG, "branding,accent_hex")).toBe("#2563eb");
    expect(
      lastLine(sql(`select jsonb_typeof(settings #> '{branding,app_name}') from public.organizations where id = '${LOGO_ORG}';`)),
    ).toBe("null");
  });

  it("CLEANING the brand with engraved logo preserves the logo", () => {


    expect(setBrand(LOGO_ORG, LOGO_ADMIN, "null")).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding,logo_path")).toBe(PATH_OF_ORG);
    expect(pathLocal(LOGO_ORG, "branding,app_name")).toBe("AUSENTE");
  });

  it("CLEARING the NO logo mark erases the entire `branding` key", () => {


    setLogo(LOGO_ORG, LOGO_ADMIN, null);
    setBrand(LOGO_ORG, LOGO_ADMIN, `'{"app_name":"Loja da Ana"}'::jsonb`);
    expect(setBrand(LOGO_ORG, LOGO_ADMIN, "null")).toBe(1);
    expect(pathLocal(LOGO_ORG, "branding")).toBe("AUSENTE");

    expect(pathLocal(LOGO_ORG, "visibility_mode")).toBe("own");
    expect(pathLocal(LOGO_ORG, "llm,provider")).toBe("anthropic");
  });
});

describe("both functions are unreachable by those coming from the browser", () => {
  it("`anon` and `authenticated` receive 42501 in BOTH", () => {
    for (const role of ["anon", "authenticated"]) {
      for (const call of [
        `select public.fn_definir_logo_da_organizacao('${LOGO_ORG}', '${LOGO_ADMIN}', null)`,
        `select public.fn_definir_marca_da_organizacao('${LOGO_ORG}', '${LOGO_ADMIN}', null)`,
      ]) {
        const error = errorUnder(role, call);
        expect(error, `\`${role}\` executou "${call}" SEM erro — a função está exposta`).not.toBeNull();
        expect(error).toContain("permission denied");
      }
    }
  });

  it("the roles EXIST and `set role` works — void guard", () => {


    expect(errorUnder("anon", "select 1")).toBeNull();
    expect(errorUnder("authenticated", "select 1")).toBeNull();
  });

  it("`service_role` CAN CONTINUE — positive revoke control", () => {


    expect(errorUnder("service_role", `select public.fn_definir_logo_da_organizacao('${LOGO_ORG}', '${LOGO_PLATFORM}', null)`)).toBeNull();
  });
});
