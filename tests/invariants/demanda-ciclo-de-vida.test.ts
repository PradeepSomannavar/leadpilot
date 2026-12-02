import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const CT = "aeaf1111-0000-4000-8000-000000000001";
const CV = "aeaf2222-0000-4000-8000-000000000001";

function accountRequests(extra = ""): number {
  const out = sql(`select count(*) from public.demandas where contact_id = '${CT}' ${extra};`);
  return Number(lastLine(out));
}

function inbound(body: string): void {
  sql(`insert into public.messages
        (organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, sent_at)
       values ('${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
               'text', 'inbound', 'received', 'ai', '${body}', now());`);
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.demanda_conversas where conversation_id = '${CV}';
    delete from public.demandas where contact_id = '${CT}';
    delete from public.messages where conversation_id = '${CV}';
    delete from public.conversations where id = '${CV}';
    delete from public.contacts where id = '${CT}';
    insert into public.contacts (id, organization_id, display_name)
      values ('${CT}', '${GOV_ORG}', 'Ciclo de vida da demanda');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CV}', '${GOV_ORG}', '${CT}', '${GOV_SESSION}', 'open');
  `);
});

describe("demand is born and dies at the point of entry", () => {
  it("starts without any demand (otherwise the test would pass due to inertia)", () => {
    expect(accountRequests()).toBe(0);
  });

  it("1. message from the customer OPENS the demand, with declared origin and owner", () => {
    inbound("oi preciso de ajuda");
    expect(accountRequests()).toBe(1);
    const row = lastLine(
      sql(`select origem || '|' || dono_kind || '|' || estado
             from public.demandas where contact_id = '${CT}';`),
    );

    expect(row).toBe("inbound|ia|aberta");
  });

  it("2. the second message DOES NOT double the demand", () => {
    inbound("ainda estou aqui");
    expect(accountRequests()).toBe(1);
  });

  it("3. ending the conversation preserves the demand without inventing an outcome", () => {
    sql(`update public.conversations set status = 'resolved' where id = '${CV}';`);
    expect(accountRequests("and fechada_em is not null")).toBe(0);
    expect(accountRequests("and proximo_passo is not null and desfecho is null")).toBe(1);
  });

  it("4. message AFTER closing opens a NEW demand", () => {
    inbound("voltei com outro problema");
    expect(accountRequests()).toBe(2);
    expect(accountRequests("and fechada_em is null")).toBe(2);
  });

  it("5. OUR message does not create demand — only the customer brings demand", () => {
    sql(`update public.demandas set estado = 'resolvida', desfecho = 'resolvida',
           fechada_em = now() where contact_id = '${CT}' and fechada_em is null;`);
    expect(accountRequests("and fechada_em is null")).toBe(0);

    sql(`insert into public.messages
          (organization_id, conversation_id, channel_session_id, contact_id,
           type, direction, status, sent_via, body, sent_at)
         values ('${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
                 'text', 'outbound', 'sent', 'ai', 'ola', now());`);

    expect(accountRequests()).toBe(2);
    expect(accountRequests("and fechada_em is null")).toBe(0);
  });
});
