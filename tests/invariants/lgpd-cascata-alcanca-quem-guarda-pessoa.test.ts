import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


const PADRAO_PII =
  "(^|_)(name|full_name|phone|whatsapp|email|address|street|cpf|cnpj|birth|notes|note|body|content|title|subject)($|_)";

const DEBT_LGPD_KNOWN: Record<string, string> = {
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


function tablesWithDadoOfPerson(): string[] {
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

function tablesInCascata(): string[] {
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

describe("LGPD: the cascade reaches every table that stores person data", () => {
  it("CONTROL: the mechanism sees `contacts` — if it doesn't see it, green is worthless", () => {
    expect(tablesWithDadoOfPerson()).toContain("contacts");
  });

  it("CONTROL: the cascade was read from the bank and has body", () => {


    const inCascata = tablesInCascata();
    expect(inCascata.length).toBeGreaterThanOrEqual(5);
    expect(inCascata).toContain("contacts");
  });

  it("CONTROL: active drafter0227 reaches ai_reply_drafts by installed body", () => {
    expect(tablesInCascata()).toContain("ai_reply_drafts");
  });

  it("no NEW table stores person data outside the cascade", () => {
    const scope = tablesWithDadoOfPerson();
    const cobertas = new Set(tablesInCascata());
    const outOfCascata = scope.filter((t) => !cobertas.has(t));
    const newValues = outOfCascata.filter((t) => !(t in DEBT_LGPD_KNOWN));

    expect(
      newValues,
      "Tabela com FK para `contacts` e coluna de conteúdo pessoal, fora de " +
        "`fn_lgpd_cascade_redact_contact`. Anonimizar devolve SUCESSO e o dado " +
        "continua legível — a falha é muda e o SLA é marcado como cumprido. " +
        "Acrescente a tabela à cascata (migration + apêndice do baseline), ou " +
        "declare a dívida em DIVIDA_LGPD_CONHECIDA com a razão e o quando-sai.",
    ).toEqual([]);
  });

  it("RATCHET: debt does not keep a table that has already been fixed or that does not exist", () => {
    const scope = new Set(tablesWithDadoOfPerson());
    const cobertas = new Set(tablesInCascata());
    const obsoletas = Object.keys(DEBT_LGPD_KNOWN).filter(
      (t) => !scope.has(t) || cobertas.has(t),
    );
    expect(
      obsoletas,
      "Entrada da dívida que já não se aplica — ou a tabela saiu do escopo, ou já " +
        "está na cascata. Remova a entrada: dívida paga que fica na lista vira " +
        "permissão silenciosa para o defeito voltar.",
    ).toEqual([]);
  });

  it("RATCHET: every debt entry has a written reason", () => {
    const withoutReason = Object.entries(DEBT_LGPD_KNOWN)
      .filter(([, reason]) => reason.trim().length < 40)
      .map(([t]) => t);
    expect(withoutReason, "Entrada sem justificativa — lista à mão sem razão é o defeito de novo.").toEqual([]);
  });
});
