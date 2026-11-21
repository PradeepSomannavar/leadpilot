import { afterEach, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { provisionadorasDoCatalogo, relacoesDePublic } from "./molde-de-provisionadora";

/** Resultado da varredura: uma tabela de módulo que devia declarar LGPD e não declarou. */
interface Violacao {
  readonly modulo: string;
  readonly tabela: string;
  /** Por que a tabela cai na régua: FK para contacts, coluna de dado pessoal, ou as duas. */
  readonly razoes: string[];
  /** Onde deveria estar (e não está): registro em modulo_secoes_lgpd ou allowlist. */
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

const PII_COLUNAS_RE =
  "\\m(name|nome|apelido|sobrenome|email|telefone|phone|celular|whatsapp|cpf|cnpj|rg|cep|endereco|address|nascimento|birthdate|documento)";

function tabelaExigeRegistroLGPD(tabela: string): { exige: boolean; razoes: string[] } {
  const razoes: string[] = [];

  const temFkParaContacts =
    sql(`select exists(
        select 1 from pg_constraint c
          join pg_class cl on cl.oid = c.conrelid
         where c.contype = 'f'
           and c.confrelid = 'public.contacts'::regclass
           and cl.relname = '${tabela}'
      )::text;`) === "true";
  if (temFkParaContacts) razoes.push("FK direta para contacts");

  const pii = sql(`select coalesce(string_agg(a.attname, ', ' order by a.attnum), '')
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = '${tabela}'
     and a.attnum > 0 and not a.attisdropped
     and a.attname ~ '${PII_COLUNAS_RE}';`);
  if (pii.trim() !== "") razoes.push(`coluna(s) nomeando dado pessoal: ${pii.trim()}`);

  return { exige: razoes.length > 0, razoes };
}

/** `modulo_secoes_lgpd` já tem a seção para `modulo/tabela`? */
function estaRegistrada(modulo: string, tabela: string): boolean {
  return (
    sql(`select exists(select 1 from public.modulo_secoes_lgpd
                        where modulo = '${modulo}' and tabela = '${tabela}')::text;`) === "true"
  );
}

/** `modulo.tabela` está na allowlist com motivo suficiente escrito? */
function estaNaAllowlist(modulo: string, tabela: string): boolean {
  const motivo = ALLOWLIST[`${modulo}.${tabela}`];
  return typeof motivo === "string" && motivo.trim().length >= 60;
}

function novasTabelasPorModulo(): Map<string, string[]> {
  const porModulo = new Map<string, string[]>();
  for (const p of provisionadorasDoCatalogo()) {
    const antes = new Set(relacoesDePublic());
    sql(`select public.${p.nome}();`);
    const depois = relacoesDePublic();
    const novas = depois.filter((t) => !antes.has(t));
    const modulo = p.nome.replace(/^fn_/, "").replace(/_provisionar$/, "");
    porModulo.set(modulo, novas);
  }
  return porModulo;
}

/** Toda tabela de módulo que a régua de LGPD exige registrar e que não registrou. */
function violacoesDoCatalogo(): Violacao[] {
  const v: Violacao[] = [];
  for (const [modulo, tabelas] of novasTabelasPorModulo()) {
    for (const tabela of tabelas) {
      const { exige, razoes } = tabelaExigeRegistroLGPD(tabela);
      if (!exige) continue;
      const registrada = estaRegistrada(modulo, tabela);
      const allow = estaNaAllowlist(modulo, tabela);
      if (registrada || allow) continue;
      v.push({
        modulo,
        tabela,
        razoes,
        faltou: registrada ? "modulo_secoes_lgpd" : "modulo_secoes_lgpd ou allowlist",
      });
    }
  }
  return v;
}

/* ── infraestrutura das sondas: criar provisionadora de mentira e limpar ── */

const MODULO_SONDA = "sondalgpd";
const TABELA_SONDA = "sonda_lgpd_dados";

/** O corpo BEM-COMPORTADO (forma da D4): cria só a tabela dela e protege. */
const CORPO = `begin
  create table if not exists public.${TABELA_SONDA} (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    contact_id uuid references public.contacts(id) on delete cascade,
    nome_livre text
  );
  perform public.fn_proteger_modulo_provisionado();
end`;

function criarProvisionadoraSonda(): void {
  sql(`
    create or replace function public.fn_${MODULO_SONDA}_provisionar()
    returns void language plpgsql security definer set search_path = public
    as $prov$ ${CORPO} $prov$;
    revoke execute on function public.fn_${MODULO_SONDA}_provisionar() from public, anon, authenticated;
    grant execute on function public.fn_${MODULO_SONDA}_provisionar() to service_role;
  `);
}

/** Restaura: derruba as sondas e o que elas criaram (cada arquivo é um clone do baseline). */
function limparSonda(): void {
  sql(`
    drop function if exists public.fn_${MODULO_SONDA}_provisionar();
    drop table if exists public.${TABELA_SONDA} cascade;
    drop function if exists public.fn_sondafin_provisionar();
    drop table if exists public.sonda_lgpd_financeiro cascade;
    delete from public.modulo_secoes_lgpd
     where modulo in ('${MODULO_SONDA}', 'sondafin');
  `);
}

describe("LGPD — módulo que cria tabela com dado da pessoa tem que declarar a seção (D8)", () => {
  afterEach(limparSonda);

  it("o mecanismo está de pé: modulo_secoes_lgpd existe e as funções de apoio existem", () => {
    expect(sql(`select (to_regclass('public.modulo_secoes_lgpd') is not null)::text;`)).toBe("true");
    expect(
      sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'fn_lgpd_redigir_secoes_de_modulo';`),
    ).toBe("1");
    // O conjunto real do catálogo: só honorários na main. A varredura tem que enxergá-lo.
    const catalogadas = provisionadorasDoCatalogo();
    expect(catalogadas.some((p) => p.nome === "fn_honorarios_provisionar"), "a varredura não enxergou fn_honorarios_provisionar").toBe(true);
  });

  it("o conjunto REAL do catálogo está limpo — provisão de verdade, catálogo depois", () => {
    expect(violacoesDoCatalogo(), "tabela de módulo real com dado da pessoa sem seção declarada").toEqual([]);
    // Controle de vacuidade: a varredura PROVISIONOU e enxergou as tabelas de honorários.
    const relacionadas = relacoesDePublic();
    expect(relacionadas).toContain("honorarios_contratos");
    expect(relacionadas).toContain("honorarios_parcelas");
    // E confirmou que nenhuma delas tem FK para contacts nem coluna de dado pessoal.
    expect(tabelaExigeRegistroLGPD("honorarios_contratos").exige).toBe(false);
    expect(tabelaExigeRegistroLGPD("honorarios_parcelas").exige).toBe(false);
  });

  it("SABOTAGEM prevista: tabela de módulo com FK para contacts e coluna de dado pessoal SEM seção REPROVA", () => {
    criarProvisionadoraSonda();
    const violacoes = violacoesDoCatalogo();
    // Previsto: N=1 caso reprovado — exatamente a tabela da sonda.
    const n = violacoes.filter((v) => v.tabela === TABELA_SONDA).length;
    expect(n, `a varredura reprovou ${n} de 1 previsto — faltou enxergar ${TABELA_SONDA}`).toBe(1);
    const v = violacoes.find((x) => x.tabela === TABELA_SONDA);
    expect(v, `a varredura não achou ${TABELA_SONDA} entre as violações: ${JSON.stringify(violacoes)}`).toBeDefined();
    expect(v!.razoes.join(", ")).toContain("FK direta para contacts");
    expect(v!.razoes.join(", ")).toContain("nome_livre");
    // E NADA mais reprova: só a tabela da sonda (honorários continua limpo).
    expect(violacoes.filter((x) => x.tabela !== TABELA_SONDA)).toEqual([]);
  });

  it("RESTAURO da sabotagem: declarar a seção em modulo_secoes_lgpd faz a mesma tabela passar", () => {
    criarProvisionadoraSonda();
    // Declara a seção como a migration do módulo faria (o registro é lido pelo gatilho #1901).
    sql(`
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas, colunas_rotulo)
      values ('${MODULO_SONDA}', '${TABELA_SONDA}',
              'organization_id = $1 and contact_id = $2',
              '{nome_livre}'::text[], '{}'::text[]);
    `);
    expect(violacoesDoCatalogo(), "registrada em modulo_secoes_lgpd continuou reprovando").toEqual([]);
  });

  it("allowlist com motivo não é o mesmo que allowlist sem motivo — e autoriza com motivo escrito", () => {
    criarProvisionadoraSonda();
    // Sem motivo: continua reprovando (deixar de fora sem justificar é o mesmo que não decidir).
    const vacuo = { ...ALLOWLIST };
    (ALLOWLIST as Record<string, string>)[`${MODULO_SONDA}.${TABELA_SONDA}`] = "deixa";
    expect(
      violacoesDoCatalogo(),
      "allowlist com motivo insuficiente (< 60 chars) autorizou tabela com dado da pessoa",
    ).not.toEqual([]);
    // Com motivo escrito e suficiente: autoriza — é o escape documentado da régua.
    (ALLOWLIST as Record<string, string>)[`${MODULO_SONDA}.${TABELA_SONDA}`] =
      "Tabela de auditoria do módulo sonda: guarda apenas ids técnicos e o resumo de uma " +
      "ação de manutenção, sem texto da pessoa; a linha de texto ficou vazia por construção.";
    expect(violacoesDoCatalogo(), "allowlist com motivo escrito e suficiente continuou reprovando").toEqual([]);
    Object.assign(ALLOWLIST, vacuo);
    delete (ALLOWLIST as Record<string, string>)[`${MODULO_SONDA}.${TABELA_SONDA}`];
  });

  it("tabela de módulo SEM dado da pessoa não é obrigada a registrar (honorários é o precedente)", () => {
    // Cria uma sonda cuja tabela NÃO tem FK para contacts nem coluna de dado pessoal:
    // é o caso de honorários, que a 0480 decidiu não registrar seção.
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
    expect(tabelaExigeRegistroLGPD("sonda_lgpd_financeiro").exige).toBe(false);
    expect(
      violacoesDoCatalogo().filter((v) => v.tabela === "sonda_lgpd_financeiro"),
      "tabela sem dado da pessoa virou obrigação de LGPD",
    ).toEqual([]);
  });

  it("a varredura enxerga ordenadamente e nada foge por nome de módulo mal derivado", () => {
    criarProvisionadoraSonda();
    const v = violacoesDoCatalogo().find((x) => x.tabela === TABELA_SONDA);
    // 'fn_sondalgpd_provisionar' -> modulo 'sondalgpd' (regra ancorada no catálogo).
    expect(v?.modulo).toBe("sondalgpd");
  });
});
