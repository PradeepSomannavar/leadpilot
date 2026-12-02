import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_ORG, lastLine, seedGov, sql, writeCountAs } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";


const BRANDORG = "a4ca0157-0000-4000-8000-000000000001";
const BRANDADMIN = "a4ca0157-1111-4000-8000-000000000001";
const BRANDVIEWER = "a4ca0157-1111-4000-8000-000000000002";
const BRANDAGENT = "a4ca0157-1111-4000-8000-000000000003";
const BRANDMANAGER = "a4ca0157-1111-4000-8000-000000000004";

const BRANDESTRANHO = "a4ca0157-1111-4000-8000-000000000005";
const BRANDORGNEIGHBOR = "a4ca0157-0000-4000-8000-000000000002";
const BRANDPLATFORM = "a4ca0157-1111-4000-8000-000000000006";

const FN = "public.fn_definir_marca_da_organizacao(uuid,uuid,jsonb)";

const SETTINGS_BASE =
  '{"visibility_mode":"own","routing":{"mode":"round_robin"},"llm":{"provider":"anthropic"}}';

const MEMBERS: ReadonlyArray<readonly [string, string, string]> = [
  [BRANDADMIN, "admin", "marca-admin"],
  [BRANDVIEWER, "viewer", "marca-viewer"],
  [BRANDAGENT, "agent", "marca-agent"],
  [BRANDMANAGER, "manager", "marca-manager"],
];


function settingsOf(org: string): string {
  return lastLine(sql(`select coalesce(settings::text, 'NULO') from public.organizations where id = '${org}';`));
}

function pathLocal(org: string, path: string): string {
  return lastLine(sql(`select coalesce(settings #>> '{${path}}', 'AUSENTE') from public.organizations where id = '${org}';`));
}


function setBrand(org: string, actor: string, brand: string): number {
  const out = lastLine(
    sql(`select public.fn_definir_marca_da_organizacao('${org}', '${actor}', ${brand});`),
  );
  if (!/^-?\d+$/.test(out)) throw new Error(`saída inesperada do psql: ${out}`);
  return Number(out);
}

function errorToSet(org: string, actor: string, brand: string): string | null {
  try {
    setBrand(org, actor, brand);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}


function errorWithArgumentsCrus(org: string, actor: string, brand: string): string {
  try {
    sql(`select public.fn_definir_marca_da_organizacao(${org}, ${actor}, ${brand});`);
    return "A CHAMADA PASSOU";
  } catch (err) {
    return motivoDoErro(err);
  }
}

function seedSettings(): void {
  sql(`update public.organizations set settings = '${SETTINGS_BASE}'::jsonb where id = '${BRANDORG}';`);
}

beforeAll(() => {


  seedGov();

  const users = [
    ...MEMBERS,
    [BRANDESTRANHO, "admin", "marca-estranho"] as const,
    [BRANDPLATFORM, "admin", "marca-platform"] as const,
  ]
    .map(
      ([id, , tag]) =>
        `insert into auth.users (id, email) values ('${id}', '${tag}@invariant.test') on conflict do nothing;`,
    )
    .join("\n");
  const memberships = MEMBERS.map(
    ([id, role]) =>
      `insert into public.user_organizations (user_id, organization_id, role, accepted_at)
         values ('${id}', '${BRANDORG}', '${role}', now()) on conflict do nothing;`,
  ).join("\n");

  sql(`
    ${users}
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${BRANDORG}', 'marca-inv-0157', 'Marca Invariant Org', 'Marca Inv')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${BRANDORGNEIGHBOR}', 'marca-inv-0157-vizinha', 'Marca Invariant Vizinha', 'Marca Viz')
      on conflict do nothing;
    ${memberships}
    -- Admin da VIZINHA, e de mais nenhuma: é o ator cross-tenant do caso 3.
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${BRANDESTRANHO}', '${BRANDORGNEIGHBOR}', 'admin', now()) on conflict do nothing;
    -- Platform admin SEM membership nenhuma: o segundo caminho do gate.
    insert into public.platform_admins (user_id, granted_by, reason)
      values ('${BRANDPLATFORM}', '${BRANDADMIN}', 'invariante da marca por organização')
      on conflict do nothing;
  `);
  seedSettings();
});

describe("void guard — what every case below supposes", () => {
  it("the organization exists and the starting `settings` is what the cases suppose", () => {
    expect(
      lastLine(sql(`select count(*) from public.organizations where id = '${BRANDORG}';`)),
    ).toBe("1");
    expect(pathLocal(BRANDORG, "visibility_mode")).toBe("own");
    expect(pathLocal(BRANDORG, "routing,mode")).toBe("round_robin");
    expect(pathLocal(BRANDORG, "llm,provider")).toBe("anthropic");
    expect(pathLocal(BRANDORG, "branding")).toBe("AUSENTE");
  });

  it("the function EXISTS with the exact signature that the cases call", () => {
    expect(
      lastLine(
        sql(`select count(*) from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public'
                and p.proname = 'fn_definir_marca_da_organizacao';`),
      ),
    ).toBe("1");
    expect(lastLine(sql(`select '${FN}'::regprocedure::text is not null;`))).toBe("t");
    expect(
      lastLine(
        sql(`select prosecdef::text || '/' || provolatile::text from pg_proc
              where oid = '${FN}'::regprocedure;`),
      ),
    ).toBe("true/v");
  });

  it("none of the actors are platform admins — otherwise the paper gate doesn't measure anything", () => {
    const atores = [GOV_ADMIN, BRANDADMIN, BRANDVIEWER, BRANDAGENT, BRANDMANAGER, BRANDESTRANHO]
      .map((u) => `'${u}'`)
      .join(",");
    expect(
      lastLine(
        sql(`select count(*) from public.platform_admins
              where user_id in (${atores}) and revoked_at is null;`),
      ),
    ).toBe("0");

    expect(
      lastLine(
        sql(`select count(*) from public.platform_admins
              where user_id = '${BRANDPLATFORM}' and revoked_at is null;`),
      ),
    ).toBe("1");
  });
});

describe("the ratchet: TENANT admin does not write to `organizations` by the session client", () => {
  it("the direct UPDATE matches ZERO lines — and the probe is alive", () => {
    const probe = (org: string) =>
      `update public.organizations set settings = coalesce(settings, '{}'::jsonb) || '{"sonda_da_catraca":1}'::jsonb where id = '${org}'`;

    expect(writeCountAs(GOV_ADMIN, probe(GOV_ORG))).toBe(0);
    expect(writeCountAs(BRANDADMIN, probe(BRANDORG))).toBe(0);

    for (const org of [GOV_ORG, BRANDORG]) {
      const rows = lastLine(sql(`with w as (${probe(org)} returning 1) select count(*) from w;`));
      expect(rows, `a sonda não escreveu nem como superusuário em ${org}`).toBe("1");
    }


    expect(
      lastLine(
        sql(`select count(*) from public.organizations
              where id in ('${GOV_ORG}','${BRANDORG}') and settings ? 'sonda_da_catraca';`),
      ),
    ).toBe("2");



    sql(`update public.organizations set settings = settings - 'sonda_da_catraca'
          where id in ('${GOV_ORG}','${BRANDORG}');`);
    expect(
      lastLine(sql(`select count(*) from public.organizations where settings ? 'sonda_da_catraca';`)),
    ).toBe("0");
  });
});

describe("the merge is atomic — and does not lose sister keys", () => {
  it("writing tag preserves visibility_mode, routing and llm", () => {
    seedSettings();
    expect(setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`)).toBe(1);

    expect(pathLocal(BRANDORG, "visibility_mode")).toBe("own");
    expect(pathLocal(BRANDORG, "routing,mode")).toBe("round_robin");
    expect(pathLocal(BRANDORG, "llm,provider")).toBe("anthropic");
    expect(pathLocal(BRANDORG, "branding,accent_hex")).toBe("#b3261e");
  });

  it("engraving the mark TWICE changes the color without duplicating or flattening anything", () => {
    seedSettings();
    setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e","app_name":"Loja da Ana"}'::jsonb`);
    expect(setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#0f766e"}'::jsonb`)).toBe(1);

    expect(pathLocal(BRANDORG, "branding,accent_hex")).toBe("#0f766e");
    expect(pathLocal(BRANDORG, "branding,app_name")).toBe("AUSENTE");
    expect(pathLocal(BRANDORG, "routing,mode")).toBe("round_robin");
  });

  it("non-existent organization returns 0, and 0 is what the caller disapproves", () => {
    expect(
      setBrand(
        "a4ca0157-9999-4000-8000-000000000099",
        BRANDPLATFORM,
        `'{"accent_hex":"#b3261e"}'::jsonb`,
      ),
    ).toBe(0);
  });

  it("platform super-admin writes to organization he is not a member of", () => {
    seedSettings();
    expect(
      lastLine(
        sql(`select count(*) from public.user_organizations
              where user_id = '${BRANDPLATFORM}' and organization_id = '${BRANDORG}';`),
      ),
    ).toBe("0");
    expect(setBrand(BRANDORG, BRANDPLATFORM, `'{"accent_hex":"#0f766e"}'::jsonb`)).toBe(1);
    expect(pathLocal(BRANDORG, "branding,accent_hex")).toBe("#0f766e");
    expect(pathLocal(BRANDORG, "visibility_mode")).toBe("own");
  });
});

describe("the paper gate belongs to the BANK, not the caller", () => {
  it("viewer, agent and manager take 42501 — and the line doesn't change", () => {
    seedSettings();
    const before = settingsOf(BRANDORG);

    for (const [actor, role] of [
      [BRANDVIEWER, "viewer"],
      [BRANDAGENT, "agent"],
      [BRANDMANAGER, "manager"],
    ] as const) {
      const error = errorToSet(BRANDORG, actor, `'{"accent_hex":"#b3261e"}'::jsonb`);
      expect(error, `\`${role}\` gravou a marca — o gate do banco não existe`).not.toBeNull();
      expect(error).toContain("marca_da_organizacao_sem_permissao");
      expect(settingsOf(BRANDORG), `\`${role}\` mexeu na linha`).toBe(before);
    }
  });

  it("admin from ANOTHER organization also takes 42501 — it is written cross-tenant", () => {
    seedSettings();
    const before = settingsOf(BRANDORG);
    const error = errorToSet(BRANDORG, BRANDESTRANHO, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(error).toContain("marca_da_organizacao_sem_permissao");
    expect(settingsOf(BRANDORG)).toBe(before);
  });

  it("membership REVOKED is no longer valid", () => {
    seedSettings();
    sql(`update public.user_organizations set revoked_at = now()
          where user_id = '${BRANDADMIN}' and organization_id = '${BRANDORG}';`);
    const error = errorToSet(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    sql(`update public.user_organizations set revoked_at = null
          where user_id = '${BRANDADMIN}' and organization_id = '${BRANDORG}';`);
    expect(error).toContain("marca_da_organizacao_sem_permissao");

    expect(setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`)).toBe(1);
  });
});

describe("clear the brand back to what comes from above", () => {
  it("`null` removes the `branding` key and PRESERVES the sisters", () => {
    seedSettings();
    setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(pathLocal(BRANDORG, "branding,accent_hex")).toBe("#b3261e");

    expect(setBrand(BRANDORG, BRANDADMIN, "null::jsonb")).toBe(1);
    expect(pathLocal(BRANDORG, "branding")).toBe("AUSENTE");
    expect(pathLocal(BRANDORG, "visibility_mode")).toBe("own");
    expect(pathLocal(BRANDORG, "routing,mode")).toBe("round_robin");
  });

  it("jsonb `'null'` cleans the same — both transports mean the same thing", () => {
    seedSettings();
    setBrand(BRANDORG, BRANDADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(setBrand(BRANDORG, BRANDADMIN, `'null'::jsonb`)).toBe(1);
    expect(pathLocal(BRANDORG, "branding")).toBe("AUSENTE");
    expect(pathLocal(BRANDORG, "visibility_mode")).toBe("own");
  });

  it("cleaning someone who has never had a brand is harmless — don't invent a key or erase it, sister", () => {
    seedSettings();
    expect(setBrand(BRANDORG, BRANDADMIN, "null::jsonb")).toBe(1);
    expect(settingsOf(BRANDORG)).toBe(
      lastLine(sql(`select '${SETTINGS_BASE}'::jsonb::text;`)),
    );
  });
});

describe("the shape of what is recorded", () => {
  it("hex outside of lowercase `#rrggbb` takes 22023 and the line is intact", () => {
    seedSettings();
    const before = settingsOf(BRANDORG);
    for (const bad of ["#FFF", "#FFFFFF", "vermelho", "#ff00a", "ff00aa", "#ff00aa;"]) {
      const error = errorToSet(
        BRANDORG,
        BRANDADMIN,
        `'{"accent_hex":"${bad}"}'::jsonb`,
      );
      expect(error, `deveria recusar ${JSON.stringify(bad)}`).toContain(
        "marca_da_organizacao_accent_hex_invalido",
      );
      expect(settingsOf(BRANDORG)).toBe(before);
    }
  });

  it("non-object tag takes 22023 — climbing on `branding` breaks the resolver", () => {
    seedSettings();
    const before = settingsOf(BRANDORG);
    for (const scale of [`'"texto"'::jsonb`, `'42'::jsonb`, `'[1,2]'::jsonb`]) {
      const error = errorToSet(BRANDORG, BRANDADMIN, scale);
      expect(error, `deveria recusar ${scale}`).toContain("marca_da_organizacao_forma_invalida");
      expect(settingsOf(BRANDORG)).toBe(before);
    }
  });

  it("org or null actor takes 22023 — not a silent zero-line UPDATE", () => {
    const brand = `'{"accent_hex":"#b3261e"}'::jsonb`;
    expect(errorWithArgumentsCrus("null::uuid", `'${BRANDADMIN}'`, brand)).toContain(
      "marca_da_organizacao_argumento_nulo",
    );
    expect(errorWithArgumentsCrus(`'${BRANDORG}'`, "null::uuid", brand)).toContain(
      "marca_da_organizacao_argumento_nulo",
    );
  });
});

describe("the privilege — with positive probe", () => {
  it("`anon` DOES NOT execute", () => {
    expect(lastLine(sql(`select has_function_privilege('anon', '${FN}', 'EXECUTE');`))).toBe("f");
  });

  it("`authenticated` DOES NOT execute — the function is volatile and receives the actor per argument", () => {
    expect(lastLine(sql(`select has_function_privilege('authenticated', '${FN}', 'EXECUTE');`))).toBe("f");
  });

  it("`service_role` RUN — probe positive control", () => {
    expect(lastLine(sql(`select has_function_privilege('service_role', '${FN}', 'EXECUTE');`))).toBe("t");
  });

  it("and the `search_path` is fixed — setting without this is hijackable", () => {
    expect(
      lastLine(sql(`select array_to_string(proconfig, ',') from pg_proc where oid = '${FN}'::regprocedure;`)),
    ).toContain("search_path=public, pg_temp");
  });
});
