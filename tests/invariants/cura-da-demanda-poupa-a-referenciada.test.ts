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
    throw new Error(`marcador ${MARCADOR_START} não encontrado em supabase/baseline.sql`);
  }
  const end = baseline.indexOf(MARCADOR_NEXT, start + MARCADOR_START.length);
  const block = end < 0 ? baseline.slice(start) : baseline.slice(start, end);
  if (!/delete from public\.demandas d/.test(block)) {
    throw new Error("bloco extraído não contém a auto-cura (extração quebrada)");
  }
  return block;
}


const CASES = [
  { caso: "controle", ct: "0392dddd-0000-4000-8000-000000000001", cv: "0392dddd-1111-4000-8000-000000000001", dup: "0392dddd-2222-4000-8000-000000000001" },
  { caso: "vigente", ct: "0392dddd-0000-4000-8000-000000000002", cv: "0392dddd-1111-4000-8000-000000000002", dup: "0392dddd-2222-4000-8000-000000000002" },
  { caso: "mensagem", ct: "0392dddd-0000-4000-8000-000000000003", cv: "0392dddd-1111-4000-8000-000000000003", dup: "0392dddd-2222-4000-8000-000000000003" },
  { caso: "checkpoint", ct: "0392dddd-0000-4000-8000-000000000004", cv: "0392dddd-1111-4000-8000-000000000004", dup: "0392dddd-2222-4000-8000-000000000004" },
] as const;
const [CONTROL, CURRENT, MESSAGE, CHECKPOINT] = CASES;
const REFERENCIADAS = [CURRENT, MESSAGE, CHECKPOINT];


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
  if (last === undefined) throw new Error(`nenhuma contagem na saída do psql: ${output}`);
  return Number(last);
}

function count(query: string): number {
  return Number(lastLine(sql(query)));
}

beforeAll(() => {
  seedGov();
  const contacts = CASES.map((c) => `'${c.ct}'`).join(", ");
  const conversations = CASES.map((c) => `'${c.cv}'`).join(", ");
  sql(`
    delete from public.lead_checkpoints where contact_id in (${contacts});
    delete from public.demanda_conversas where conversation_id in (${conversations});
    delete from public.demandas where contact_id in (${contacts});
    delete from public.messages where conversation_id in (${conversations});
    delete from public.conversations where id in (${conversations});
    delete from public.contacts where id in (${contacts});
  `);


  for (const c of CASES) {
    sql(`
      insert into public.contacts (id, organization_id, display_name)
        values ('${c.ct}', '${GOV_ORG}', 'Cura poupa referenciada - ${c.caso}');
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${c.cv}', '${GOV_ORG}', '${c.ct}', '${GOV_SESSION}', 'open');
      insert into public.messages
        (organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, sent_at)
      values ('${GOV_ORG}', '${c.cv}', '${GOV_SESSION}', '${c.ct}',
              'text', 'inbound', 'received', 'ai', 'oi', now());
      insert into public.demandas
        (id, organization_id, contact_id, aberta_em, origem, estado, dono_kind)
      select '${c.dup}', '${GOV_ORG}', '${c.ct}', cv.created_at, 'derivada', 'aberta', 'ia'
        from public.conversations cv where cv.id = '${c.cv}';
      insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
        values ('${GOV_ORG}', '${c.dup}', '${c.cv}');
    `);
  }


  sql(`
    update public.conversations set current_demanda_id = '${CURRENT.dup}' where id = '${CURRENT.cv}';
    update public.messages set demanda_id = '${MESSAGE.dup}' where conversation_id = '${MESSAGE.cv}';
    insert into public.lead_checkpoints (organization_id, contact_id, conversation_id, demanda_id)
      values ('${GOV_ORG}', '${CHECKPOINT.ct}', '${CHECKPOINT.cv}', '${CHECKPOINT.dup}');
  `);
});

describe("the self-healing of 0392 saves the duplicate that is already a reference", () => {
  it("precondition: each contact has the 'inbound' trigger and the duplicate", () => {
    for (const c of CASES) {
      expect(count(`select count(*) from public.demandas where contact_id = '${c.ct}';`)).toBe(2);
    }

    expect(
      count(`
        select (select count(*) from public.conversations where current_demanda_id = '${CONTROL.dup}')
             + (select count(*) from public.messages where demanda_id = '${CONTROL.dup}');
      `),
    ).toBe(0);
  });

  it("control: the duplicate that no one references leaves", () => {
    expect(requestsAfterOfReaplicar(CONTROL.ct)).toBe(1);
  });

  it.each(REFERENCIADAS)("the referenced duplicate is ($case)", ({ ct, dup }) => {

    expect(
      count(`
        select (select count(*) from public.conversations where current_demanda_id = '${dup}')
             + (select count(*) from public.messages where demanda_id = '${dup}')
             + (select count(*) from public.lead_checkpoints where demanda_id = '${dup}');
      `),
    ).toBeGreaterThan(0);

    expect(requestsAfterOfReaplicar(ct)).toBe(2);
  });
});
