import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "03911000-0000-4000-8000-00000000000a";
const SESSION = "03911000-0000-4000-8000-0000000000c5";
const CONTACT = "03911000-1111-4000-8000-000000000001";
const CONVERSATION = "03911000-2222-4000-8000-000000000001";

function cure(): void {
  const dir = join(process.cwd(), "supabase/migrations");
  const file = readdirSync(dir).find((n) => /_0391_/.test(n));
  if (!file) throw new Error("migration 0391 não encontrada");
  const migration = readFileSync(join(dir, file), "utf8");
  sql(migration.slice(migration.indexOf("-- Cura:")));
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-cura-0391', 'LGPD Cura', 'LGPD Cura');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'lgpd-cura-0391', '\\x00'::bytea);
    insert into public.contacts (id, organization_id, name, display_name)
      values ('${CONTACT}', '${ORG}', 'Carla Nunes', 'Carla Nunes');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, last_message_preview)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', 'sou a Carla');
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, media_storage_path)
    values ('${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'image', 'inbound', 'received', 'crm', 'sou a Carla', '${ORG}/antiga.jpg');
    update public.contacts set name = null, display_name = 'Contato Anonimizado #03911000',
           is_anonymized = true, anonymized_at = now(), updated_at = now()
     where id = '${CONTACT}';
  `);

  sql(`
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, media_storage_path, created_at)
    values ('${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'image', 'inbound', 'received', 'crm',
            'voltei, quero orçamento', '${ORG}/nova.jpg', now() + interval '1 minute');
    update public.conversations set last_message_preview = 'voltei, quero orçamento',
           last_message_at = now() + interval '1 minute'
     where id = '${CONVERSATION}';
  `);
});

describe("0391's cure stops at anonymized_at", () => {
  it("control: the BEFORE anonymization message is already written (by the trigger)", () => {
    expect(sql(`select count(*) from public.messages where conversation_id = '${CONVERSATION}' and body = 'sou a Carla';`)).toBe("0");
  });

  it("⭐ reapplying the cure (update.sh) saves the message, preview and media AFTER", () => {
    cure();
    cure();
    expect(
      sql(`select count(*) from public.messages where conversation_id = '${CONVERSATION}' and body = 'voltei, quero orçamento' and media_storage_path = '${ORG}/nova.jpg';`),
    ).toBe("1");
    expect(sql(`select last_message_preview from public.conversations where id = '${CONVERSATION}';`)).toBe("voltei, quero orçamento");
    expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${ORG}/nova.jpg';`)).toBe("0");
  });
});
