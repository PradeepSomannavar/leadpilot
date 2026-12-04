import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, GOV_VIEWER, lastLine, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";


const CONTACT = "cccccccc-3333-4000-8000-000000002812";
const CONVERSATION = "cccccccc-4444-4000-8000-000000002812";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACT}', '${GOV_ORG}', 'Telefone ganho #2812', '+5511999992812')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${GOV_ORG}', '${CONTACT}', '${GOV_SESSION}', 'open')
      on conflict do nothing;
  `);
});

describe("0670 — contact.phone_added reaches source (#2812)", () => {
  it("issued without origin (like PATCH of contacts), the server stamps it and the border resolves the conversation", () => {
    const eventId = lastLine(
      sql(`select public.emit_event('contact.phone_added', 'contact', '${CONTACT}'::uuid,
        '{"phone_number":"+5511999992812"}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);`),
    );
    expect(
      lastLine(sql(`select (payload ? 'service_origin')::text from public.event_log where id = '${eventId}';`)),
      "o emit_event não carimbou service_origin",
    ).toBe("true");


    const boundary = JSON.parse(
      lastLine(
        sql(`select public.fn_service_event_origin('${GOV_ORG}'::uuid, '${eventId}'::uuid,
          '${CONTACT}'::uuid, '${GOV_SESSION}'::uuid);`),
      ),
    ) as { conversation_id?: string };
    expect(boundary.conversation_id).toBe(CONVERSATION);
  });

  it("a viewer does NOT issue contact.phone_added — 42501", () => {
    let error: string | null = null;
    try {
      sql(`
        begin;
        set local role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;
        select public.emit_event('contact.phone_added', 'contact', '${CONTACT}'::uuid,
          '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
        rollback;`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "um viewer emitiu contact.phone_added SEM erro").not.toBeNull();
    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: SAME viewer emits an unreserved type", () => {


    const output = sql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;
      select 'EMITIU:' || public.emit_event('contact.tag_added', 'contact', '${CONTACT}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
      rollback;`);
    expect(output).toContain("EMITIU:");
  });
});
