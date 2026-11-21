import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

/** Colunas cujo nome indica conteúdo DA pessoa. `_hash` fora; `_encrypted` dentro. */
const PADRAO_PII =
  "(^|_)(name|full_name|phone|whatsapp|email|address|street|cpf|cnpj|birth|notes|note|body|content|title|subject)($|_)";

const DIVIDA_LGPD_CONHECIDA: Record<string, string> = {
  calendar_appointments:
    "Achado do levantamento 13 §2 (QAVivo/maestro). Guarda title e notes do compromisso. " +
    "Conserto DESPACHADO ao Arquiteto — sai desta lista no mesmo commit que acrescentar a tabela à cascata.",
  lead_notes:
    "Memória livre do agente SOBRE o contato (headline/body). " +
    "⚠️ ELA JÁ ESTÁ PROTEGIDA: desde a 0494 (#1964) o gatilho " +
    "`fn_redigir_conversas_ao_anonimizar` (desenho da 0391) troca headline/body por " +
    "'(anonimizado)' e anula o embedding na virada de is_anonymized, e " +
    "`tests/invariants/lgpd-cascata-do-banco-alcanca-notas-itens.test.ts` prova o efeito; " +
    "a camada de app (lib/lgpd/cascata.ts passo 5, #1958) também a redige. A entrada existe " +
    "só porque ESTE instrumento lê UMA função e não enxerga trigger — a mesma razão de " +
    "crm_tasks. Sai no dia em que `tabelasNaCascata()` derivar também os triggers de " +
    "`contacts`, ou no dia em que a função ganhar o passo.",
  crm_tasks:
    "Migration 0210 (extração do PR #418). A tabela guarda `title` — texto livre que " +
    "na prática nomeia a pessoa (\"Ligar para Fulano confirmar o orçamento\"). " +
    "⚠️ ELA JÁ ESTÁ PROTEGIDA: o trigger `trg_redigir_tarefas_ao_anonimizar` troca o " +
    "título e apaga a descrição na transição `is_anonymized false → true`, e " +
    "`tests/invariants/lgpd-tarefa-do-contato-anonimizado.test.ts` prova o efeito " +
    "pelo comportamento, não pelo símbolo. A entrada existe só porque ESTE instrumento " +
    "lê UMA função (`fn_lgpd_cascade_redact_contact`) e não enxerga trigger — a mesma " +
    "razão pela qual `webhook_lead_captures` (0174) e `calendar_appointments` (0184) " +
    "estão aqui, as duas também já cobertas por trigger. Sai no dia em que " +
    "`tabelasNaCascata()` passar a derivar do catálogo também os triggers de " +
    "`contacts`, ou no dia em que a função ganhar o passo.",
  mensagens_agendadas:
    "Migration 9336 (#3118, primeira parte). Guarda `title` e `body` do texto agendado para a pessoa. " +
    "⚠️ ELA JÁ ESTÁ PROTEGIDA: o gatilho `trg_contacts_anonimizado_mensagens_agendadas` troca o texto, " +
    "apaga o título e cancela o pendente na virada de is_anonymized, e " +
    "`tests/invariants/lgpd-mensagem-agendada-do-contato-anonimizado.test.ts` prova o efeito pela " +
    "cascata real. A entrada existe só porque ESTE instrumento lê UMA função e não enxerga gatilho — " +
    "a mesma razão de crm_tasks. Sai no mesmo dia que crm_tasks: quando `tabelasNaCascata()` derivar " +
    "também os gatilhos de `contacts`.",
  webhook_lead_captures:
    "captured_name, captured_email e captured_phone — o payload cru de captação. " +
    "A própria migration 0174 escreveu que 'o cascade de anonimização precisa alcançar esta tabela' " +
    "e o passo nunca foi acrescentado. Sai quando for.",
};

/** Tabelas no escopo: FK para contacts E coluna de conteúdo pessoal. */
function tabelasComDadoDePessoa(): string[] {
  return sql(`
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
  `)
    .trim()
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function tabelasNaCascata(): string[] {
  return sql(`
    select distinct m[1]
      from pg_proc p,
           lateral regexp_matches(
             pg_get_functiondef(p.oid),
             '(?:update|delete from)\\s+(?:public\\.)?"?([a-z_]+)"?', 'gi') m
     where p.proname = 'fn_lgpd_cascade_redact_contact'
        or (
          p.pronamespace = 'public'::regnamespace
          and p.proname = 'fn_reply_redact'
          and exists (
            select 1 from pg_trigger t
             where t.tgfoid = p.oid
               and t.tgrelid = 'public.contacts'::regclass
               and t.tgname = 'trg_reply_redact'
               and not t.tgisinternal
               and t.tgenabled in ('O', 'A')
               and t.tgtype = 17 -- AFTER UPDATE FOR EACH ROW
               and (select attnum from pg_attribute
                     where attrelid = t.tgrelid and attname = 'is_anonymized') = any(t.tgattr)
          )
        )
     order by 1;
  `)
    .trim()
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

describe("LGPD: a cascata alcança toda tabela que guarda dado de pessoa", () => {
  it("CONTROLE: o mecanismo enxerga `contacts` — se não enxergar, o verde não vale nada", () => {
    expect(tabelasComDadoDePessoa()).toContain("contacts");
  });

  it("CONTROLE: a cascata foi lida do banco e tem corpo", () => {
    // Uma regex que não casa nada devolve lista vazia, e lista vazia faria TODA
    // tabela do escopo virar infratora — vermelho por instrumento, não por defeito.
    const naCascata = tabelasNaCascata();
    expect(naCascata.length).toBeGreaterThanOrEqual(5);
    expect(naCascata).toContain("contacts");
  });

  it("CONTROLE: o redator0227 ativo alcança ai_reply_drafts pelo corpo instalado", () => {
    expect(tabelasNaCascata()).toContain("ai_reply_drafts");
  });

  it("nenhuma tabela NOVA guarda dado de pessoa fora da cascata", () => {
    const escopo = tabelasComDadoDePessoa();
    const cobertas = new Set(tabelasNaCascata());
    const foraDaCascata = escopo.filter((t) => !cobertas.has(t));
    const novas = foraDaCascata.filter((t) => !(t in DIVIDA_LGPD_CONHECIDA));

    expect(
      novas,
      "Tabela com FK para `contacts` e coluna de conteúdo pessoal, fora de " +
        "`fn_lgpd_cascade_redact_contact`. Anonimizar devolve SUCESSO e o dado " +
        "continua legível — a falha é muda e o SLA é marcado como cumprido. " +
        "Acrescente a tabela à cascata (migration + apêndice do baseline), ou " +
        "declare a dívida em DIVIDA_LGPD_CONHECIDA com a razão e o quando-sai.",
    ).toEqual([]);
  });

  it("CATRACA: a dívida não guarda tabela que já foi consertada nem que não existe", () => {
    const escopo = new Set(tabelasComDadoDePessoa());
    const cobertas = new Set(tabelasNaCascata());
    const obsoletas = Object.keys(DIVIDA_LGPD_CONHECIDA).filter(
      (t) => !escopo.has(t) || cobertas.has(t),
    );
    expect(
      obsoletas,
      "Entrada da dívida que já não se aplica — ou a tabela saiu do escopo, ou já " +
        "está na cascata. Remova a entrada: dívida paga que fica na lista vira " +
        "permissão silenciosa para o defeito voltar.",
    ).toEqual([]);
  });

  it("CATRACA: toda entrada da dívida tem razão escrita", () => {
    const semRazao = Object.entries(DIVIDA_LGPD_CONHECIDA)
      .filter(([, razao]) => razao.trim().length < 40)
      .map(([t]) => t);
    expect(semRazao, "Entrada sem justificativa — lista à mão sem razão é o defeito de novo.").toEqual([]);
  });
});
