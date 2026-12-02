import { describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const TABLES_IN_CASCATA = [
  "campaign_recipients",
  "campaign_suppressions",
  "agent_case_chat_messages",
  "agent_case_events",
  "agent_cases",
  "agent_inbox_items",
  "contacts",
  "conversations",
  "conversation_notes",
  "crm_lead_attachments",
  "crm_lead_activities",
  "crm_leads",
  "crm_proposals",
  "demandas",
  "entregas_de_aviso_de_caso",
  "messages",
  "orders",
  "passagens_de_atendimento",
  "prospecting_candidates",
  "voice_calls",
  "channel_session_groups",
  "lead_field_proposals",
  "contact_phones",
] as const;

const TYPES_RESERVED = [
  "ai.case_closed",
  "ai.case_opened",
  "ai.case_updated",
  "appointment.outcome_confirmed",
  "contact.birthday",
  "contact.phone_added",
  "conversation.autonomous_turn_revoked",
  "conversation.closed",
  "lead.date_field_due",
  "lead.stage_stale",
  "message.received",
] as const;


function rows(query: string): string[] {
  return sql(query)
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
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

function typesReserved(): string[] {
  return rows(`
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

describe("ratchet: LGPD cascade and emit_event reserve do not shrink", () => {
  it("CONTROL: the cascade probe read a real body", () => {
    const read = tablesInCascata();
    expect(read.length, "a cascata não foi lida do banco — sonda cega ou função ausente").toBeGreaterThan(5);
    expect(read, "a cascata não toca `contacts` — isso não é possível").toContain("contacts");
  });

  it("no tables left the waterfall", () => {
    const installed = new Set(tablesInCascata());
    const missing = TABLES_IN_CASCATA.filter((t) => !installed.has(t));
    expect(
      missing,
      "Estas tabelas estavam na cascata e não estão mais. Anonimizar devolve SUCESSO e o " +
        "texto sobre a pessoa continua legível — a falha é muda e o SLA é marcado como " +
        "cumprido. Causa típica: uma entrega derivou o corpo da função de uma versão " +
        "anterior e sobrescreveu o passo de outra (o Postgres troca o corpo INTEIRO). " +
        "Derive do corpo VIGENTE:\n" +
        "  grep -n 'FUNCTION .public...fn_lgpd_cascade_redact_contact' supabase/baseline.sql | tail -1\n",
    ).toEqual([]);
  });

  it("RATCHET: no table entered the cascade without being declared here", () => {
    const declaredLocal = new Set<string>(TABLES_IN_CASCATA);
    const sobrando = tablesInCascata().filter((t) => !declaredLocal.has(t));
    expect(
      sobrando,
      "A cascata passou a tocar tabela que este arquivo não declara. Se o passo é " +
        "legítimo, acrescente o nome em `TABELAS_NA_CASCATA` com a migration de origem no " +
        "comentário — é assim que a próxima entrega sabe que ele existe e não o apaga.\n",
    ).toEqual([]);
  });

  it("CONTROL: `emit_event` reserve probe actually read the list", () => {
    expect(
      typesReserved().length,
      "nenhum tipo reservado lido — o `p_event_type in (…)` mudou de forma?",
    ).toBeGreaterThan(1);
  });

  it("no type left the `emit_event` reserve", () => {
    const installedLocal = new Set(typesReserved());
    const missing = TYPES_RESERVED.filter((t) => !installedLocal.has(t));
    expect(
      missing,
      "Estes tipos de evento voltaram a ser emissíveis por quem tem `auth.uid()`. Um " +
        "`ai.case_opened` forjado por login move o funil e acorda o agente em nome de uma " +
        "decisão que ninguém tomou.\n",
    ).toEqual([]);
  });

  it("RATCHET: no type entered the reserve without being declared here", () => {
    const declared = new Set<string>(TYPES_RESERVED);
    const sobrando = typesReserved().filter((t) => !declared.has(t));
    expect(
      sobrando,
      "A reserva do `emit_event` cresceu sem passar por aqui. Reservar um tipo é decidir " +
        "que nenhum caminho de sessão pode emiti-lo — acrescente o nome em " +
        "`TIPOS_RESERVADOS` com a migration de origem.\n",
    ).toEqual([]);
  });
});
