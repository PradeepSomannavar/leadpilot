import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


export interface Provisionadora {

  readonly assinatura: string;
  readonly nome: string;
  readonly qtdParametros: number;
  readonly securityDefiner: boolean;
  readonly dono: string;

  readonly acl: string;
  readonly aclPadrao: boolean;
  readonly anonExecuta: boolean;
  readonly authenticatedExecuta: boolean;
  readonly serviceRoleExecuta: boolean;
}

export interface Violacao {
  readonly fn: string;
  readonly regra: string;
  readonly detalhe: string;
}

const SEPARATOR = "";


export function provisionadorasDoCatalogo(): Provisionadora[] {
  const out = sql(`
    select p.oid::regprocedure::text
           || '${SEPARATOR}' || p.proname
           || '${SEPARATOR}' || p.pronargs::text
           || '${SEPARATOR}' || p.prosecdef::text
           || '${SEPARATOR}' || pg_get_userbyid(p.proowner)
           || '${SEPARATOR}' || coalesce(array_to_string(p.proacl, ' '), '')
           || '${SEPARATOR}' || (p.proacl is null)::text
           || '${SEPARATOR}' || has_function_privilege('anon', p.oid, 'EXECUTE')::text
           || '${SEPARATOR}' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text
           || '${SEPARATOR}' || has_function_privilege('service_role', p.oid, 'EXECUTE')::text
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname ~ '^fn_.+_provisionar$'
     order by 1;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((row) => {
      const c = row.split(SEPARATOR);
      return {
        assinatura: (c[0] ?? "").replace(/\s+/g, ""),
        nome: c[1] ?? "",
        qtdParametros: Number(c[2] ?? "0"),
        securityDefiner: c[3] === "true",
        dono: c[4] ?? "",
        acl: c[5] ?? "",
        aclPadrao: c[6] === "true",
        anonExecuta: c[7] === "true",
        authenticatedExecuta: c[8] === "true",
        serviceRoleExecuta: c[9] === "true",
      };
    });
}


export function corpoDaProvisionadora(name: string): string {
  return sql(`select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = '${name}';`);
}


export function relacoesDePublic(): string[] {
  return sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') order by 1;`)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

export function alvosDeEscritaNoCorpo(body: string): string[] {
  const ID = `"?([a-zA-Z_][a-zA-Z0-9_$]*)"?`;
  const PUB = `(?:"?public"?\\s*\\.\\s*)?`;
  const defaults: RegExp[] = [
    new RegExp(`\\binsert\\s+into\\s+(?:only\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\bupdate\\s+(?:only\\s+)?${PUB}${ID}\\s+set\\b`, "gi"),
    new RegExp(`\\bdelete\\s+from\\s+(?:only\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\btruncate\\s+(?:table\\s+)?(?:only\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\bcreate\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(
      `\\bcreate\\s+(?:unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?\\S+\\s+on\\s+(?:only\\s+)?${PUB}${ID}`,
      "gi",
    ),
    new RegExp(`\\b(?:create|drop)\\s+policy\\s+(?:if\\s+exists\\s+)?\\S+\\s+on\\s+${PUB}${ID}`, "gi"),
    new RegExp(`\\b(?:create|drop)\\s+(?:constraint\\s+)?trigger\\s+(?:if\\s+exists\\s+)?\\S+[\\s\\S]{0,160}?\\bon\\s+${PUB}${ID}`, "gi"),
    new RegExp(`\\b(?:grant|revoke)\\b[^;']{0,200}?\\bon\\s+(?:table\\s+)?${PUB}${ID}`, "gi"),
    new RegExp(`\\bcomment\\s+on\\s+table\\s+${PUB}${ID}`, "gi"),
  ];
  const found = new Set<string>();
  for (const p of defaults) {
    for (const m of body.matchAll(p)) {
      const name = (m[1] ?? "").toLowerCase();
      if (name !== "") found.add(name);
    }
  }
  return [...found].sort();
}

export function violacoesDaForma(
  p: Provisionadora,
  tablesOfModule: readonly string[] = [],
): Violacao[] {
  const v: Violacao[] = [];

  if (p.qtdParametros !== 0) {
    v.push({
      fn: p.assinatura,
      regra: "sem parâmetro",
      detalhe:
        `tem ${p.qtdParametros} parâmetro(s). ADR-0002 D4: "Não há nome de tabela, SQL ou ` +
        `organização vindo de quem chama; o efeito é fixo e conhecido". Parâmetro devolve a ` +
        `escolha do efeito a quem chama, e é isso que faz a definer virar DDL arbitrária.`,
    });
  }

  const entries = p.acl.split(/\s+/).filter((e) => e !== "");
  const grantees = entries.map((e) => e.split("=")[0] ?? "");
  const publicInAcl = grantees.some((g) => g === "");
  const allowed = new Set([p.dono, "service_role"]);
  const indevidos = grantees.filter((g) => g !== "" && !allowed.has(g));

  if (p.aclPadrao) {
    v.push({
      fn: p.assinatura,
      regra: "execute só de service_role",
      detalhe:
        "o ACL está no PADRÃO (proacl is null), que no Postgres significa EXECUTE para PUBLIC — " +
        "toda função em `public` NASCE assim. Acrescente `revoke execute on function … from " +
        "public, anon, authenticated;` E `grant execute on function … to service_role;`.",
    });
  }
  if (publicInAcl) {
    v.push({
      fn: p.assinatura,
      regra: "execute só de service_role",
      detalhe: `PUBLIC tem EXECUTE (entrada de grantee vazio no proacl: ${p.acl}).`,
    });
  }
  if (indevidos.length > 0) {
    v.push({
      fn: p.assinatura,
      regra: "execute só de service_role",
      detalhe: `papéis além de service_role com EXECUTE: ${indevidos.join(", ")} (proacl: ${p.acl}).`,
    });
  }
  if (p.anonExecuta) {
    v.push({
      fn: p.assinatura,
      regra: "execute só de service_role",
      detalhe:
        "`anon` EXECUTA (privilégio efetivo). É a anon key, que vai para o browser: uma " +
        "provisionadora alcançável por ela é DDL pública pelo PostgREST.",
    });
  }
  if (p.authenticatedExecuta) {
    v.push({
      fn: p.assinatura,
      regra: "execute só de service_role",
      detalhe: "`authenticated` EXECUTA (privilégio efetivo): qualquer usuário logado cria tabela.",
    });
  }


  if (!p.serviceRoleExecuta) {
    v.push({
      fn: p.assinatura,
      regra: "service_role PRECISA executar",
      detalhe:
        "`service_role` NÃO executa: é ele quem instala o módulo (ADR D3). Revogar de todos " +
        "deixa as três regras acima verdes e o módulo impossível de instalar.",
    });
  }

  const ofModule = new Set(tablesOfModule.map((t) => t.toLowerCase()));
  const core = new Set(relacoesDePublic().map((t) => t.toLowerCase()));
  const ofOut = alvosDeEscritaNoCorpo(corpoDaProvisionadora(p.nome)).filter(
    (t) => core.has(t) && !ofModule.has(t),
  );
  if (ofOut.length > 0) {
    v.push({
      fn: p.assinatura,
      regra: "corpo não escreve fora do módulo",
      detalhe:
        `escreve/altera tabela que já existe sem o módulo: ${ofOut.join(", ")}. ` +
        `O corpo de uma provisionadora é o schema DELA (ADR D2) — chave estrangeira para o ` +
        `núcleo é esperada, mexer no núcleo não é.`,
    });
  }

  return v;
}

export interface MoldeOpcoes {

  readonly modulo: string;

  readonly tabelas: readonly string[];
  readonly protecaoPropria?: readonly string[];
}

interface StateOfTable {
  readonly tabela: string;
  readonly rls: boolean;
  readonly anon: boolean;
  readonly isolamento: boolean;
  readonly travasDeSuporte: number;
}

function stateOf(tables: readonly string[]): StateOfTable[] {
  if (tables.length === 0) return [];
  const list = tables.map((t) => `'${t}'`).join(",");
  return sql(`
    select c.relname
        || E'\t' || c.relrowsecurity::text
        || E'\t' || (has_table_privilege('anon', c.oid, 'select')
                     or has_table_privilege('anon', c.oid, 'insert')
                     or has_table_privilege('anon', c.oid, 'update')
                     or has_table_privilege('anon', c.oid, 'delete'))::text
        || E'\t' || exists(select 1 from pg_policy p
                            where p.polrelid = c.oid
                              and p.polname = 'tenant_isolation_' || c.relname || '_all')::text
        || E'\t' || (select count(*) from pg_policy p
                      where p.polrelid = c.oid and p.polname like 'support\\_write\\_%')::text
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname in (${list})
     order by 1;
  `)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((row) => {
      const [table, rls, anon, iso, travas] = row.split("\t");
      return {
        tabela: table ?? "",
        rls: rls === "true",
        anon: anon === "true",
        isolamento: iso === "true",
        travasDeSuporte: Number(travas ?? "0"),
      };
    });
}


function impressionOfCore(deleteValue: readonly string[]): string {
  const outside =
    deleteValue.length > 0 ? `and c.relname not in (${deleteValue.map((t) => `'${t}'`).join(",")})` : "";
  return sql(`
    select string_agg(linha, E'\n' order by linha) from (
      select 'T|' || c.relname || '|' || c.relrowsecurity::text
             || '|' || coalesce(array_to_string(c.relacl, ' '), '')
             || '|' || coalesce((select string_agg(p.polname, ',' order by p.polname)
                                   from pg_policy p where p.polrelid = c.oid), '') as linha
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' ${outside}
      union all
      select 'C|' || c.relname || '|' || a.attname || '|' || format_type(a.atttypid, a.atttypmod)
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
       where n.nspname = 'public' and c.relkind = 'r' ${outside}
    ) s;
  `);
}

export function moldeDeProvisionadora(options: MoldeOpcoes): void {
  const name = `fn_${options.modulo}_provisionar`;
  const own = new Set((options.protecaoPropria ?? []).map((t) => t.toLowerCase()));

  describe(`module provisioner ${options.modulo}`, () => {
    it("exists, it is SECURITY DEFINER and the catalog sees it", () => {
      const foundLocal = provisionadorasDoCatalogo().find((p) => p.nome === name);
      expect(
        foundLocal,
        `public.${name}() não existe. A ADR-0002 (D2) põe o schema do módulo no corpo dela; ` +
          `a migration cria a FUNÇÃO, não as tabelas.`,
      ).toBeDefined();
      expect(
        foundLocal?.securityDefiner,
        `${name} não é SECURITY DEFINER — quem instala o módulo é o service_role, que não é ` +
          `dono das tabelas e não consegue criar nenhuma sem a definer.`,
      ).toBe(true);
    });

    it("respects the three form rules of D4", () => {
      const p = provisionadorasDoCatalogo().find((x) => x.nome === name);
      if (p === undefined) throw new Error(`${name} não existe — ver o caso acima`);
      expect(violacoesDaForma(p, options.tabelas)).toEqual([]);
    });

    it("provisioning creates exactly the declared tables, and the core is untouched", () => {
      const beforeOfCore = impressionOfCore(options.tabelas);
      const existedBefore = stateOf(options.tabelas).map((e) => e.tabela);
      expect(
        existedBefore,
        `as tabelas de ${options.modulo} já existem antes de provisionar — o molde precisa de um ` +
          `banco SEM o módulo instalado (o setupFile dá um por arquivo). Alguém as pôs no baseline?`,
      ).toEqual([]);

      sql(`select public.${name}();`);

      const after = stateOf(options.tabelas);
      expect(
        after.map((e) => e.tabela).sort(),
        "provisionar não criou exatamente as tabelas declaradas",
      ).toEqual([...options.tabelas].map((t) => t.toLowerCase()).sort());

      expect(
        impressionOfCore(options.tabelas),
        "o núcleo mudou depois de provisionar — coluna, policy, ACL ou RLS de tabela que não é " +
          "do módulo. É a regra 3 da D4 medida pelo EFEITO, não pelo texto do corpo.",
      ).toEqual(beforeOfCore);
    });

    it("every provisioned table is born protected", () => {
      sql(`select public.${name}();`);
      const desprotegidas = stateOf(options.tabelas).filter((e) => {
        if (!e.rls || e.anon) return true;
        if (own.has(e.tabela)) return false;
        return !e.isolamento || e.travasDeSuporte !== 3;
      });
      expect(
        desprotegidas,
        "tabela provisionada sem a proteção que toda tabela de organização tem. A provisionadora " +
          "termina chamando `public.fn_proteger_modulo_provisionado()` na MESMA transação " +
          "(ADR-0002 D5, migration 0325) — sem isso a tabela nasce com `anon` podendo ler tudo.",
      ).toEqual([]);
    });

    it("Provisioning again doesn't change anything (idempotence)", () => {
      sql(`select public.${name}();`);
      const before = impressionOfCore([]);
      sql(`select public.${name}();`);
      expect(
        impressionOfCore([]),
        "a segunda chamada mudou o catálogo. O apêndice do baseline e a cadeia de migrations " +
          "chamam a provisionadora a cada atualização (ADR-0002 D6): ela tem que convergir.",
      ).toEqual(before);
    });
  });
}
