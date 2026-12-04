import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "03910000-0000-4000-8000-00000000000a";
const SESSION = "03910000-0000-4000-8000-0000000000c5";
const VIA_SCREEN = "03910000-1111-4000-8000-000000000001";
const VIA_ORDER = "03910000-1111-4000-8000-000000000002";
const NEIGHBOR = "03910000-1111-4000-8000-000000000003";
const CONVERSATION: Record<string, string> = {
  [VIA_SCREEN]: "03910000-2222-4000-8000-000000000001",
  [VIA_ORDER]: "03910000-2222-4000-8000-000000000002",
  [NEIGHBOR]: "03910000-2222-4000-8000-000000000003",
};

const NAME = "Bruno Almeida Feliz";
const CPF = "52998224725";

beforeAll(() => {
  const byContact = [VIA_SCREEN, VIA_ORDER, NEIGHBOR]
    .map(
      (c, i) => `
    insert into public.contacts (id, organization_id, name, display_name)
      values ('${c}', '${ORG}', '${NAME}', '${NAME}');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, last_message_preview, metadata)
      values ('${CONVERSATION[c]}', '${ORG}', '${c}', '${SESSION}', 'open', 'meu cpf é ${CPF}', '{"push_name":"${NAME}"}'::jsonb);
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, media_storage_path)
    values
      ('${ORG}', '${CONVERSATION[c]}', '${SESSION}', '${c}', 'text', 'inbound', 'received', 'crm', 'sou ${NAME}, cpf ${CPF}', null),
      ('${ORG}', '${CONVERSATION[c]}', '${SESSION}', '${c}', 'image', 'inbound', 'received', 'crm', 'foto do documento', '${ORG}/doc-${i}.jpg');
    insert into public.lead_checkpoints (organization_id, contact_id, rolling_summary, commitments, next_action)
      values ('${ORG}', '${c}', '${NAME} informou o CPF ${CPF}', '["ligar para ${NAME}"]'::jsonb, 'confirmar com ${NAME}');`,
    )
    .join("\n");
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-conversas-0391', 'LGPD Conversas', 'LGPD Conversas');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'lgpd-conversas-0391', '\\x00'::bytea);
    ${byContact}
  `);
});


function residuo(contact: string): string {
  return sql(`
    select string_agg(onde, ',' order by onde) from (
      select 'messages' as onde from public.messages
       where conversation_id = '${CONVERSATION[contact]}'
         and (body ilike '%${CPF}%' or body ilike '%Bruno%' or media_storage_path is not null)
      union
      select 'conversations' from public.conversations
       where id = '${CONVERSATION[contact]}'
         and (last_message_preview is not null or metadata <> '{}'::jsonb)
      union
      select 'lead_checkpoints' from public.lead_checkpoints
       where contact_id = '${contact}'
         and (rolling_summary ilike '%Bruno%' or commitments::text ilike '%Bruno%' or next_action is not null)
    ) r;
  `);
}

function queue(contact: string): string {
  const i = [VIA_SCREEN, VIA_ORDER, NEIGHBOR].indexOf(contact);
  return sql(`
    select count(*) from public.storage_redaction_queue
     where bucket = 'whatsapp-media' and object_path = '${ORG}/doc-${i}.jpg' and status = 'pending';
  `);
}

describe("anonymize redacts messages, conversation, and agent summary", () => {
  it("BEFORE: name and CPF are in all three places, in all three contacts (positive control)", () => {
    for (const c of [VIA_SCREEN, VIA_ORDER, NEIGHBOR]) {
      expect(residuo(c)).toBe("conversations,lead_checkpoints,messages");
    }
  });

  it("⭐ via SCREEN: the same UPDATE from fn_lgpd_anonymize_contact redacts everything and queues the media", () => {
    sql(`
      update public.contacts set
        name = null,
        display_name = 'Contato Anonimizado #03910000',
        email = null, phone_number = null, cpf_encrypted = null, cpf_hash = null, birthdate = null,
        is_anonymized = true, anonymized_at = now(), updated_at = now()
      where organization_id = '${ORG}' and id = '${VIA_SCREEN}';
    `);
    expect(residuo(VIA_SCREEN)).toBe("");

    expect(queue(VIA_SCREEN)).toBe("1");
  });

  it("⭐ by formal REQUEST: the agent's summary is also written (before, no path reached it)", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${VIA_ORDER}', null);`);
    expect(residuo(VIA_ORDER)).toBe("");
    expect(queue(VIA_ORDER)).toBe("1");
  });

  it("the message continues to exist — compose it, do not delete it (the conversation maintains the timeline)", () => {
    expect(
      sql(`select count(*) from public.messages where conversation_id = '${CONVERSATION[VIA_SCREEN]}';`),
    ).toBe("2");
  });

  it("normal editing of the contact DOES NOT redact — the trigger is the change, not at all UPDATE", () => {
    sql(`update public.contacts set display_name = 'Bruno A. Feliz' where id = '${NEIGHBOR}';`);
    expect(residuo(NEIGHBOR)).toBe("conversations,lead_checkpoints,messages");
    expect(queue(NEIGHBOR)).toBe("0");
  });
});
