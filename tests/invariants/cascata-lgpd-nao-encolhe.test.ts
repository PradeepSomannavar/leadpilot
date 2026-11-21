import { describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const TABELAS_NA_CASCATA = [
  "campaign_recipients",
  "campaign_suppressions",
  "agent_case_chat_messages", // 0281 — o `body` da consulta interna da equipe sobre o caso
  "agent_case_events", //  0280 — body/metadata da linha do tempo do caso
  "agent_cases", //        0280 — title/summary/blocker/context_snapshot
  "agent_inbox_items", //  0280 — o aviso da Central que embute o texto do caso
  "contacts", //           0019 — a linha do titular
  "conversations",
  "conversation_notes",
  "crm_lead_attachments", //9243 — o arquivo vai para a fila e a linha sai
  "crm_lead_activities", //0071 — payload, metadata e `reason` escrito por LLM
  "crm_leads",
  "crm_proposals",
  "demandas",
  "entregas_de_aviso_de_caso",
  "messages", //           0019 — corpo, mídia e metadata
  "orders",
  "passagens_de_atendimento",
  "prospecting_candidates",
  "voice_calls",
  "channel_session_groups",
  "lead_field_proposals",
  "contact_phones",
] as const;

const TIPOS_RESERVADOS = [
  "ai.case_closed", //               0279
  "ai.case_opened", //               0279
  "ai.case_updated", //              9240 — manda WhatsApp à equipe com comando preso à atualização
  "appointment.outcome_confirmed", //herdado
  "contact.birthday", //             0551
  "contact.phone_added", //          0670
  "conversation.autonomous_turn_revoked", //0594 — revogação nativa, sessão não pode forjar
  "conversation.closed", //          9212 — encerramento é do gatilho; forjado, mandaria mensagem pós-atendimento
  "lead.date_field_due", //          0743
  "lead.stage_stale", //             9206 — mesma reserva do 0743: só o servidor emite
  "message.received", //             herdado
] as const;

/** Uma coluna de texto do psql (`-tA`) virada lista, sem linha vazia. */
function linhas(consulta: string): string[] {
  return sql(consulta)
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

function tabelasNaCascata(): string[] {
  return linhas(`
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

function tiposReservados(): string[] {
  return linhas(`
    select distinct m[1]
      from pg_proc p,
           lateral regexp_matches(
             substring(pg_get_functiondef(p.oid)
                       from 'auth\\.uid\\(\\) is not null and p_event_type in \\(([^)]*)\\)'),
             '''([a-z_.]+)''', 'g') m
     where p.proname = 'emit_event'
       and p.pronamespace = 'public'::regnamespace
     order by 1;
  `);
}

describe("catraca: a cascata de LGPD e a reserva do emit_event não encolhem", () => {
  it("CONTROLE: a sonda da cascata leu um corpo de verdade", () => {
    const lidas = tabelasNaCascata();
    expect(lidas.length, "a cascata não foi lida do banco — sonda cega ou função ausente").toBeGreaterThan(5);
    expect(lidas, "a cascata não toca `contacts` — isso não é possível").toContain("contacts");
  });

  it("nenhuma tabela saiu da cascata", () => {
    const instaladas = new Set(tabelasNaCascata());
    const faltando = TABELAS_NA_CASCATA.filter((t) => !instaladas.has(t));
    expect(
      faltando,
      "Estas tabelas estavam na cascata e não estão mais. Anonimizar devolve SUCESSO e o " +
        "texto sobre a pessoa continua legível — a falha é muda e o SLA é marcado como " +
        "cumprido. Causa típica: uma entrega derivou o corpo da função de uma versão " +
        "anterior e sobrescreveu o passo de outra (o Postgres troca o corpo INTEIRO). " +
        "Derive do corpo VIGENTE:\n" +
        "  grep -n 'FUNCTION .public...fn_lgpd_cascade_redact_contact' supabase/baseline.sql | tail -1\n",
    ).toEqual([]);
  });

  it("CATRACA: nenhuma tabela entrou na cascata sem ser declarada aqui", () => {
    const declaradas = new Set<string>(TABELAS_NA_CASCATA);
    const sobrando = tabelasNaCascata().filter((t) => !declaradas.has(t));
    expect(
      sobrando,
      "A cascata passou a tocar tabela que este arquivo não declara. Se o passo é " +
        "legítimo, acrescente o nome em `TABELAS_NA_CASCATA` com a migration de origem no " +
        "comentário — é assim que a próxima entrega sabe que ele existe e não o apaga.\n",
    ).toEqual([]);
  });

  it("CONTROLE: a sonda da reserva do `emit_event` leu a lista de verdade", () => {
    expect(
      tiposReservados().length,
      "nenhum tipo reservado lido — o `p_event_type in (…)` mudou de forma?",
    ).toBeGreaterThan(1);
  });

  it("nenhum tipo saiu da reserva do `emit_event`", () => {
    const instalados = new Set(tiposReservados());
    const faltando = TIPOS_RESERVADOS.filter((t) => !instalados.has(t));
    expect(
      faltando,
      "Estes tipos de evento voltaram a ser emissíveis por quem tem `auth.uid()`. Um " +
        "`ai.case_opened` forjado por login move o funil e acorda o agente em nome de uma " +
        "decisão que ninguém tomou.\n",
    ).toEqual([]);
  });

  it("CATRACA: nenhum tipo entrou na reserva sem ser declarado aqui", () => {
    const declarados = new Set<string>(TIPOS_RESERVADOS);
    const sobrando = tiposReservados().filter((t) => !declarados.has(t));
    expect(
      sobrando,
      "A reserva do `emit_event` cresceu sem passar por aqui. Reservar um tipo é decidir " +
        "que nenhum caminho de sessão pode emiti-lo — acrescente o nome em " +
        "`TIPOS_RESERVADOS` com a migration de origem.\n",
    ).toEqual([]);
  });
});
