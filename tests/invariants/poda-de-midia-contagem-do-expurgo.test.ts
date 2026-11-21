import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "17650000-0000-4000-8000-000000000001";
const CONTATO = "17650000-0000-4000-8000-000000000002";
const SESSAO = "17650000-0000-4000-8000-000000000003";
const CONVERSA = "17650000-0000-4000-8000-000000000004";
const MSG = "17650000-0000-4000-8000-000000000010";
const PEDIDO = "17650000-0000-4000-8000-000000000120";

/** Caminho de mensagem: determinístico por mensagem (`storagePathFor`). */
const MENSAGEM = `${ORG}/${CONVERSA}/contagem.mp4`;
/** Linhas do expurgo, sem objeto no bucket (nunca entram no passo 2). */
const VELHA_1 = `${ORG}/avatars/expurgo-1.jpg`;
const VELHA_2 = `${ORG}/avatars/expurgo-2.jpg`;
const VELHA_3 = `${ORG}/avatars/expurgo-3.jpg`;
const RECENTE = `${ORG}/avatars/expurgo-recente.jpg`;
const DA_PEDIDO_LGPD = `${ORG}/avatars/expurgo-lgpd.jpg`;

const conta = (q: string) => Number(lastLine(sql(q)));
const naFila = (p: string) =>
  conta(`select count(*) from storage_redaction_queue where object_path = '${p}'`);
const rodar = () =>
  JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`))) as {
    vencidas: number;
    orfas: number;
    expurgadas: number;
  };

/** Linha `deleted` da RETENÇÃO, com a idade que se quer observar. */
function deletadaHa(caminho: string, dias: number, pedido: string | null = null): string {
  return `insert into storage_redaction_queue (organization_id, bucket, object_path, status, attempts, enqueued_at, processed_at, request_id)
          values ('${ORG}', 'whatsapp-media', '${caminho}', 'deleted', 1,
                  now() - interval '${dias} days', now() - interval '${dias} days', ${pedido ? `'${pedido}'` : "null"});`;
}

beforeEach(() => {
  sql(`
    insert into storage.buckets (id, name) values ('whatsapp-media', 'whatsapp-media') on conflict (id) do nothing;
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from storage.objects where name like '${ORG}/%';
    delete from messages where organization_id = '${ORG}';
    delete from conversations where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from contacts where organization_id = '${ORG}';
    delete from lgpd_requests where organization_id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name, media_retention_days)
      values ('${ORG}', 'org-midia-1765', 'Org Midia 1765 LTDA', 'Org Midia 1765', 60)
      on conflict (id) do update set media_retention_days = 60;
    insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
      values ('${PEDIDO}', '${ORG}', 'redact', 'manual', 'contact', now() + interval '15 days')
      on conflict (id) do nothing;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTATO}', '${ORG}', 'Cliente', '+551900001765');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSAO}', '${ORG}', 'midia-1765', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSA}', '${ORG}', '${CONTATO}', '${SESSAO}', 'open', false);
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
      values ('${MSG}', '${ORG}', '${CONVERSA}', '${SESSAO}', '${CONTATO}', 'video', 'inbound', 'delivered',
              'a mensagem que já perdeu o arquivo', 'external_device', now() - interval '100 days', now() - interval '100 days', '${MENSAGEM}');
  `);
});

describe("fn_enfileirar_midia_vencida — a contagem do expurgo (0435)", () => {
  it("expurgadas bate com as linhas que saíram da fila — no valor, não na presença", () => {
    sql(deletadaHa(VELHA_1, 100));
    sql(deletadaHa(VELHA_2, 120));
    sql(deletadaHa(VELHA_3, 91));
    sql(deletadaHa(RECENTE, 10));

    const r = rodar();

    // As três velhas saíram, a recente ficou: a contagem é a diferença real.
    expect(r.expurgadas).toBe(3);
    expect(naFila(VELHA_1)).toBe(0);
    expect(naFila(VELHA_2)).toBe(0);
    expect(naFila(VELHA_3)).toBe(0);
    expect(naFila(RECENTE)).toBe(1);
  });

  it("a rodada que SÓ expurgou devolve vencidas e orfas zerados com expurgadas > 0", () => {
    sql(`update messages set media_storage_path = null where id = '${MSG}';`);
    sql(deletadaHa(VELHA_1, 100));
    sql(deletadaHa(VELHA_2, 100));

    const r = rodar();

    expect(r.vencidas).toBe(0);
    expect(r.orfas).toBe(0);
    expect(r.expurgadas).toBe(2);
  });

  it("a linha deleted de pedido LGPD não entra na contagem — ela não é expurgada", () => {
    sql(deletadaHa(DA_PEDIDO_LGPD, 100, PEDIDO));
    sql(deletadaHa(VELHA_1, 100));

    const r = rodar();

    expect(r.expurgadas).toBe(1);
    expect(naFila(DA_PEDIDO_LGPD)).toBe(1);
  });

  it("a segunda chamada expurga 0: a contagem é desta chamada, não da fila toda", () => {
    sql(deletadaHa(VELHA_1, 100));
    sql(deletadaHa(VELHA_2, 100));

    expect(rodar().expurgadas).toBe(2);
    expect(rodar().expurgadas).toBe(0);
  });

  it("o retorno tem os três campos, e a lei do congelado continua satisfeita", () => {
    rodar(); // a primeira chamada enfileira a vencida do fixture
    const segunda = rodar();

    // `toEqual` exato, agora com o campo novo: o retorno CRESCEU em chave, e o
    // `expurgadas` é 0 porque este fixture não tem linha `deleted` vencida.
    expect(segunda).toEqual({ vencidas: 0, orfas: 0, expurgadas: 0 });
    // E o objeto que o congelado espera (agora com a chave nova) também bate.
    expect({ vencidas: segunda.vencidas, orfas: segunda.orfas }).toEqual({
      vencidas: 0,
      orfas: 0,
    });
  });
});
