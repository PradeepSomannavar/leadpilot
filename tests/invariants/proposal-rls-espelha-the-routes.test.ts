import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_CONTACT_1, GOV_MANAGER, GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";

const DRAFT = "cccccccc-9999-4000-8000-00000000c001";
const SENT = "cccccccc-9999-4000-8000-00000000c002";
const DISCARD = "cccccccc-9999-4000-8000-00000000c003";
const ITEM_DRAFT = "cccccccc-9999-4000-8000-00000000c011";
const ITEM_SENT = "cccccccc-9999-4000-8000-00000000c012";
const CREATED = "cccccccc-9999-4000-8000-00000000c021";


function how(userId: string, dml: string): number | "negado" {
  try {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      with w as (${dml} returning 1) select count(*) from w;
    `);
    return Number(out.split("\n").pop());
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? "";
    if (/row-level security|proposta_transicao_negada|proposta_envio_e_do_servidor/.test(stderr)) return "negado";
    throw err;
  }
}

function status(id: string): string {
  return sql(`select coalesce((select status from public.crm_proposals where id = '${id}'), 'apagada');`);
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.crm_proposals where id in ('${DRAFT}', '${SENT}', '${DISCARD}', '${CREATED}');
    insert into public.crm_proposals (id, organization_id, contact_id, titulo, status, numero, ano, sent_at, pdf_path)
    values
      ('${DRAFT}', '${GOV_ORG}', '${GOV_CONTACT_1}', 'rascunho', 'rascunho', null, null, null, null),
      ('${SENT}', '${GOV_ORG}', '${GOV_CONTACT_1}', 'enviada', 'enviada', 9001, 2026, now(), '${GOV_ORG}/${SENT}.pdf'),
      ('${DISCARD}', '${GOV_ORG}', '${GOV_CONTACT_1}', 'para descartar', 'rascunho', null, null, null, null);
    insert into public.crm_proposal_items (id, proposal_id, organization_id, descricao, quantidade, preco_unitario_cents, position)
    values
      ('${ITEM_DRAFT}', '${DRAFT}', '${GOV_ORG}', 'item', 1, 1000, 1000),
      ('${ITEM_SENT}', '${SENT}', '${GOV_ORG}', 'item', 1, 1000, 1000);
  `);
});

describe("proposal sent: no session deletes or rewrites", () => {
  it("⭐ agent does not delete the proposal sent", () => {
    expect(how(GOV_AGENT_A, `delete from public.crm_proposals where id = '${SENT}'`)).toBe(0);
    expect(status(SENT)).toBe("enviada");
  });

  it("⭐ agent does not return the draft or change its value", () => {
    expect(how(GOV_AGENT_A, `update public.crm_proposals set status = 'rascunho' where id = '${SENT}'`)).toBe("negado");
    expect(how(GOV_AGENT_A, `update public.crm_proposals set total_cents = 1 where id = '${SENT}'`)).toBe("negado");
  });

  it("⭐ agent does not change the item in a submitted proposal", () => {
    expect(how(GOV_AGENT_A, `update public.crm_proposal_items set preco_unitario_cents = 1 where id = '${ITEM_SENT}'`)).toBe(0);
    expect(how(GOV_AGENT_A, `delete from public.crm_proposal_items where id = '${ITEM_SENT}'`)).toBe(0);
  });

  it("agent DECIDES the sent one (the /decide route is agent) — positive control", () => {
    expect(
      how(GOV_AGENT_A, `update public.crm_proposals set status = 'aceita', decided_at = now() where id = '${SENT}'`),
    ).toBe(1);
    sql(`update public.crm_proposals set status = 'enviada', decided_at = null where id = '${SENT}';`);
  });
});

describe("draft: agent edits, only the server sends, only the manager discards", () => {
  it("agent edits the draft and its items — positive control", () => {
    expect(how(GOV_AGENT_A, `update public.crm_proposals set titulo = 'editado' where id = '${DRAFT}'`)).toBe(1);
    expect(how(GOV_AGENT_A, `update public.crm_proposal_items set quantidade = 2 where id = '${ITEM_DRAFT}'`)).toBe(1);
  });

  it("⭐ agent does not mark the draft as accepted or sent, nor does it number it", () => {
    expect(how(GOV_AGENT_A, `update public.crm_proposals set status = 'aceita' where id = '${DRAFT}'`)).toBe("negado");
    expect(how(GOV_AGENT_A, `update public.crm_proposals set status = 'enviada' where id = '${DRAFT}'`)).toBe("negado");
    expect(how(GOV_AGENT_A, `update public.crm_proposals set numero = 1, ano = 2026 where id = '${DRAFT}'`)).toBe("negado");
    expect(status(DRAFT)).toBe("rascunho");
  });

  it("⭐ discarding is a manager's task (the DELETE route requires a manager): agent does not cancel or delete", () => {
    expect(how(GOV_AGENT_A, `update public.crm_proposals set status = 'cancelada' where id = '${DISCARD}'`)).toBe("negado");
    expect(how(GOV_AGENT_A, `delete from public.crm_proposals where id = '${DISCARD}'`)).toBe(0);
    expect(how(GOV_MANAGER, `update public.crm_proposals set status = 'cancelada' where id = '${DISCARD}'`)).toBe(1);
  });

  it("viewer doesn't write anything", () => {
    expect(how(GOV_VIEWER, `update public.crm_proposals set titulo = 'x' where id = '${DRAFT}'`)).toBe(0);
  });
});

describe("create: just draft, without sending anything", () => {
  it("⭐ agent does not create a proposal that has already been sent or has a file indicated", () => {
    expect(
      how(GOV_AGENT_A, `insert into public.crm_proposals (organization_id, titulo, status) values ('${GOV_ORG}', 'x', 'enviada')`),
    ).toBe("negado");


    expect(
      how(GOV_AGENT_A, `insert into public.crm_proposals (organization_id, titulo, pdf_path) values ('${GOV_ORG}', 'x', 'outra-org/p.pdf')`),
    ).toBe("negado");
  });

  it("agent creates draft (POST route is agent) — positive control", () => {
    expect(
      how(GOV_AGENT_A, `insert into public.crm_proposals (id, organization_id, titulo) values ('${CREATED}', '${GOV_ORG}', 'novo')`),
    ).toBe(1);
  });
});
