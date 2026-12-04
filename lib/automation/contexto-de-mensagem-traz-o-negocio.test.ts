import { describe, expect, it } from "vitest";

import { buildContext } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const CONTACT_WITHOUT_DEAL = "44444444-4444-4444-8444-444444444444";
const OLD_DEAL = "55555555-5555-4555-8555-555555555555";
const NEW_DEAL = "66666666-6666-4666-8666-666666666666";
const DEAL_OF_OTHER_ORG = "77777777-7777-4777-8777-777777777777";

type Row = Record<string, unknown>;

const CONTACTS: Row[] = [
  { id: CONTACT, organization_id: ORG, name: "Marisa Fontenelle", phone_number: "+5511900000000" },
  { id: CONTACT_WITHOUT_DEAL, organization_id: ORG, name: "Sem card", phone_number: "+5511900000001" },
];

const DEALS: Row[] = [


  {
    id: DEAL_OF_OTHER_ORG,
    organization_id: OTHER_ORG,
    contact_id: CONTACT,
    status: "open",
    created_at: "2026-11-01T12:00:00Z",
  },
  {
    id: OLD_DEAL,
    organization_id: ORG,
    contact_id: CONTACT,
    status: "open",
    stage_id: "88888888-8888-4888-8888-888888888888",
    created_at: "2026-10-01T12:00:00Z",
  },
  {
    id: NEW_DEAL,
    organization_id: ORG,
    contact_id: CONTACT,
    status: "open",
    stage_id: "99999999-9999-4999-8999-999999999999",
    created_at: "2026-10-20T12:00:00Z",
  },
];


function customer(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let order: string | null = null;
      let descending = false;
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => (filters.push([column, value]), q),
        order: (column: string, options?: { ascending?: boolean }) => {
          order = column;
          descending = options?.ascending === false;
          return q;
        },
        limit: () => q,
        maybeSingle: async () => {
          const rows = (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
          if (order) {
            rows.sort((a, b) => {
              const va = String(a[order!] ?? "");
              const vb = String(b[order!] ?? "");
              return descending ? vb.localeCompare(va) : va.localeCompare(vb);
            });
          }
          return { data: rows[0] ?? null, error: null };
        },
      };
      return q;
    },
  } as never;
}


function eventOfMessage(contactId = CONTACT): EventRow {
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: "bbbbbbbb-0000-4000-8000-000000000002",
    payload: { contact_id: contactId, direction: "inbound", conversation_id: "conversa-1" },
    created_at: "2026-11-05T12:00:00Z",
  } as unknown as EventRow;
}

describe("received-message context (#3974)", () => {
  it("includes the contact's deal, not just the contact", async () => {
    const context = await buildContext(customer({ contacts: CONTACTS, crm_leads: DEALS }), eventOfMessage());

    expect(context.contact).toMatchObject({ id: CONTACT });
    expect(context.lead).toMatchObject({ id: NEW_DEAL });
  });

  it("multiple open deals: the MOST RECENT within the event organization wins", async () => {
    const context = await buildContext(customer({ contacts: CONTACTS, crm_leads: DEALS }), eventOfMessage());


    expect(context.lead).toMatchObject({ id: NEW_DEAL });
  });

  it("contact without a deal neither crashes nor invents `lead`", async () => {
    const context = await buildContext(
      customer({ contacts: CONTACTS, crm_leads: DEALS }),
      eventOfMessage(CONTACT_WITHOUT_DEAL),
    );

    expect(context.contact).toMatchObject({ id: CONTACT_WITHOUT_DEAL });
    expect(context.lead).toBeUndefined();
  });
});
