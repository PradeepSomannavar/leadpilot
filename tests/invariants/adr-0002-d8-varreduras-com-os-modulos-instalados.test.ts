import { existsSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { countAs, GOV_AGENT_A, GOV_ORG, sql } from "./gov-helpers";
import { provisionadorasDoCatalogo, relacoesDePublic } from "./molde-de-provisionadora";



function rows(query: string): string[] {
  return sql(query)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

function boolean(result: string): boolean {
  const t = result.trim().toLowerCase();
  return t === "t" || t === "true";
}


function attemptOperation(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const error = e as { stderr?: string; message?: string };
    return `${error.stderr ?? ""}${error.message ?? ""}`;
  }
}


function relacoes(): string[] {
  return relacoesDePublic();
}


function signaturesOfFunctions(): string[] {
  return rows(`
    select p.oid::regprocedure::text
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
     order by 1;
  `);
}


interface Provisioning {
  readonly modulo: string;
  readonly tabelas: string[];
  readonly funcoes: string[];
}


function runProvisionadora(name: string): Provisioning {
  const tablesBefore = new Set(relacoes());
  const functionsBefore = new Set(signaturesOfFunctions());
  sql(`select public.${name}();`);
  return {
    modulo: name.replace(/^fn_/, "").replace(/_provisionar$/, ""),
    tabelas: relacoes().filter((t) => !tablesBefore.has(t)),
    funcoes: signaturesOfFunctions().filter((f) => !functionsBefore.has(f)),
  };
}

function provisionProbe(module: string, body: string): Provisioning {
  const name = `fn_${module}_provisionar`;
  sql(`
    create or replace function public.${name}()
    returns void language plpgsql security definer set search_path = public
    as $prov$ ${body} $prov$;
    revoke execute on function public.${name}() from public, anon, authenticated;
    grant execute on function public.${name}() to service_role;
  `);
  return runProvisionadora(name);
}



let PROVISIONAMENTOS: Provisioning[] = [];
let TABLES_OF_MODULE: string[] = [];

beforeAll(() => {
  PROVISIONAMENTOS = provisionadorasDoCatalogo().map((p) => runProvisionadora(p.nome));
  TABLES_OF_MODULE = PROVISIONAMENTOS.flatMap((p) => p.tabelas);
});

const PROOF_OF_MODULE: Record<string, { readonly arquivo: string; readonly razao: string }> = {
  email_cadences: {
    arquivo: "tests/invariants/cadencias-consentimento-isolamento.test.ts",
    razao:
      "JWT real com claims de dois tenants: a sequência tem linha semeada na organização A, " +
      "a sessão de A lê exatamente essa linha e a de B lê zero. O teste exige contagem " +
      "positiva antes da recusa, para não aceitar isolamento por ausência de fixture.",
  },
  email_cadence_enrollments: {
    arquivo: "tests/invariants/cadencias-consentimento-isolamento.test.ts",
    razao:
      "Inscrição real da organização A: countAs com JWT de A confirma leitura positiva e " +
      "JWT de B retorna zero; abertura com a organização errada também retorna false sem " +
      "alterar a inscrição. A prova roda nas mesmas tabelas provisionadas do módulo.",
  },
  email_cadence_events: {
    arquivo: "tests/invariants/cadencias-consentimento-isolamento.test.ts",
    razao:
      "Eventos reais gerados pela RPC de abertura consentida: contagem positiva pelo dono " +
      "do tenant e zero por JWT da organização vizinha, incluindo a tabela de atividade que " +
      "guarda metadata. Não é apenas conferência do nome da policy no catálogo.",
  },
  email_cadence_suppressions: {
    arquivo: "tests/invariants/cadencias-descadastro-e-visibilidade.test.ts",
    razao:
      "Tabela só do servidor: o teste confere RLS ligada e nenhum privilégio de anon nem de " +
      "authenticated, e prova pela função real que a supressão sobrevive ao negócio, à " +
      "cadência e ao contato apagados, à troca de e-mail e à fusão, recusando a reinscrição.",
  },
  email_cadence_recipients: {
    arquivo: "tests/invariants/cadencias-descadastro-e-visibilidade.test.ts",
    razao:
      "Tabela só do servidor: o teste confere RLS ligada e nenhum privilégio de anon nem de " +
      "authenticated, e prova pela reserva real que o destinatário sobrevive ao negócio apagado " +
      "e que o link resolve por ele.",
  },
  honorarios_contratos: {
    arquivo: "tests/invariants/honorarios-rls-por-operacao.test.ts",
    razao:
      "JWT real (`set role authenticated` + claims): viewer e agent não criam, não editam e não " +
      "apagam contrato nem parcela; manager escreve (controle positivo); parcela paga é " +
      "imutável pela sessão; e parcela não pendura em contrato de OUTRA organização (recusa " +
      "cross-org na própria FK). A leitura cross-org por contagem é medida neste arquivo.",
  },
  honorarios_parcelas: {
    arquivo: "tests/invariants/honorarios-rls-por-operacao.test.ts",
    razao:
      "Mesmo arquivo: `writeCountAs` com JWT para viewer/agent/manager nas quatro operações, " +
      "imutabilidade da parcela paga (status e financial_entry_id não mudam sem o caixa) e a " +
      "recusa de FK cross-org. A leitura cross-org por contagem é medida neste arquivo.",
  },
  calendar_waitlist: {
    arquivo: "tests/invariants/lista-de-espera-encaixe.test.ts",
    razao:
      "JWT real: a organização lê só a própria fila, a sessão não grava (42501) e o gatilho de " +
      "vínculos recusa contato, tipo, profissional e compromisso de outra organização mesmo " +
      "na escrita do servidor.",
  },
  sales: {
    arquivo: "tests/invariants/rls-isolation.test.ts",
    razao:
      "Leitura cross-org por contagem com linha REAL de comanda semeada (insert em " +
      "`public.sales` naquele seed) e percorrida na lista org-scoped: membro da organização B " +
      "vê zero linhas da organização A. Vazar entrega preço praticado E carteira de clientes. " +
      "O eixo de ESCRITA (manager/agent, 0350-0351) é medido à parte e não entra nesta lista.",
  },
  sale_items: {
    arquivo: "tests/invariants/rls-isolation.test.ts",
    razao:
      "Mesmo seed: o item nasce da venda semeada (`select id into v_sale ... insert into " +
      "`public.sale_items`) e cai na mesma contagem cross-org — vizinho vê zero. Sem a linha do " +
      "vizinho a contagem seria 0 = 0 por ausência de dado, e é por isso que a semente existe.",
  },
  commission_rules: {
    arquivo: "tests/invariants/rls-isolation.test.ts",
    razao:
      "Regra de comissão semeada por organização (`insert into public.commission_rules`) na " +
      "mesma lista de leitura org-scoped: o vizinho conta zero regras. Vazar entrega a " +
      "política de remuneração do atendente — o parâmetro comercial mais sensível da casa.",
  },
  commissions: {
    arquivo: "tests/invariants/rls-isolation.test.ts",
    razao:
      "Comissão apurada semeada por organização (`insert into public.commissions`) e contada " +
      "cross-org no mesmo laço: vizinho vê zero. Cada linha é quanto uma pessoa levou de um " +
      "cliente que não é da organização dele — dado comercial e pessoal ao mesmo tempo.",
  },
  loyalty_ledger: {
    arquivo: "tests/invariants/rls-isolation.test.ts",
    razao:
      "Extrato de pontos semeado por organização (`insert into public.loyalty_ledger`) na " +
      "lista org-scoped: vizinho vê zero movimentações. A leitura é medida aqui; a decisão de " +
      "NÃO redigir (razão `manter` do #1504) mora no redact-unificado, e é outra régua.",
  },
  ouvidoria_manifestacoes: {
    arquivo: "tests/invariants/ouvidoria-registro-privado.test.ts",
    razao:
      "JWT real (`set role authenticated` + claims): admin lê a manifestação da própria " +
      "organização e zero do vizinho nos dois sentidos; agent e viewer da MESMA organização " +
      "leem zero; authenticated e anon sem insert/update/delete (escrita só pelo service_role); " +
      "protocolo único POR organização e forma fechada cobrada por CHECK.",
  },
};



interface StateRls {
  readonly tabela: string;
  readonly rlsLigada: boolean;
  readonly anonAlcanca: boolean;
}

function inventoryRls(): StateRls[] {
  const out = sql(`
    select c.relname
           || E'\\t' || c.relrowsecurity::text
           || E'\\t' || (has_table_privilege('anon', c.oid, 'select')
                        or has_table_privilege('anon', c.oid, 'insert')
                        or has_table_privilege('anon', c.oid, 'update')
                        or has_table_privilege('anon', c.oid, 'delete'))::text
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
                         and a.attname = 'organization_id' and a.attnum > 0
     where n.nspname = 'public' and c.relkind = 'r'
     order by 1;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((row) => {
      const [table, rls, anon] = row.split("\t");
      return {
        tabela: (table ?? "").trim(),
        rlsLigada: (rls ?? "").trim() === "true",
        anonAlcanca: (anon ?? "").trim() === "true",
      };
    });
}


function withOrganizationId(tables: readonly string[]): string[] {
  if (tables.length === 0) return [];
  const list = tables.map((t) => `'${t}'`).join(",");
  return rows(`
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
                         and a.attname = 'organization_id' and a.attnum > 0
     where n.nspname = 'public' and c.relkind = 'r' and c.relname in (${list})
     order by 1;
  `);
}

interface ViolationRls {
  readonly tabela: string;
  readonly motivo: string;
}


function violationsOfRls(tables: readonly string[]): ViolationRls[] {
  const byName = new Map(inventoryRls().map((t) => [t.tabela, t]));
  const v: ViolationRls[] = [];
  for (const table of withOrganizationId(tables)) {
    const state = byName.get(table);
    if (state === undefined) {
      v.push({ tabela: table, motivo: "com organization_id mas FORA do inventário da varredura" });
      continue;
    }
    if (!state.rlsLigada) v.push({ tabela: table, motivo: "row level security DESLIGADA" });
    if (state.anonAlcanca) v.push({ tabela: table, motivo: "anon alcança a tabela (privilégio de leitura/escrita)" });
  }
  return v;
}


function violationsOfProof(tables: readonly string[]): string[] {
  return withOrganizationId(tables).filter((table) => {
    const proof = PROOF_OF_MODULE[table];
    if (proof === undefined) return true;
    return proof.razao.trim().length < 40 || !existsSync(proof.arquivo);
  });
}



interface Definer {
  readonly assinatura: string;
  readonly anon: boolean;
  readonly authenticated: boolean;
}

function inventoryDefiner(): Definer[] {
  const out = sql(`
    select p.oid::regprocedure::text
           || E'\\t' || has_function_privilege('anon', p.oid, 'EXECUTE')::text
           || E'\\t' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
     order by 1;
  `);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((row) => {
      const [signature, anon, auth] = row.split("\t");
      return {
        assinatura: (signature ?? "").replace(/\s+/g, ""),
        anon: anon === "true",
        authenticated: auth === "true",
      };
    });
}

function functionsNewExpostas(signatures: readonly string[]): { assinatura: string; motivo: string }[] {
  const v: { assinatura: string; motivo: string }[] = [];
  for (const signature of signatures) {
    const anon = boolean(sql(`select has_function_privilege('anon', '${signature}'::regprocedure, 'EXECUTE');`));
    const auth = boolean(sql(`select has_function_privilege('authenticated', '${signature}'::regprocedure, 'EXECUTE');`));
    if (anon) v.push({ assinatura: signature, motivo: "anon EXECUTA" });
    if (auth) v.push({ assinatura: signature, motivo: "authenticated EXECUTA" });
  }
  return v;
}




const PADRAO_PII =
  "(^|_)(name|full_name|phone|whatsapp|email|address|street|cpf|cnpj|birth|notes|note|body|content|title|subject)($|_)";


function tablesWithDadoOfPerson(): string[] {
  return rows(`
    with fk as (
      select c.conrelid::regclass::text t
        from pg_constraint c
       where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass
    ),
    pii as (
      select table_name t
        from information_schema.columns
       where table_schema = 'public'
         and column_name ~ '${PADRAO_PII}'
         and column_name !~ '_hash$'
       group by table_name
    )
    select fk.t from fk join pii on pii.t = fk.t order by 1;
  `);
}


function tablesInCascata(): string[] {
  return rows(`
    select distinct m[1]
      from pg_proc p,
           lateral regexp_matches(
             pg_get_functiondef(p.oid),
             '(?:update|delete from)\\s+(?:public\\.)?"?([a-z_]+)"?', 'gi') m
     where p.proname = 'fn_lgpd_cascade_redact_contact'
       and p.pronamespace = 'public'::regnamespace
     order by 1;
  `);
}


function declarada(module: string, table: string): boolean {
  return boolean(
    sql(
      `select exists(select 1 from public.modulo_secoes_lgpd
                      where modulo = '${module}' and tabela = '${table}')::text;`,
    ),
  );
}


function authorizesByAllowlist(allowlist: Record<string, string>, key: string): boolean {
  const reason = allowlist[key];
  return typeof reason === "string" && reason.trim().length >= 60;
}

function violationsLgpd(
  p: { readonly modulo: string; readonly tabelas: readonly string[] },
  allowlist: Record<string, string> = {},
): string[] {
  const cobertas = new Set(tablesInCascata());
  const scope = tablesWithDadoOfPerson();
  return p.tabelas.filter(
    (table) =>
      scope.includes(table) &&
      !cobertas.has(table) &&
      !declarada(p.modulo, table) &&
      !authorizesByAllowlist(allowlist, `${p.modulo}.${table}`),
  );
}




const CORPORLSWITHOUTPROTECAO = `
begin
  create table if not exists public.sonda_rls_sem_protecao (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    nota_tecnica text
  );
end`;


const BODY_ONLY_TABLE = `
begin
  create table if not exists public.sonda_definer_ok (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade
  );
  perform public.fn_proteger_modulo_provisionado();
end`;


const BODY_WITH_FUNCTION_EXPOSTA = `
begin
  create table if not exists public.sonda_definer_ruim (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade
  );
  perform public.fn_proteger_modulo_provisionado();
  create or replace function public.fn_sonda_aberta()
  returns void language plpgsql security definer set search_path = public
  as $f$ begin perform 1; end $f$;
end`;

const BODY_WITH_FUNCTION_REVOKED_ONLY_OF_ANON = `
begin
  create or replace function public.fn_sonda_meio_fechada()
  returns void language plpgsql security definer set search_path = public
  as $f$ begin perform 1; end $f$;
  revoke execute on function public.fn_sonda_meio_fechada() from public, anon;
end`;


const BODY_WITH_DADO_OF_PERSON = `
begin
  create table if not exists public.sonda_lgpd_titulo (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    contact_id uuid references public.contacts(id) on delete cascade,
    title text
  );
  perform public.fn_proteger_modulo_provisionado();
end`;

function cleanSondas(): void {
  sql(`
    do $limpa$
    declare f record;
    begin
      for f in select p.oid::regprocedure as assinatura
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname like 'fn\\_sonda%\\_provisionar'
      loop
        execute format('drop function if exists %s cascade', f.assinatura);
      end loop;
    end $limpa$;
    drop function if exists public.fn_sonda_aberta();
    drop function if exists public.fn_sonda_meio_fechada();
    drop table if exists public.sonda_rls_sem_protecao cascade;
    drop table if exists public.sonda_definer_ok cascade;
    drop table if exists public.sonda_definer_ruim cascade;
    drop table if exists public.sonda_lgpd_titulo cascade;
    delete from public.modulo_secoes_lgpd where modulo like 'sonda%';
  `);
}



describe("D8 — RLS, security definer and LGPD cascade scans with modules installed", () => {
  afterEach(cleanSondas);

  it("CONTROL: the catalog modules were actually provisioned — without this all the green below is empty", () => {
    const catalogadas = provisionadorasDoCatalogo();
    expect(catalogadas.length, "a varredura de provisionadoras não enxergou nenhuma").toBeGreaterThanOrEqual(1);
    expect(
      catalogadas.some((p) => p.nome === "fn_honorarios_provisionar"),
      "fn_honorarios_provisionar sumiu do catálogo",
    ).toBe(true);

    expect(TABLES_OF_MODULE).toContain("honorarios_contratos");
    expect(TABLES_OF_MODULE).toContain("honorarios_parcelas");


    expect(inventoryRls().length, "inventário de RLS vazio").toBeGreaterThanOrEqual(90);
    expect(inventoryDefiner().length, "inventário de definer vazio").toBeGreaterThanOrEqual(20);
    expect(tablesWithDadoOfPerson(), "o escopo da cascata não enxergou contacts").toContain("contacts");
    expect(tablesInCascata(), "a cascata não foi lida do banco").toContain("contacts");
  });

  describe("RLS", () => {
    it("every module table with organization_id is in inventory, with RLS on and anon off", () => {
      const withOrg = withOrganizationId(TABLES_OF_MODULE);
      expect(withOrg).toContain("honorarios_contratos");
      expect(withOrg).toContain("honorarios_parcelas");

      const inventory = new Set(inventoryRls().map((t) => t.tabela));
      const outside = withOrg.filter((t) => !inventory.has(t));
      expect(
        outside,
        "tabela de módulo com organization_id e FORA do inventário da varredura — a alínea " +
          "da D8 é exatamente isto: tabela provisionada que o scan não vê",
      ).toEqual([]);

      expect(violationsOfRls(TABLES_OF_MODULE)).toEqual([]);
    });

    it("the brother's 'RLS on' ruler remains green from end to end with the module installed", () => {


      const withoutRls = inventoryRls()
        .filter((t) => !t.rlsLigada)
        .map((t) => t.tabela);
      expect(
        withoutRls,
        "Tabela com `organization_id` e SEM RLS — com o módulo instalado, a régua do irmão " +
          "reprova aqui o que em banco sem módulo ela nem vê",
      ).toEqual([]);
    });

    it("every tenant-aware module table declares WHERE the behavioral proof is — and the file exists", () => {
      const withOrg = withOrganizationId(TABLES_OF_MODULE);
      const withoutProof = violationsOfProof(TABLES_OF_MODULE);
      expect(
        withoutProof,
        "Tabela de módulo com `organization_id` sem prova comportamental declarada em " +
          "PROVA_DE_MODULO (ou apontando arquivo que não existe). O caminho é declarar aqui " +
          "com o arquivo que prova, ou provar em novo invariante.",
      ).toEqual([]);
      expect(withOrg.length, "a lista de prova está vazia — nada estaria sendo cobrado").toBeGreaterThanOrEqual(2);


      const orfas = Object.keys(PROOF_OF_MODULE).filter((t) => !withOrg.includes(t));
      expect(
        orfas,
        "PROVA_DE_MODULO aponta tabela que esta provisão não criou — remova a entrada",
      ).toEqual([]);
    });

    it("behavioral: member of organization A reads zero rows from organization B in every module table", () => {


      sql(`
        insert into public.organizations (id, slug, legal_name, display_name)
          values ('7a5f0011-9999-4000-8000-0000000000b1', 'd8-varreduras-b', 'D8 Varreduras B', 'D8 Var B')
          on conflict (id) do nothing;
        insert into public.honorarios_contratos (id, organization_id, modelo, valor_fixo_cents)
          values ('7a5f0011-9999-4000-8000-0000000000c1', '7a5f0011-9999-4000-8000-0000000000b1', 'fixo', 100000)
          on conflict do nothing;
        insert into public.honorarios_parcelas
            (id, organization_id, contrato_id, numero, vencimento, valor_cents, status)
          values ('7a5f0011-9999-4000-8000-0000000000c2', '7a5f0011-9999-4000-8000-0000000000b1',
                  '7a5f0011-9999-4000-8000-0000000000c1', 1, '2026-10-01', 100000, 'pendente')
          on conflict do nothing;
      `);
      expect(
        Number(sql(`select count(*) from public.honorarios_contratos
                     where organization_id = '7a5f0011-9999-4000-8000-0000000000b1';`)),
        "o seed da organização vizinha não plantou linha — o caso abaixo seria 0 = 0 por acaso",
      ).toBe(1);

      const withOrg = withOrganizationId(TABLES_OF_MODULE);
      expect(withOrg.length).toBeGreaterThanOrEqual(2);
      for (const table of withOrg) {
        const canRead = boolean(sql(`select has_table_privilege('authenticated', 'public.${table}', 'select');`));
        if (canRead) {
          const expected = Number(
            sql(`select count(*) from public.${table} where organization_id = '${GOV_ORG}';`),
          );
          expect(
            countAs(GOV_AGENT_A, `select count(*) from public.${table}`),
            `${table}: o membro da organização A não leu exatamente as linhas da própria ` +
              `organização — vizinho atravessando a RLS da tabela provisionada`,
          ).toBe(expected);
        } else {

          expect(
            attemptOperation(`
              set role authenticated;
              select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}"}', false);
              select count(*) from public.${table};
            `),
            `${table}: authenticated LEU tabela que deveria estar fechada`,
          ).toMatch(/permission denied/i);
        }
      }
    });

    it("SABOTAGE: provisioner that does not connect to RLS is noted 1/1, and leaves the behavioral test 1/1", () => {
      const p = provisionProbe("sondartls", CORPORLSWITHOUTPROTECAO);
      expect(p.tabelas).toEqual(["sonda_rls_sem_protecao"]);

      const violations = violationsOfRls(p.tabelas);
      const ofProbe = violations.filter((v) => v.tabela === "sonda_rls_sem_protecao");
      expect(
        ofProbe.map((v) => v.motivo).join(" + "),
        `a varredura de RLS anotou ${ofProbe.length} de 2 previstas (RLS desligada + anon com ` +
          `privilégio) para a tabela da sonda`,
      ).toBe("row level security DESLIGADA + anon alcança a tabela (privilégio de leitura/escrita)");

      expect(violationsOfRls(TABLES_OF_MODULE)).toEqual([]);

      expect(
        violationsOfProof(p.tabelas),
        "tabela de módulo nova sem prova comportamental não foi anotada (1/1 previsto)",
      ).toEqual(["sonda_rls_sem_protecao"]);
    });
  });

  describe("security definer", () => {
    it("with the module installed, no public definer is executable by anon", () => {

      const expostas = inventoryDefiner()
        .filter((f) => f.anon)
        .map((f) => f.assinatura);
      expect(
        expostas,
        "SECURITY DEFINER executável pela anon key com o módulo instalado",
      ).toEqual([]);

      expect(inventoryDefiner().map((f) => f.assinatura)).toContain("fn_honorarios_provisionar()");
    });

    it("with the module installed, no function that the catalog provisioner created is executable by anon or authenticated", () => {
      expect(
        functionsNewExpostas(PROVISIONAMENTOS.flatMap((p) => p.funcoes)),
        "função criada no provisionar ficou executável por anon ou authenticated — revogue de " +
          "public, anon E authenticated; só service_role instala e opera módulo (D4)",
      ).toEqual([]);
    });

    it("CONTROL: provisioner that only creates a table leaves no function for scanning", () => {
      const p = provisionProbe("sondaok", BODY_ONLY_TABLE);
      expect(p.funcoes, "a provisionadora de controle criou função — o corpo não era o declarado").toEqual([]);
      expect(functionsNewExpostas(p.funcoes)).toEqual([]);
    });

    it("SABOTAGE: the function that the provisioner creates is exposed — and without provisioning it does not exist", () => {


      expect(
        sql(`select (to_regprocedure('public.fn_sonda_aberta()') is null)::text;`),
        "fn_sonda_aberta() já existia antes de provisionar — a sonda não mede o alvo",
      ).toBe("true");

      const p = provisionProbe("sondaruim", BODY_WITH_FUNCTION_EXPOSTA);
      expect(p.funcoes, "a sonda não criou a função — o corpo não era o declarado").toEqual([
        "fn_sonda_aberta()",
      ]);

      const expostas = functionsNewExpostas(p.funcoes);
      expect(
        [...new Set(expostas.map((e) => e.assinatura))],
        "a função nova exposta não foi anotada (1/1 previsto)",
      ).toEqual(["fn_sonda_aberta()"]);
      const reasons = expostas.map((e) => e.motivo).sort().join(" + ");
      expect(
        reasons,
        "a função nasceu com grant do `alter default privileges` do baseline — as DUAS origens " +
          "da D4, e as duas têm de aparecer aqui",
      ).toBe("anon EXECUTA + authenticated EXECUTA");
    });

    it("SABOTAGE: the function revoked only from public and anon passes the anon rule and fails 1/1 in the module rule", () => {
      const p = provisionProbe("sondameia", BODY_WITH_FUNCTION_REVOKED_ONLY_OF_ANON);
      expect(p.funcoes, "a sonda não criou a função — o corpo não era o declarado").toEqual([
        "fn_sonda_meio_fechada()",
      ]);


      expect(
        inventoryDefiner()
          .filter((f) => f.anon)
          .map((f) => f.assinatura),
      ).not.toContain("fn_sonda_meio_fechada()");

      expect(
        functionsNewExpostas(p.funcoes),
        "a definer que ficou com o EXECUTE de authenticated não foi anotada (1/1 previsto)",
      ).toEqual([{ assinatura: "fn_sonda_meio_fechada()", motivo: "authenticated EXECUTA" }]);
    });
  });

  describe("cascata de LGPD", () => {
    it("With the module installed, the Brother scope achieves what it has to achieve and the actual assembly is covered", () => {

      expect(tablesWithDadoOfPerson()).toContain("contacts");
      expect(tablesInCascata()).toContain("contacts");

      const scopeOfModule = tablesWithDadoOfPerson().filter((t) => TABLES_OF_MODULE.includes(t));
      expect(
        scopeOfModule,
        "o escopo de módulos deve conter somente sales e email_cadence_enrollments; " +
          "qualquer outra tabela exige decisão explícita e prova de cobertura",
      ).toEqual(["email_cadence_enrollments", "sales"]);
      expect(
        declarada("financeiro", "sales"),
        "`sales` está no escopo do irmão mas a seção `financeiro/sales` não está declarada em " +
          "`modulo_secoes_lgpd` — a D8 manda a cobertura ser SQL dinâmico declarado, não passo " +
          "nomeado no corpo da cascata",
      ).toBe(true);

      for (const table of ["email_cadence_enrollments", "email_cadence_events"]) {
        expect(
          declarada("cadencias", table),
          `a seção cadencias/${table} deve existir para a cascata dinâmica alcançar o módulo`,
        ).toBe(true);
      }

      const violations = PROVISIONAMENTOS.flatMap((p) => violationsLgpd(p));
      expect(
        violations,
        "tabela de módulo no escopo da cascata e fora de toda cobertura (corpo da cascata, " +
          "seção declarada em modulo_secoes_lgpd, ou allowlist com motivo)",
      ).toEqual([]);
    });

    it("SABOTAGE: module table in scope WITHOUT section declared fail 1/1 — declared, passes — withdrawn, fails again", () => {
      const p = provisionProbe("sondalgpd", BODY_WITH_DADO_OF_PERSON);
      expect(p.tabelas).toEqual(["sonda_lgpd_titulo"]);
      expect(
        tablesWithDadoOfPerson(),
        "a sonda não caiu no escopo do irmão (FK para contacts × coluna de dado pessoal)",
      ).toContain("sonda_lgpd_titulo");


      expect(
        violationsLgpd(p),
        "tabela de módulo com dado de pessoa e sem seção declarada passou (1/1 previsto)",
      ).toEqual(["sonda_lgpd_titulo"]);


      sql(`
        insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
        values ('sondalgpd', 'sonda_lgpd_titulo',
                'organization_id = $1 and contact_id = $2',
                '{title}'::text[], '{}'::text[]);
      `);
      expect(violationsLgpd(p), "seção declarada continuou reprovando").toEqual([]);



      sql(`delete from public.modulo_secoes_lgpd where modulo = 'sondalgpd';`);
      expect(
        violationsLgpd(p),
        "retirar a declaração não devolveu a violação — a varredura parou de ler " +
          "modulo_secoes_lgpd",
      ).toEqual(["sonda_lgpd_titulo"]);
    });

    it("the declared section is the one that the anonymization actually writes (scan and engine in the same database)", () => {
      const p = provisionProbe("sondalgpd", BODY_WITH_DADO_OF_PERSON);
      sql(`
        insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
        values ('sondalgpd', 'sonda_lgpd_titulo',
                'organization_id = $1 and contact_id = $2',
                '{title}'::text[], '{}'::text[]);
        insert into auth.users (id, email)
          values ('7a5f0011-7777-4000-8000-000000000001', 'd8-varreduras@invariant.test')
          on conflict (id) do nothing;
        insert into public.organizations (id, slug, legal_name, display_name)
          values ('7a5f0011-6666-4000-8000-000000000001', 'd8-varreduras', 'D8 Varreduras', 'D8 Var')
          on conflict (id) do nothing;
        insert into public.contacts (id, organization_id, name)
          values ('7a5f0011-5555-4000-8000-000000000001', '7a5f0011-6666-4000-8000-000000000001', 'Vera Varredura')
          on conflict do nothing;
        insert into public.sonda_lgpd_titulo (organization_id, contact_id, title)
          values ('7a5f0011-6666-4000-8000-000000000001',
                  '7a5f0011-5555-4000-8000-000000000001', 'Assunto escrito sobre Vera');
      `);


      expect(
        sql(`select title from public.sonda_lgpd_titulo
              where contact_id = '7a5f0011-5555-4000-8000-000000000001';`),
      ).toBe("Assunto escrito sobre Vera");

      expect(
        violationsLgpd(p),
        "com a seção declarada o scan ainda reprova a tabela que o mecanismo alcança",
      ).toEqual([]);

      sql(`select public.fn_lgpd_cascade_redact_contact(
            '7a5f0011-6666-4000-8000-000000000001',
            '7a5f0011-5555-4000-8000-000000000001', gen_random_uuid());`);

      expect(
        sql(`select (title is null)::text from public.sonda_lgpd_titulo
              where contact_id = '7a5f0011-5555-4000-8000-000000000001';`),
        "a seção declarada não foi redigida pela anonimização — o scan diria coberto e a " +
          "pessoa ficaria legível, que é exatamente o modo de falha da LGPD",
      ).toBe("true");

      expect(
        Number(sql(`select count(*) from public.sonda_lgpd_titulo where title is not null;`)),
      ).toBe(0);
    });

    it("allowlist without reason does not authorize — with a written reason, authorizes (the house rule)", () => {
      const p = provisionProbe("sondalgpd", BODY_WITH_DADO_OF_PERSON);
      const key = "sondalgpd.sonda_lgpd_titulo";



      expect(violationsLgpd(p, { [key]: "deixa" })).toEqual(["sonda_lgpd_titulo"]);
      expect(violationsLgpd(p, {})).toEqual(["sonda_lgpd_titulo"]);


      expect(
        violationsLgpd(p, {
          [key]:
            "Tabela de auditoria do módulo sonda: guarda apenas o título técnico de uma ação " +
            "de manutenção e o id do contato; o texto da pessoa ficou vazio por construção e a " +
            "linha é apagada junto com o contrato no prazo de retenção.",
        }),
        "allowlist com motivo escrito e suficiente continuou reprovando",
      ).toEqual([]);
    });
  });
});
