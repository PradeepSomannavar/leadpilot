import { afterEach, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { provisionadorasDoCatalogo, relacoesDePublic } from "./molde-de-provisionadora";


interface Violation {
  readonly modulo: string;
  readonly tabela: string;

  readonly razoes: string[];

  readonly faltou: string;
}

const ALLOWLIST: Record<string, string> = {
  "cadencias.email_cadences":
    "Configuração compartilhada da sequência por organização, sem vínculo com contacts. " +
    "name nomeia a cadência, e configuracao/passos guardam modelos, não a execução " +
    "de um titular. Inscrições e eventos permanecem declarados na LGPD; anonimizar " +
    "um contato não deve apagar todas as sequências da organização.",
  "cadencias.email_cadence_suppressions":
    "Registro de que o endereço e o contato pediram para não receber cadências: organização, " +
    "hash do e-mail (sem o endereço em claro), ponteiro para o contato, origem e data. Fica FORA " +
    "da anonimização de propósito — apagá-lo devolveria o titular à fila de e-mail, o oposto do " +
    "pedido; o contato anonimizado já é recusado pelas funções, e apagar o contato só zera o ponteiro.",
  "cadencias.email_cadence_recipients":
    "Destinatário de cada envio: organização, hash do e-mail (sem o endereço em claro), ponteiro " +
    "para o contato e para a inscrição. Fica FORA da anonimização de propósito: é o que o link de " +
    "descadastro de um e-mail já entregue resolve, e o titular anonimizado ainda pode clicar nele.",
  "financeiro.commission_rules":
    "commission_rules não tem ligação nenhuma com a pessoa: guarda a regra de " +
    "comissão (tipo, evento, percentual, atendente/serviço) e a coluna `name` é o " +
    "rótulo da regra de negócio, não dado de contato. O que derruba a régua é o " +
    "regex achar a palavra `name`, não o dado — por isso a decisão é não " +
    "declarar seção: declarar faria a anonimização zerar TODAS as regras da " +
    "organização (a ligação seria organization_id, sem contato na tabela).",
  "financeiro.loyalty_ledger":
    "Decisão escrita do #1504 (razão `manter` de " +
    "lgpd-redact-unificado-alcanca-pelo-catalogo.test.ts): o extrato de pontos " +
    "fica FORA da anonimização porque o histórico de saldo tem de fechar — " +
    "quantidade, reason em vocabulário do programa e idempotency_key são dado " +
    "do programa de fidelidade, e a pessoa por trás já está anônima na cascata " +
    "(contact_id vira contato anonimizado, não contato legível).",
  "ouvidoria.ouvidoria_manifestacoes":
    "Decisão escrita no catálogo LGPD (#3611, fatia 1): a manifestação é o " +
    "documento da ouvidoria que a empresa tem de responder, e redigir o texto " +
    "apagaria a própria manifestação. A identificação do manifestante sai junto " +
    "com o contato: contact_id é on delete set null, então apagar/anonimizar a " +
    "pessoa desliga o vínculo e a linha continua legível só para administradores " +
    "(RLS da 9040). Não é seção declarada porque não há o que redigir.",
};

const PII_COLUMNS_RE =
  "\\m(name|nome|apelido|sobrenome|email|telefone|phone|celular|whatsapp|cpf|cnpj|rg|cep|endereco|address|nascimento|birthdate|documento)";

function tableRequiresRecordLGPD(table: string): { exige: boolean; razoes: string[] } {
  const reasons: string[] = [];

  const hasFkToContacts =
    sql(`select exists(
        select 1 from pg_constraint c
          join pg_class cl on cl.oid = c.conrelid
         where c.contype = 'f'
           and c.confrelid = 'public.contacts'::regclass
           and cl.relname = '${table}'
      )::text;`) === "true";
  if (hasFkToContacts) reasons.push("FK direta para contacts");

  const pii = sql(`select coalesce(string_agg(a.attname, ', ' order by a.attnum), '')
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = '${table}'
     and a.attnum > 0 and not a.attisdropped
     and a.attname ~ '${PII_COLUMNS_RE}';`);
  if (pii.trim() !== "") reasons.push(`coluna(s) nomeando dado pessoal: ${pii.trim()}`);

  return { exige: reasons.length > 0, razoes: reasons };
}


function isRegistered(mod: string, table: string): boolean {
  return (
    sql(`select exists(select 1 from public.modulo_secoes_lgpd
                        where modulo = '${mod}' and tabela = '${table}')::text;`) === "true"
  );
}


function isInAllowlist(mod: string, table: string): boolean {
  const reason = ALLOWLIST[`${mod}.${table}`];
  return typeof reason === "string" && reason.trim().length >= 60;
}

function newTablesByModule(): Map<string, string[]> {
  const byModule = new Map<string, string[]>();
  for (const p of provisionadorasDoCatalogo()) {
    const before = new Set(relacoesDePublic());
    sql(`select public.${p.nome}();`);
    const after = relacoesDePublic();
    const newValues = after.filter((t) => !before.has(t));
    const mod = p.nome.replace(/^fn_/, "").replace(/_provisionar$/, "");
    byModule.set(mod, newValues);
  }
  return byModule;
}


function violationsOfCatalog(): Violation[] {
  const v: Violation[] = [];
  for (const [mod, tables] of newTablesByModule()) {
    for (const table of tables) {
      const { exige: requires, razoes: reasons } = tableRequiresRecordLGPD(table);
      if (!requires) continue;
      const registered = isRegistered(mod, table);
      const allow = isInAllowlist(mod, table);
      if (registered || allow) continue;
      v.push({
        modulo: mod,
        tabela: table,
        razoes: reasons,
        faltou: registered ? "modulo_secoes_lgpd" : "modulo_secoes_lgpd ou allowlist",
      });
    }
  }
  return v;
}



const MODULE_PROBE = "sondalgpd";
const TABLE_PROBE = "sonda_lgpd_dados";


const BODY = `begin
  create table if not exists public.${TABLE_PROBE} (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    contact_id uuid references public.contacts(id) on delete cascade,
    nome_livre text
  );
  perform public.fn_proteger_modulo_provisionado();
end`;

function createProvisionadoraProbe(): void {
  sql(`
    create or replace function public.fn_${MODULE_PROBE}_provisionar()
    returns void language plpgsql security definer set search_path = public
    as $prov$ ${BODY} $prov$;
    revoke execute on function public.fn_${MODULE_PROBE}_provisionar() from public, anon, authenticated;
    grant execute on function public.fn_${MODULE_PROBE}_provisionar() to service_role;
  `);
}


function cleanProbe(): void {
  sql(`
    drop function if exists public.fn_${MODULE_PROBE}_provisionar();
    drop table if exists public.${TABLE_PROBE} cascade;
    drop function if exists public.fn_sondafin_provisionar();
    drop table if exists public.sonda_lgpd_financeiro cascade;
    delete from public.modulo_secoes_lgpd
     where modulo in ('${MODULE_PROBE}', 'sondafin');
  `);
}

describe("LGPD — module that creates a table with person data must declare section (D8)", () => {
  afterEach(cleanProbe);

  it("the mechanism is standing: modulo_secoes_lgpd exists and the supporting functions exist", () => {
    expect(sql(`select (to_regclass('public.modulo_secoes_lgpd') is not null)::text;`)).toBe("true");
    expect(
      sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'fn_lgpd_redigir_secoes_de_modulo';`),
    ).toBe("1");

    const catalogadas = provisionadorasDoCatalogo();
    expect(catalogadas.some((p) => p.nome === "fn_honorarios_provisionar"), "a varredura não enxergou fn_honorarios_provisionar").toBe(true);
  });

  it("the REAL set of the catalog is clean — provision of truth, catalog after", () => {
    expect(violationsOfCatalog(), "tabela de módulo real com dado da pessoa sem seção declarada").toEqual([]);

    const related = relacoesDePublic();
    expect(related).toContain("honorarios_contratos");
    expect(related).toContain("honorarios_parcelas");

    expect(tableRequiresRecordLGPD("honorarios_contratos").exige).toBe(false);
    expect(tableRequiresRecordLGPD("honorarios_parcelas").exige).toBe(false);
  });

  it("SABOTAGE anticipated: module table with FK for contacts and personal data column WITHOUT FAIL section", () => {
    createProvisionadoraProbe();
    const violations = violationsOfCatalog();

    const n = violations.filter((v) => v.tabela === TABLE_PROBE).length;
    expect(n, `a varredura reprovou ${n} de 1 previsto — faltou enxergar ${TABLE_PROBE}`).toBe(1);
    const v = violations.find((x) => x.tabela === TABLE_PROBE);
    expect(v, `a varredura não achou ${TABLE_PROBE} entre as violações: ${JSON.stringify(violations)}`).toBeDefined();
    expect(v!.razoes.join(", ")).toContain("FK direta para contacts");
    expect(v!.razoes.join(", ")).toContain("nome_livre");

    expect(violations.filter((x) => x.tabela !== TABLE_PROBE)).toEqual([]);
  });

  it("RESTORATION of sabotage: declaring the section in modulo_secoes_lgpd makes the same table pass", () => {
    createProvisionadoraProbe();

    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('${MODULE_PROBE}', '${TABLE_PROBE}',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{}'::text[]);
    `);
    expect(violationsOfCatalog(), "registrada em modulo_secoes_lgpd continuou reprovando").toEqual([]);
  });

  it("allowlist with reason is not the same as allowlist without reason — and authorizes with written reason", () => {
    createProvisionadoraProbe();

    const vacuo = { ...ALLOWLIST };
    (ALLOWLIST as Record<string, string>)[`${MODULE_PROBE}.${TABLE_PROBE}`] = "deixa";
    expect(
      violationsOfCatalog(),
      "allowlist com motivo insuficiente (< 60 chars) autorizou tabela com dado da pessoa",
    ).not.toEqual([]);

    (ALLOWLIST as Record<string, string>)[`${MODULE_PROBE}.${TABLE_PROBE}`] =
      "Tabela de auditoria do módulo sonda: guarda apenas ids técnicos e o resumo de uma " +
      "ação de manutenção, sem texto da pessoa; a linha de texto ficou vazia por construção.";
    expect(violationsOfCatalog(), "allowlist com motivo escrito e suficiente continuou reprovando").toEqual([]);
    Object.assign(ALLOWLIST, vacuo);
    delete (ALLOWLIST as Record<string, string>)[`${MODULE_PROBE}.${TABLE_PROBE}`];
  });

  it("module table WITHOUT data the person is not required to register (fees are the precedent)", () => {


    sql(`
      create or replace function public.fn_sondafin_provisionar()
      returns void language plpgsql security definer set search_path = public
      as $prov$
      begin
        create table if not exists public.sonda_lgpd_financeiro (
          id uuid primary key default gen_random_uuid(),
          organization_id uuid not null references public.organizations(id) on delete cascade,
          total_cents bigint not null default 0,
          vencimento date not null
        );
        perform public.fn_proteger_modulo_provisionado();
      end $prov$;
      revoke execute on function public.fn_sondafin_provisionar() from public, anon, authenticated;
      grant execute on function public.fn_sondafin_provisionar() to service_role;
    `);
    expect(tableRequiresRecordLGPD("sonda_lgpd_financeiro").exige).toBe(false);
    expect(
      violationsOfCatalog().filter((v) => v.tabela === "sonda_lgpd_financeiro"),
      "tabela sem dado da pessoa virou obrigação de LGPD",
    ).toEqual([]);
  });

  it("the scan sees in order and nothing escapes due to a poorly derived module name", () => {
    createProvisionadoraProbe();
    const v = violationsOfCatalog().find((x) => x.tabela === TABLE_PROBE);

    expect(v?.modulo).toBe("sondalgpd");
  });
});
