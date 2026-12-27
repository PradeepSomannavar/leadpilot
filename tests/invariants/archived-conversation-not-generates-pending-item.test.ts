import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const MARCADOR_START = "-- ---- Índice de Atrito + DEMANDAS";

const MARCADOR_NEXT = "\n-- ---- ";


function blockOfAppendix(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf(MARCADOR_START);
  if (start < 0) {
    throw new Error(
      `marcador ${MARCADOR_START} não encontrado em supabase/baseline.sql — ` +
        "a extração não pode devolver bloco vazio em silêncio",
    );
  }
  const end = baseline.indexOf(MARCADOR_NEXT, start + MARCADOR_START.length);
  const block = end < 0 ? baseline.slice(start) : baseline.slice(start, end);

  if (!/insert into public\.demandas/.test(block)) {
    throw new Error("bloco extraído não contém o insert de demandas (extração quebrada)");
  }
  if (!/'derivada'/.test(block)) {
    throw new Error("bloco extraído não contém o backfill R2 (extração quebrada)");
  }
  return block;
}

const SESSION_2 = "2822aaaa-2222-4000-8000-000000000002";
const CT_OPEN = "2822aaaa-0000-4000-8000-000000000001";
const CT_CLAIMED = "2822aaaa-0000-4000-8000-000000000002";
const CT_CLOSED = "2822aaaa-0000-4000-8000-000000000003";
const CT_RESOLVED = "2822aaaa-0000-4000-8000-000000000004";

const CT_ARCHIVED = "2822aaaa-0000-4000-8000-000000000005";

const CT_COMPART = "2822aaaa-0000-4000-8000-000000000006";
const CV_OPEN = "2822aaaa-1111-4000-8000-000000000001";
const CV_CLAIMED = "2822aaaa-1111-4000-8000-000000000002";
const CV_CLOSED = "2822aaaa-1111-4000-8000-000000000003";
const CV_RESOLVED = "2822aaaa-1111-4000-8000-000000000004";
const CV_ARCHIVED = "2822aaaa-1111-4000-8000-000000000005";
const CV_COMPART_1 = "2822aaaa-1111-4000-8000-000000000006";
const CV_COMPART_2 = "2822aaaa-1111-4000-8000-000000000007";
const MSG_COMPART_1 = "2822aaaa-3333-4000-8000-000000000001";
const MSG_COMPART_2 = "2822aaaa-3333-4000-8000-000000000002";
const MSG_REOPENED = "2822aaaa-3333-4000-8000-000000000003";

const CONTROLES: ReadonlyArray<readonly [string, string, string, string]> = [

  [CT_OPEN, CV_OPEN, "aberta", ""],
  [CT_CLAIMED, CV_CLAIMED, "aberta", ""],
  [CT_CLOSED, CV_CLOSED, "encerrada", "resolvida"],
  [CT_RESOLVED, CV_RESOLVED, "resolvida", "resolvida"],
];
const CONTACTS_CONTROL = CONTROLES.map(([ct]) => `'${ct}'`).join(", ");
const ALL_CONTACTS = `${CONTACTS_CONTROL}, '${CT_ARCHIVED}', '${CT_COMPART}'`;
const ALL_CONVERSATIONS = `'${CV_OPEN}', '${CV_CLAIMED}', '${CV_CLOSED}', '${CV_RESOLVED}', '${CV_ARCHIVED}', '${CV_COMPART_1}', '${CV_COMPART_2}'`;

function measure(routine: { antes?: string; depois: string }): Record<string, string> {
  const block = blockOfAppendix();
  const output = sql(`
    begin;
    ${routine.antes ?? ""}
    ${block}
    ${routine.depois}
    rollback;
  `);
  const measurements: Record<string, string> = {};
  for (const row of output.split("\n")) {
    const [key, ...rest] = row.split("|");

    if (key !== undefined && rest.length > 0 && /^[a-z0-9_-]+$/.test(key.trim())) {
      measurements[key.trim()] = rest.join("|").trim();
    }
  }
  return measurements;
}


function requestsNow(contact: string): number {
  const out = sql(`select count(*) from public.demandas where contact_id = '${contact}';`);
  const last = out.split("\n").pop() ?? "";
  if (!/^\d+$/.test(last.trim())) throw new Error(`contagem inesperada: ${out}`);
  return Number(last.trim());
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.messages where conversation_id in (${ALL_CONVERSATIONS});
    delete from public.demanda_conversas where conversation_id in (${ALL_CONVERSATIONS});
    delete from public.demandas where contact_id in (${ALL_CONTACTS});
    delete from public.conversations where id in (${ALL_CONVERSATIONS});
    delete from public.contacts where id in (${ALL_CONTACTS});
    delete from public.channel_sessions where id = '${SESSION_2}';

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT_OPEN}', '${GOV_ORG}', '2822 controle open'),
      ('${CT_CLAIMED}', '${GOV_ORG}', '2822 controle claimed'),
      ('${CT_CLOSED}', '${GOV_ORG}', '2822 controle closed'),
      ('${CT_RESOLVED}', '${GOV_ORG}', '2822 controle resolved'),
      ('${CT_ARCHIVED}', '${GOV_ORG}', '2822 arquivada sem demanda'),
      ('${CT_COMPART}', '${GOV_ORG}', '2822 demanda compartilhada');

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita — mesma forma do
    -- seedGov.
    do $gov$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION_2}', '${GOV_ORG}', 'gov-inv-2822', '\\x00'::bytea);
    exception when unique_violation then null; end $gov$;

    -- Todas nascem 'open'; os estados terminais chegam pelo MESMO comando
    -- nativo da porta de API (fn_service_status), que carimba
    -- status_changed_at/service_closed_at como a produção carimba. Insert à mão
    -- já 'closed' deixaria status_changed_at NULL e o R2 estouraria em
    -- demandas_desfecho_coerente (desfecho = 'resolvida' com fechada_em NULL).
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CV_OPEN}', '${GOV_ORG}', '${CT_OPEN}', '${GOV_SESSION}', 'open'),
      ('${CV_CLAIMED}', '${GOV_ORG}', '${CT_CLAIMED}', '${GOV_SESSION}', 'open'),
      ('${CV_CLOSED}', '${GOV_ORG}', '${CT_CLOSED}', '${GOV_SESSION}', 'open'),
      ('${CV_RESOLVED}', '${GOV_ORG}', '${CT_RESOLVED}', '${GOV_SESSION}', 'open'),
      ('${CV_ARCHIVED}', '${GOV_ORG}', '${CT_ARCHIVED}', '${GOV_SESSION}', 'open'),
      ('${CV_COMPART_1}', '${GOV_ORG}', '${CT_COMPART}', '${GOV_SESSION}', 'open'),
      ('${CV_COMPART_2}', '${GOV_ORG}', '${CT_COMPART}', '${SESSION_2}', 'open');

    -- A demanda compartilhada nasce pelo caminho NATIVO: a mensagem no canal 1
    -- dispara trg_demanda_abre_no_inbound → fn_service_inbound, que cria a
    -- 'inbound', o vínculo e o card (current_demanda_id) sozinho. Nada de
    -- INSERT à mão em demandas — mentiria sobre a origem da linha.
    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, sent_via, body, sent_at)
    values ('${MSG_COMPART_1}', '${GOV_ORG}', '${CV_COMPART_1}', '${GOV_SESSION}', '${CT_COMPART}',
            'text', 'inbound', 'received', 'ai', 'ola, vim falar do meu pedido', clock_timestamp());

    -- O canal 2 entra na MESMA demanda (cap. 5 §5.4: a demanda atravessa
    -- canais). O vínculo e o card do canal 2 são plantados aqui — é o estado
    -- que o backfill vai encontrar —, e a mensagem seguinte tem de REUSAR a
    -- demanda pelo caminho nativo (card + vínculo + revisão), não criar outra.
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id, service_revision)
    select '${GOV_ORG}', d.id, '${CV_COMPART_2}', c.service_revision
      from public.demandas d
      join public.conversations c on c.id = '${CV_COMPART_2}'
     where d.organization_id = '${GOV_ORG}' and d.contact_id = '${CT_COMPART}';
    update public.conversations cv
       set current_demanda_id = d.id
      from public.demandas d
     where cv.id = '${CV_COMPART_2}'
       and d.organization_id = '${GOV_ORG}' and d.contact_id = '${CT_COMPART}';
    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, sent_via, body, sent_at)
    values ('${MSG_COMPART_2}', '${GOV_ORG}', '${CV_COMPART_2}', '${SESSION_2}', '${CT_COMPART}',
            'text', 'inbound', 'received', 'ai', 'mudei de canal, sigo no mesmo pedido', clock_timestamp());

    select public.fn_service_status('${GOV_ORG}', '${CV_CLAIMED}', 'claimed', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_CLOSED}', 'closed', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_RESOLVED}', 'resolved', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_ARCHIVED}', 'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_COMPART_1}', 'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_COMPART_2}', 'archived', null);
  `);
});

describe("baseline backfill does not transform archived conversation into pending", () => {
  it("precondition: the scenario is set up as the test assumes", () => {


    for (const [ct] of CONTROLES) {
      expect(requestsNow(ct), `controle ${ct} não pode ter demanda antes do backfill`).toBe(0);
    }
    expect(requestsNow(CT_ARCHIVED), "a arquivada já tinha demanda antes do backfill").toBe(0);


    expect(requestsNow(CT_COMPART)).toBe(1);
    expect(
      Number(
        sql(`select count(*) from public.demanda_conversas dc
              join public.demandas d on d.id = dc.demanda_id
             where d.contact_id = '${CT_COMPART}';`),
      ),
    ).toBe(2);
    expect(
      sql(`select status from public.conversations where id in ('${CV_COMPART_1}', '${CV_COMPART_2}');`).split("\n"),
    ).toEqual(["archived", "archived"]);
  });

  it("1. control: open/claimed/closed/resolved WITHOUT previous demand continues to become demand", () => {
    const m = measure({
      depois: CONTROLES.map(
        ([ct]) => `
          select 'qtd_${ct}', count(*)::text from public.demandas where contact_id = '${ct}';
          select 'estado_${ct}', coalesce(min(estado), 'sem-demanda') from public.demandas where contact_id = '${ct}';
          select 'desfecho_${ct}', coalesce(min(desfecho::text), 'sem-demanda') from public.demandas where contact_id = '${ct}';
          select 'origem_${ct}', coalesce(min(origem), 'sem-demanda') from public.demandas where contact_id = '${ct}';
        `,
      ).join("\n"),
    });
    for (const [ct, , state, outcome] of CONTROLES) {
      expect(m[`qtd_${ct}`], `conversa ${state} do controle ${ct} ficou sem demanda`).toBe("1");
      expect(m[`estado_${ct}`]).toBe(state);


      expect(m[`desfecho_${ct}`]).toBe(outcome === "" ? "sem-demanda" : outcome);
      expect(m[`origem_${ct}`]).toBe("derivada");
    }
  });

  it("2. the guard: archived conversation WITHOUT previous demand DOES NOT become pending", () => {
    const m = measure({
      depois: `
        select 'qtd', count(*)::text from public.demandas where contact_id = '${CT_ARCHIVED}';
        select 'vinculos', count(*)::text from public.demanda_conversas dc
          join public.demandas d on d.id = dc.demanda_id
         where d.contact_id = '${CT_ARCHIVED}';
      `,
    });
    expect(
      m.qtd,
      "conversa arquivada sem demanda anterior virou demanda derivada — arquivar é operação normal, não pedido de atendimento",
    ).toBe("0");
    expect(m.vinculos).toBe("0");
  });

  it("3. reapplying the backfill (the update.sh of every clone) doesn't change anything", () => {
    const block = blockOfAppendix();
    const output = sql(`
      begin;
      ${block}
      select 'primeira_' || x.rotulo, x.v from (
        select 'total' rotulo, count(*)::text v from public.demandas where contact_id in (${CONTACTS_CONTROL})
        union all
        select 'arquivada', count(*)::text from public.demandas where contact_id = '${CT_ARCHIVED}'
        union all
        select 'compart', count(*)::text from public.demandas where contact_id = '${CT_COMPART}'
      ) x;
      ${block}
      select 'segunda_' || x.rotulo, x.v from (
        select 'total' rotulo, count(*)::text v from public.demandas where contact_id in (${CONTACTS_CONTROL})
        union all
        select 'arquivada', count(*)::text from public.demandas where contact_id = '${CT_ARCHIVED}'
        union all
        select 'compart', count(*)::text from public.demandas where contact_id = '${CT_COMPART}'
      ) x;
      rollback;
    `);
    const measurements: Record<string, string> = {};
    for (const row of output.split("\n")) {
      const [key, value] = row.split("|");
      if (key && value !== undefined && /^[a-z0-9_-]+$/.test(key.trim())) {
        measurements[key.trim()] = value.trim();
      }
    }
    expect(measurements.primeira_total, "a primeira passada derivou as 4 demandas dos controles").toBe("4");
    expect(measurements.segunda_total, "reaplicar dobrou as demandas dos controles").toBe(measurements.primeira_total);
    expect(measurements.segunda_arquivada, "reaplicar derivou demanda para a arquivada").toBe(measurements.primeira_arquivada);
    expect(measurements.primeira_arquivada).toBe("0");
    expect(measurements.segunda_compart, "reaplicar mexeu na demanda compartilhada").toBe(measurements.primeira_compart);
    expect(measurements.primeira_compart).toBe("1");
  });

  it("4. the PREVIOUS demand shared on 2 channels + card remains intact", () => {
    const snapshot = (prefix: string) => `
      select '${prefix}_qtd', count(*)::text from public.demandas where contact_id = '${CT_COMPART}';
      select '${prefix}_id', coalesce(min(d.id::text), 'nenhuma') from public.demandas d where d.contact_id = '${CT_COMPART}';
      select '${prefix}_estado', coalesce(min(d.estado), 'nenhuma') from public.demandas d where d.contact_id = '${CT_COMPART}';
      select '${prefix}_proximo', coalesce(min(d.proximo_passo), 'nulo') from public.demandas d where d.contact_id = '${CT_COMPART}';
      select '${prefix}_vinculos', count(*)::text from public.demanda_conversas dc
        join public.demandas d on d.id = dc.demanda_id
       where d.contact_id = '${CT_COMPART}';
      select '${prefix}_card1', coalesce(max(current_demanda_id::text), 'nulo') from public.conversations where id = '${CV_COMPART_1}';
      select '${prefix}_card2', coalesce(max(current_demanda_id::text), 'nulo') from public.conversations where id = '${CV_COMPART_2}';
      select '${prefix}_msg1', coalesce(max(demanda_id::text), 'nulo') from public.messages where id = '${MSG_COMPART_1}';
      select '${prefix}_msg2', coalesce(max(demanda_id::text), 'nulo') from public.messages where id = '${MSG_COMPART_2}';
    `;
    const m = measure({ antes: snapshot("antes"), depois: snapshot("depois") });
    for (const field of ["qtd", "id", "estado", "proximo", "vinculos", "card1", "card2", "msg1", "msg2"]) {
      expect(
        m[`depois_${field}`],
        `o backfill reescreveu '${field}' da demanda compartilhada — o conserto é na origem, não em dado que já existia`,
      ).toBe(m[`antes_${field}`]);
    }
    expect(m.depois_qtd).toBe("1");
    expect(m.depois_vinculos).toBe("2");
  });

  it("5. new message in the archive reopens via the native path and is created in the right tenant", () => {
    const m = measure({
      depois: `
        insert into public.messages
          (id, organization_id, conversation_id, channel_session_id, contact_id,
           type, direction, status, sent_via, body, sent_at)
        values ('${MSG_REOPENED}', '${GOV_ORG}', '${CV_ARCHIVED}', '${GOV_SESSION}', '${CT_ARCHIVED}',
                'text', 'inbound', 'received', 'ai', 'voltei, preciso disso de novo', clock_timestamp());
        select 'status', status from public.conversations where id = '${CV_ARCHIVED}';
        select 'org_conversa', organization_id::text from public.conversations where id = '${CV_ARCHIVED}';
        select 'qtd', count(*)::text from public.demandas where contact_id = '${CT_ARCHIVED}';
        select 'derivadas', count(*)::text from public.demandas where contact_id = '${CT_ARCHIVED}' and origem = 'derivada';
        select 'inbound_id', id::text from public.demandas
         where contact_id = '${CT_ARCHIVED}' and origem = 'inbound';
        select 'inbound_org', organization_id::text from public.demandas
         where contact_id = '${CT_ARCHIVED}' and origem = 'inbound';
        select 'card', coalesce(max(current_demanda_id::text), 'nulo') from public.conversations where id = '${CV_ARCHIVED}';
        select 'msg', coalesce(max(demanda_id::text), 'nulo') from public.messages where id = '${MSG_REOPENED}';
      `,
    });
    expect(m.status, "a reabertura nativa não tirou a conversa do archived").toBe("open");
    expect(m.org_conversa).toBe(GOV_ORG);
    expect(m.qtd, "a reabertura criou demanda demais — o backfill já tinha inventado uma").toBe("1");
    expect(m.derivadas).toBe("0");
    expect(m.inbound_org, "a demanda da reabertura nasceu noutro tenant").toBe(GOV_ORG);
    expect(m.card, "o card da conversa não aponta para a demanda da reabertura").toBe(m.inbound_id);
    expect(m.msg, "a mensagem reaberta não foi carimbada na demanda da reabertura").toBe(m.inbound_id);
  });
});
