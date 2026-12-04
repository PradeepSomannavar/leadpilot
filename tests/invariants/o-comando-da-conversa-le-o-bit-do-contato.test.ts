import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "aaaaaaaa-0000-4000-8000-00000000d101";
const SESS = "aaaaaaaa-0000-4000-8000-00000000d102";
const C_1 = "aaaaaaaa-0000-4000-8000-00000000d1c1";
const C_2 = "aaaaaaaa-0000-4000-8000-00000000d1c2";
const V_1 = "aaaaaaaa-0000-4000-8000-00000000d1e1";
const V_2 = "aaaaaaaa-0000-4000-8000-00000000d1e2";

const AGENT = "aaaaaaaa-0000-4000-8000-00000000d1a1";
const VERSION = "aaaaaaaa-0000-4000-8000-00000000d1a2";

function seed() {
  sql(`
    delete from conversations where organization_id = '${ORG}';
    delete from contacts where organization_id = '${ORG}';
    delete from ai_agent_versions where organization_id = '${ORG}';
    delete from ai_agents where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from organizations where id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'bit-do-contato-2739', 'Bit LTDA', 'Bit');
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${SESS}', '${ORG}', '\\x00', 'bit-2739');
    insert into ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG}', 'Bit', 'prompt');
    insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
      values ('${VERSION}', '${ORG}', '${AGENT}', 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', '${SESS}', 'published', now());
    update ai_agents set published_version_id = '${VERSION}' where id = '${AGENT}';
    insert into contacts (id, organization_id, force_human, is_blocked)
      values ('${C_1}', '${ORG}', false, false), ('${C_2}', '${ORG}', false, false);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${V_1}', '${ORG}', '${C_1}', '${SESS}', 'open');
  `);
}

const commandOfConversation = (id: string): string =>
  lastLine(
    sql(`select public.comando_da_conversa(c) from public.conversations c where c.id = '${id}'`),
  );

const bitOfConversation = (id: string): boolean =>
  lastLine(sql(`select c.contato_trava_humano::text from public.conversations c where c.id = '${id}'`)) ===
  "true";

describe("conversation command reads contact bit (#2739)", () => {
  it("⭐ the contact changes force_human/is_blocked and the CONVERSATION changes along with it, without touching it", () => {
    seed();
    expect(commandOfConversation(V_1), "contato limpo → automático").toBe("automatico");

    sql(`update public.contacts set force_human = true where id = '${C_1}'`);
    expect(commandOfConversation(V_1), "force_human=true não chegou à conversa").toBe("aguardando");
    expect(bitOfConversation(V_1)).toBe(true);

    sql(`update public.contacts set force_human = false, is_blocked = true where id = '${C_1}'`);
    expect(commandOfConversation(V_1), "is_blocked=true não chegou à conversa").toBe("aguardando");
    expect(bitOfConversation(V_1)).toBe(true);

    sql(`update public.contacts set is_blocked = false where id = '${C_1}'`);
    expect(commandOfConversation(V_1), "o contato voltou limpo e a conversa ficou travada").toBe(
      "automatico",
    );
    expect(bitOfConversation(V_1)).toBe(false);
  });

  it("⭐ changing the CONTACT of the conversation changes the lock together (and the previous one comes off)", () => {
    seed();
    sql(`update public.contacts set force_human = true where id = '${C_2}'`);

    sql(`update public.conversations set contact_id = '${C_2}' where id = '${V_1}'`);
    expect(commandOfConversation(V_1), "a conversa trocou para um contato travado e seguiu automática").toBe(
      "aguardando",
    );

    sql(`update public.conversations set contact_id = '${C_1}' where id = '${V_1}'`);
    expect(commandOfConversation(V_1), "a conversa voltou para o contato limpo e ficou travada").toBe(
      "automatico",
    );
  });

  it("⭐ silence wins WITHOUT writing: the conversation changes tabs by itself", () => {
    seed();
    sql(`
      insert into conversations (id, organization_id, contact_id, channel_session_id, status, bot_silenced_until)
        values ('${V_2}', '${ORG}', '${C_2}', '${SESS}', 'open', now() + interval '1 second')
    `);

    expect(commandOfConversation(V_2), "silêncio vigente → aguardando").toBe("aguardando");



    sql(`select pg_sleep(1.4)`);

    expect(commandOfConversation(V_2), "o silêncio venceu e a conversa ficou presa em aguardando").toBe(
      "automatico",
    );
  });

  it("the definition IN FORCE reads the column and has no subquery for contacts (structural proof)", () => {
    const definition = sql(
      `select pg_get_functiondef('public.comando_da_conversa(public.conversations)'::regprocedure)`,
    );

    expect(definition, "o wrapper deixou de ler o bit da linha").toContain("contato_trava_humano");
    expect(
      definition,
      "voltou a resolver o contato por linha — o custo da issue #2739 de volta",
    ).not.toContain("from public.contacts");
    expect(definition, "a decisão da 0404 (issue #1571) foi perdida").toContain("SECURITY DEFINER");
  });
});
