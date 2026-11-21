import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const CT = "aeaf1111-0000-4000-8000-000000000001";
const CV = "aeaf2222-0000-4000-8000-000000000001";

function contaDemandas(extra = ""): number {
  const out = sql(`select count(*) from public.demandas where contact_id = '${CT}' ${extra};`);
  return Number(lastLine(out));
}

function inbound(corpo: string): void {
  sql(`insert into public.messages
        (organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, sent_at)
       values ('${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
               'text', 'inbound', 'received', 'ai', '${corpo}', now());`);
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

describe("demanda nasce e morre no ponto de entrada", () => {
  it("comeca sem demanda alguma (senao o teste passaria por inercia)", () => {
    expect(contaDemandas()).toBe(0);
  });

  it("1. mensagem do cliente ABRE a demanda, com origem e dono declarados", () => {
    inbound("oi preciso de ajuda");
    expect(contaDemandas()).toBe(1);
    const linha = lastLine(
      sql(`select origem || '|' || dono_kind || '|' || estado
             from public.demandas where contact_id = '${CT}';`),
    );
    // Dono NUNCA vazio (cap. 5 §5.3): sem ninguem, o dono e a automacao.
    expect(linha).toBe("inbound|ia|aberta");
  });

  it("2. a segunda mensagem NAO duplica a demanda", () => {
    inbound("ainda estou aqui");
    expect(contaDemandas()).toBe(1);
  });

  it("3. encerrar a conversa preserva a demanda sem inventar desfecho", () => {
    sql(`update public.conversations set status = 'resolved' where id = '${CV}';`);
    expect(contaDemandas("and fechada_em is not null")).toBe(0);
    expect(contaDemandas("and proximo_passo is not null and desfecho is null")).toBe(1);
  });

  it("4. mensagem DEPOIS do fechamento abre uma demanda NOVA", () => {
    inbound("voltei com outro problema");
    expect(contaDemandas()).toBe(2);
    expect(contaDemandas("and fechada_em is null")).toBe(2);
  });

  it("5. mensagem NOSSA nao abre demanda — so o cliente traz demanda", () => {
    sql(`update public.demandas set estado = 'resolvida', desfecho = 'resolvida',
           fechada_em = now() where contact_id = '${CT}' and fechada_em is null;`);
    expect(contaDemandas("and fechada_em is null")).toBe(0);

    sql(`insert into public.messages
          (organization_id, conversation_id, channel_session_id, contact_id,
           type, direction, status, sent_via, body, sent_at)
         values ('${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
                 'text', 'outbound', 'sent', 'ai', 'ola', now());`);
    // Com ZERO demanda aberta, uma mensagem nossa não pode criar uma.
    expect(contaDemandas()).toBe(2);
    expect(contaDemandas("and fechada_em is null")).toBe(0);
  });
});
