import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_ORG, lastLine, seedGov, sql, writeCountAs } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

/** Namespace próprio (`a4ca` = marca, `0157` = a migration). Sem colisão medida. */
const MARCA_ORG = "a4ca0157-0000-4000-8000-000000000001";
const MARCA_ADMIN = "a4ca0157-1111-4000-8000-000000000001";
const MARCA_VIEWER = "a4ca0157-1111-4000-8000-000000000002";
const MARCA_AGENT = "a4ca0157-1111-4000-8000-000000000003";
const MARCA_MANAGER = "a4ca0157-1111-4000-8000-000000000004";
/** Admin de OUTRA organização — o caso cross-tenant. */
const MARCA_ESTRANHO = "a4ca0157-1111-4000-8000-000000000005";
const MARCA_ORG_VIZINHA = "a4ca0157-0000-4000-8000-000000000002";
const MARCA_PLATFORM = "a4ca0157-1111-4000-8000-000000000006";

const FN = "public.fn_definir_marca_da_organizacao(uuid,uuid,jsonb)";

const SETTINGS_BASE =
  '{"visibility_mode":"own","routing":{"mode":"round_robin"},"llm":{"provider":"anthropic"}}';

const MEMBROS: ReadonlyArray<readonly [string, string, string]> = [
  [MARCA_ADMIN, "admin", "marca-admin"],
  [MARCA_VIEWER, "viewer", "marca-viewer"],
  [MARCA_AGENT, "agent", "marca-agent"],
  [MARCA_MANAGER, "manager", "marca-manager"],
];

/** Devolve `settings` inteiro, como texto — para comparar "não mudou nada". */
function settingsDe(org: string): string {
  return lastLine(sql(`select coalesce(settings::text, 'NULO') from public.organizations where id = '${org}';`));
}

function caminho(org: string, path: string): string {
  return lastLine(sql(`select coalesce(settings #>> '{${path}}', 'AUSENTE') from public.organizations where id = '${org}';`));
}

/** Chama a função e devolve o `row_count`. Lança se o Postgres recusar. */
function definirMarca(org: string, ator: string, marca: string): number {
  const out = lastLine(
    sql(`select public.fn_definir_marca_da_organizacao('${org}', '${ator}', ${marca});`),
  );
  if (!/^-?\d+$/.test(out)) throw new Error(`saída inesperada do psql: ${out}`);
  return Number(out);
}

function erroAoDefinir(org: string, ator: string, marca: string): string | null {
  try {
    definirMarca(org, ator, marca);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

/** Igual a `erroAoDefinir`, com os três argumentos como literais SQL crus. */
function erroComArgumentosCrus(org: string, ator: string, marca: string): string {
  try {
    sql(`select public.fn_definir_marca_da_organizacao(${org}, ${ator}, ${marca});`);
    return "A CHAMADA PASSOU";
  } catch (err) {
    return motivoDoErro(err);
  }
}

function semearSettings(): void {
  sql(`update public.organizations set settings = '${SETTINGS_BASE}'::jsonb where id = '${MARCA_ORG}';`);
}

beforeAll(() => {
  // O fixture compartilhado precisa existir: o caso da catraca mede o GOV_ORG
  // junto do desta suíte, de propósito (ver o comentário lá).
  seedGov();

  const usuarios = [
    ...MEMBROS,
    [MARCA_ESTRANHO, "admin", "marca-estranho"] as const,
    [MARCA_PLATFORM, "admin", "marca-platform"] as const,
  ]
    .map(
      ([id, , tag]) =>
        `insert into auth.users (id, email) values ('${id}', '${tag}@invariant.test') on conflict do nothing;`,
    )
    .join("\n");
  const memberships = MEMBROS.map(
    ([id, papel]) =>
      `insert into public.user_organizations (user_id, organization_id, role, accepted_at)
         values ('${id}', '${MARCA_ORG}', '${papel}', now()) on conflict do nothing;`,
  ).join("\n");

  sql(`
    ${usuarios}
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${MARCA_ORG}', 'marca-inv-0157', 'Marca Invariant Org', 'Marca Inv')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${MARCA_ORG_VIZINHA}', 'marca-inv-0157-vizinha', 'Marca Invariant Vizinha', 'Marca Viz')
      on conflict do nothing;
    ${memberships}
    -- Admin da VIZINHA, e de mais nenhuma: é o ator cross-tenant do caso 3.
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${MARCA_ESTRANHO}', '${MARCA_ORG_VIZINHA}', 'admin', now()) on conflict do nothing;
    -- Platform admin SEM membership nenhuma: o segundo caminho do gate.
    insert into public.platform_admins (user_id, granted_by, reason)
      values ('${MARCA_PLATFORM}', '${MARCA_ADMIN}', 'invariante da marca por organização')
      on conflict do nothing;
  `);
  semearSettings();
});

describe("guarda de vacuidade — o que todo caso abaixo supõe", () => {
  it("a organização existe e o `settings` de partida é o que os casos supõem", () => {
    expect(
      lastLine(sql(`select count(*) from public.organizations where id = '${MARCA_ORG}';`)),
    ).toBe("1");
    expect(caminho(MARCA_ORG, "visibility_mode")).toBe("own");
    expect(caminho(MARCA_ORG, "routing,mode")).toBe("round_robin");
    expect(caminho(MARCA_ORG, "llm,provider")).toBe("anthropic");
    expect(caminho(MARCA_ORG, "branding")).toBe("AUSENTE");
  });

  it("a função EXISTE com a assinatura exata que os casos chamam", () => {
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

  it("nenhum dos atores é platform admin — senão o gate de papel não mede nada", () => {
    const atores = [GOV_ADMIN, MARCA_ADMIN, MARCA_VIEWER, MARCA_AGENT, MARCA_MANAGER, MARCA_ESTRANHO]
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
              where user_id = '${MARCA_PLATFORM}' and revoked_at is null;`),
      ),
    ).toBe("1");
  });
});

describe("a catraca: admin de TENANT não escreve em `organizations` pelo client de sessão", () => {
  it("o UPDATE direto casa ZERO linhas — e a sonda está viva", () => {
    const sonda = (org: string) =>
      `update public.organizations set settings = coalesce(settings, '{}'::jsonb) || '{"sonda_da_catraca":1}'::jsonb where id = '${org}'`;

    expect(writeCountAs(GOV_ADMIN, sonda(GOV_ORG))).toBe(0);
    expect(writeCountAs(MARCA_ADMIN, sonda(MARCA_ORG))).toBe(0);

    for (const org of [GOV_ORG, MARCA_ORG]) {
      const linhas = lastLine(sql(`with w as (${sonda(org)} returning 1) select count(*) from w;`));
      expect(linhas, `a sonda não escreveu nem como superusuário em ${org}`).toBe("1");
    }
    // E escreveu DE FATO — `row_count` diz que a linha casou, não que o valor
    // mudou (numa coluna nula o `||` devolveria nulo com o mesmo row_count).
    expect(
      lastLine(
        sql(`select count(*) from public.organizations
              where id in ('${GOV_ORG}','${MARCA_ORG}') and settings ? 'sonda_da_catraca';`),
      ),
    ).toBe("2");

    // A sonda sai: chave de teste que sobrevive no fixture compartilhado é
    // exatamente a "fixture de rodada anterior" que mascara precondição alheia.
    sql(`update public.organizations set settings = settings - 'sonda_da_catraca'
          where id in ('${GOV_ORG}','${MARCA_ORG}');`);
    expect(
      lastLine(sql(`select count(*) from public.organizations where settings ? 'sonda_da_catraca';`)),
    ).toBe("0");
  });
});

describe("o merge é atômico — e não perde as chaves irmãs", () => {
  it("gravar a marca preserva visibility_mode, routing e llm", () => {
    semearSettings();
    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`)).toBe(1);

    expect(caminho(MARCA_ORG, "visibility_mode")).toBe("own");
    expect(caminho(MARCA_ORG, "routing,mode")).toBe("round_robin");
    expect(caminho(MARCA_ORG, "llm,provider")).toBe("anthropic");
    expect(caminho(MARCA_ORG, "branding,accent_hex")).toBe("#b3261e");
  });

  it("gravar a marca DUAS vezes troca a cor sem duplicar nem achatar nada", () => {
    semearSettings();
    definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e","app_name":"Loja da Ana"}'::jsonb`);
    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#0f766e"}'::jsonb`)).toBe(1);

    expect(caminho(MARCA_ORG, "branding,accent_hex")).toBe("#0f766e");
    expect(caminho(MARCA_ORG, "branding,app_name")).toBe("AUSENTE");
    expect(caminho(MARCA_ORG, "routing,mode")).toBe("round_robin");
  });

  it("organização inexistente devolve 0, e 0 é o que o chamador reprova", () => {
    expect(
      definirMarca(
        "a4ca0157-9999-4000-8000-000000000099",
        MARCA_PLATFORM,
        `'{"accent_hex":"#b3261e"}'::jsonb`,
      ),
    ).toBe(0);
  });

  it("super-admin de plataforma escreve em organização de que não é membro", () => {
    semearSettings();
    expect(
      lastLine(
        sql(`select count(*) from public.user_organizations
              where user_id = '${MARCA_PLATFORM}' and organization_id = '${MARCA_ORG}';`),
      ),
    ).toBe("0");
    expect(definirMarca(MARCA_ORG, MARCA_PLATFORM, `'{"accent_hex":"#0f766e"}'::jsonb`)).toBe(1);
    expect(caminho(MARCA_ORG, "branding,accent_hex")).toBe("#0f766e");
    expect(caminho(MARCA_ORG, "visibility_mode")).toBe("own");
  });
});

describe("o gate de papel é do BANCO, não do chamador", () => {
  it("viewer, agent e manager levam 42501 — e a linha não muda", () => {
    semearSettings();
    const antes = settingsDe(MARCA_ORG);

    for (const [ator, papel] of [
      [MARCA_VIEWER, "viewer"],
      [MARCA_AGENT, "agent"],
      [MARCA_MANAGER, "manager"],
    ] as const) {
      const erro = erroAoDefinir(MARCA_ORG, ator, `'{"accent_hex":"#b3261e"}'::jsonb`);
      expect(erro, `\`${papel}\` gravou a marca — o gate do banco não existe`).not.toBeNull();
      expect(erro).toContain("marca_da_organizacao_sem_permissao");
      expect(settingsDe(MARCA_ORG), `\`${papel}\` mexeu na linha`).toBe(antes);
    }
  });

  it("admin de OUTRA organização também leva 42501 — é escrita cross-tenant", () => {
    semearSettings();
    const antes = settingsDe(MARCA_ORG);
    const erro = erroAoDefinir(MARCA_ORG, MARCA_ESTRANHO, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(erro).toContain("marca_da_organizacao_sem_permissao");
    expect(settingsDe(MARCA_ORG)).toBe(antes);
  });

  it("membership REVOGADA deixa de valer", () => {
    semearSettings();
    sql(`update public.user_organizations set revoked_at = now()
          where user_id = '${MARCA_ADMIN}' and organization_id = '${MARCA_ORG}';`);
    const erro = erroAoDefinir(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    sql(`update public.user_organizations set revoked_at = null
          where user_id = '${MARCA_ADMIN}' and organization_id = '${MARCA_ORG}';`);
    expect(erro).toContain("marca_da_organizacao_sem_permissao");
    // Controle positivo do próprio caso: com a membership de volta, escreve.
    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`)).toBe(1);
  });
});

describe("limpar a marca volta ao que vem de cima", () => {
  it("`null` remove a chave `branding` e PRESERVA as irmãs", () => {
    semearSettings();
    definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(caminho(MARCA_ORG, "branding,accent_hex")).toBe("#b3261e");

    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, "null::jsonb")).toBe(1);
    expect(caminho(MARCA_ORG, "branding")).toBe("AUSENTE");
    expect(caminho(MARCA_ORG, "visibility_mode")).toBe("own");
    expect(caminho(MARCA_ORG, "routing,mode")).toBe("round_robin");
  });

  it("o jsonb `'null'` limpa igual — os dois transportes significam a mesma coisa", () => {
    semearSettings();
    definirMarca(MARCA_ORG, MARCA_ADMIN, `'{"accent_hex":"#b3261e"}'::jsonb`);
    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, `'null'::jsonb`)).toBe(1);
    expect(caminho(MARCA_ORG, "branding")).toBe("AUSENTE");
    expect(caminho(MARCA_ORG, "visibility_mode")).toBe("own");
  });

  it("limpar quem nunca teve marca é inócuo — não inventa chave nem apaga irmã", () => {
    semearSettings();
    expect(definirMarca(MARCA_ORG, MARCA_ADMIN, "null::jsonb")).toBe(1);
    expect(settingsDe(MARCA_ORG)).toBe(
      lastLine(sql(`select '${SETTINGS_BASE}'::jsonb::text;`)),
    );
  });
});

describe("a forma do que se grava", () => {
  it("hex fora de `#rrggbb` minúsculo leva 22023 e a linha fica intacta", () => {
    semearSettings();
    const antes = settingsDe(MARCA_ORG);
    for (const ruim of ["#FFF", "#FFFFFF", "vermelho", "#ff00a", "ff00aa", "#ff00aa;"]) {
      const erro = erroAoDefinir(
        MARCA_ORG,
        MARCA_ADMIN,
        `'{"accent_hex":"${ruim}"}'::jsonb`,
      );
      expect(erro, `deveria recusar ${JSON.stringify(ruim)}`).toContain(
        "marca_da_organizacao_accent_hex_invalido",
      );
      expect(settingsDe(MARCA_ORG)).toBe(antes);
    }
  });

  it("marca que não é objeto leva 22023 — escalar em `branding` quebra o resolvedor", () => {
    semearSettings();
    const antes = settingsDe(MARCA_ORG);
    for (const escalar of [`'"texto"'::jsonb`, `'42'::jsonb`, `'[1,2]'::jsonb`]) {
      const erro = erroAoDefinir(MARCA_ORG, MARCA_ADMIN, escalar);
      expect(erro, `deveria recusar ${escalar}`).toContain("marca_da_organizacao_forma_invalida");
      expect(settingsDe(MARCA_ORG)).toBe(antes);
    }
  });

  it("org ou ator nulo leva 22023 — e não um UPDATE de zero linhas silencioso", () => {
    const marca = `'{"accent_hex":"#b3261e"}'::jsonb`;
    expect(erroComArgumentosCrus("null::uuid", `'${MARCA_ADMIN}'`, marca)).toContain(
      "marca_da_organizacao_argumento_nulo",
    );
    expect(erroComArgumentosCrus(`'${MARCA_ORG}'`, "null::uuid", marca)).toContain(
      "marca_da_organizacao_argumento_nulo",
    );
  });
});

describe("o privilégio — com sonda positiva", () => {
  it("`anon` NÃO executa", () => {
    expect(lastLine(sql(`select has_function_privilege('anon', '${FN}', 'EXECUTE');`))).toBe("f");
  });

  it("`authenticated` NÃO executa — a função é volátil e recebe o ator por argumento", () => {
    expect(lastLine(sql(`select has_function_privilege('authenticated', '${FN}', 'EXECUTE');`))).toBe("f");
  });

  it("`service_role` EXECUTA — controle positivo da sonda", () => {
    expect(lastLine(sql(`select has_function_privilege('service_role', '${FN}', 'EXECUTE');`))).toBe("t");
  });

  it("e o `search_path` está fixado — definer sem isso é sequestrável", () => {
    expect(
      lastLine(sql(`select array_to_string(proconfig, ',') from pg_proc where oid = '${FN}'::regprocedure;`)),
    ).toContain("search_path=public, pg_temp");
  });
});
