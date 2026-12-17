import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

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



const CT_WITH_REQUEST = "0392cccc-0000-4000-8000-000000000001";
const CV_WITH_REQUEST = "0392cccc-1111-4000-8000-000000000001";

const CTWITHOUTDEMANDA = "0392cccc-0000-4000-8000-000000000002";
const CVWITHOUTDEMANDA = "0392cccc-1111-4000-8000-000000000002";

const CT_REOPENED = "0392cccc-0000-4000-8000-000000000003";
const CV_REOPENED = "0392cccc-1111-4000-8000-000000000003";

const REQUEST_DUPLICATE = "0392cccc-2222-4000-8000-000000000001";
const REQUEST_HISTORICA = "0392cccc-2222-4000-8000-000000000002";
const REQUEST_INBOUND_NEW = "0392cccc-2222-4000-8000-000000000003";

function requestsAfterOfReaplicar(contact: string): number {
  const output = sql(`
    begin;
    ${blockOfAppendix()}
    select count(*) from public.demandas where contact_id = '${contact}';
    rollback;
  `);
  const numbers = output
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^\d+$/.test(l));
  const last = numbers[numbers.length - 1];
  if (last === undefined) {
    throw new Error(`nenhuma contagem na saída do psql: ${output}`);
  }
  return Number(last);
}

function requestsNow(contact: string): number {
  return Number(
    lastLine(sql(`select count(*) from public.demandas where contact_id = '${contact}';`)),
  );
}

beforeAll(() => {
  seedGov();
  const contacts = `'${CT_WITH_REQUEST}', '${CTWITHOUTDEMANDA}', '${CT_REOPENED}'`;
  const conversations = `'${CV_WITH_REQUEST}', '${CVWITHOUTDEMANDA}', '${CV_REOPENED}'`;
  sql(`
    delete from public.demanda_conversas where conversation_id in (${conversations});
    delete from public.demandas where contact_id in (${contacts});
    delete from public.messages where conversation_id in (${conversations});
    delete from public.conversations where id in (${conversations});
    delete from public.contacts where id in (${contacts});

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT_WITH_REQUEST}', '${GOV_ORG}', 'Update nao reduplica - com demanda'),
      ('${CTWITHOUTDEMANDA}', '${GOV_ORG}', 'Update nao reduplica - sem demanda'),
      ('${CT_REOPENED}', '${GOV_ORG}', 'Update nao reduplica - reaberta');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CV_WITH_REQUEST}', '${GOV_ORG}', '${CT_WITH_REQUEST}', '${GOV_SESSION}', 'open'),
      ('${CVWITHOUTDEMANDA}', '${GOV_ORG}', '${CTWITHOUTDEMANDA}', '${GOV_SESSION}', 'open'),
      ('${CV_REOPENED}', '${GOV_ORG}', '${CT_REOPENED}', '${GOV_SESSION}', 'open');

    -- Só o primeiro recebe mensagem: é o trigger da 0138 quem abre a demanda,
    -- pelo mesmo caminho que a entrada real usa (nada de INSERT à mão em
    -- demandas, que mentiria sobre a origem da linha).
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, sent_via, body, sent_at)
    values ('${GOV_ORG}', '${CV_WITH_REQUEST}', '${GOV_SESSION}', '${CT_WITH_REQUEST}',
            'text', 'inbound', 'received', 'ai', 'quero saber do meu pedido', now());

    -- A conversa reaberta: a derivada do backfill original (encerrada, e mais
    -- VELHA) e a 'inbound' que o trigger abriu quando o cliente voltou a falar.
    -- Plantadas à mão porque o backfill original não existe mais para rodar:
    -- o que importa aqui é a ORDEM de nascimento, que é o que a cura lê.
    insert into public.demandas
      (id, organization_id, contact_id, aberta_em, origem, estado, dono_kind,
       desfecho, fechada_em, created_at)
    values ('${REQUEST_HISTORICA}', '${GOV_ORG}', '${CT_REOPENED}', now() - interval '3 days',
            'derivada', 'resolvida', 'ia', 'resolvida', now() - interval '2 days',
            now() - interval '2 days');
    insert into public.demandas (id, organization_id, contact_id, origem, estado, dono_kind)
    values ('${REQUEST_INBOUND_NEW}', '${GOV_ORG}', '${CT_REOPENED}', 'inbound', 'aberta', 'ia');
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id) values
      ('${GOV_ORG}', '${REQUEST_HISTORICA}', '${CV_REOPENED}'),
      ('${GOV_ORG}', '${REQUEST_INBOUND_NEW}', '${CV_REOPENED}');
  `);
});

describe("re-applying the baseline (update.sh from a clone) does not reduplicate demand", () => {
  it("precondition: the input trigger opened ONE demand, and the other contact has no", () => {
    expect(requestsNow(CT_WITH_REQUEST)).toBe(1);
    expect(requestsNow(CTWITHOUTDEMANDA)).toBe(0);
    expect(requestsNow(CT_REOPENED)).toBe(2);
  });

  it("1. the extracted block is LIVE: derives demand for conversation that has no", () => {
    expect(requestsAfterOfReaplicar(CTWITHOUTDEMANDA)).toBe(1);
  });

  it("2. and DO NOT derive a second one for the conversation that the trigger has already covered", () => {


    expect(requestsAfterOfReaplicar(CT_WITH_REQUEST)).toBe(1);
  });

  it("3. and CURE the clone that already duplicated before the guard existed", () => {
    sql(`
      insert into public.demandas
        (id, organization_id, contact_id, aberta_em, origem, estado, dono_kind)
      select '${REQUEST_DUPLICATE}', '${GOV_ORG}', '${CT_WITH_REQUEST}', c.created_at,
             'derivada', 'aberta', 'ia'
        from public.conversations c where c.id = '${CV_WITH_REQUEST}';
      insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
        values ('${GOV_ORG}', '${REQUEST_DUPLICATE}', '${CV_WITH_REQUEST}');
    `);
    try {
      expect(requestsNow(CT_WITH_REQUEST)).toBe(2);
      expect(requestsAfterOfReaplicar(CT_WITH_REQUEST)).toBe(1);
    } finally {
      sql(`delete from public.demandas where id = '${REQUEST_DUPLICATE}';`);
    }
  });

  it("4. and DO NOT delete the legitimate derivative, older than the 'inbound' of the same conversation", () => {
    expect(requestsAfterOfReaplicar(CT_REOPENED)).toBe(2);
  });
});
