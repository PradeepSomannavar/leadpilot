import { describe, expect, it } from "vitest";

import {
  MAX_TEAM_GUESTS,
  isOnCalendarOf,
  normalizeTeamGuests,
  splitTeamGuests,
} from "@/lib/calendar/convidados-da-equipe";
import {
  eventDescription,
  buildDealBlock,
} from "@/lib/calendar/contexto-do-negocio";
import {
  removedAttendeeEmails,
  teamGuestEmails,
} from "@/lib/calendar/google/convidados-da-equipe";
import { eventDealBlock } from "@/lib/calendar/google/contexto-do-negocio";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const APPOINTMENT = "22222222-2222-4222-8222-222222222222";
const LEAD = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const PROPOSAL = "77777777-7777-4777-8777-777777777777";
const TYPE = "88888888-8888-4888-8888-888888888888";
const U_SDR = "a0000001-0000-4000-8000-000000000000";
const U_CLOSER = "a0000002-0000-4000-8000-000000000000";
const U_CAME = "a0000003-0000-4000-8000-000000000000";
const U_OF_OUT = "a0000004-0000-4000-8000-000000000000";
const U_STAYS = "a0000005-0000-4000-8000-000000000000";
const U_REMOVED = "a0000006-0000-4000-8000-000000000000";

type Filters = { eq: Record<string, unknown>; in: Record<string, unknown[]> };

function dbFalse(
  date: Record<string, unknown[] | ((f: Filters) => unknown[])>,
  users: Record<string, { email: string | null; nome?: string | null }> = {},
): never {
  const filter = (table: string, f: Filters): unknown[] => {
    const bruto = date[table];
    const base = (typeof bruto === "function" ? bruto(f) : (bruto ?? [])) as Array<
      Record<string, unknown>
    >;
    let output = [...base];
    for (const [column, value] of Object.entries(f.eq)) {
      output = output.filter((row) => row[column] === value);
    }
    for (const [column, values] of Object.entries(f.in)) {
      output = output.filter((row) => values.includes(row[column]));
    }
    return output;
  };
  const build = (table: string) => {
    const f: Filters = { eq: {}, in: {} };
    const q = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        f.eq[column] = value;
        return q;
      },
      in: (column: string, values: unknown[]) => {
        f.in[column] = values;
        return q;
      },
      is: (column: string, value: unknown) => {
        f.eq[column] = value;
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: filter(table, f)[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
        Promise.resolve({ data: filter(table, f), error: null }).then(ok, error),
    };
    return q;
  };
  return {
    from: build,
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const u = users[id];
          if (!u) return { data: { user: null }, error: { message: "não existe" } };
          return {
            data: {
              user: { id, email: u.email, user_metadata: { full_name: u.nome ?? null } },
            },
            error: null,
          };
        },
      },
    },
  } as never;
}

describe("#4006 · the business block", () => {
  it("assembles the literal text that goes to the event description", () => {
    const block = buildDealBlock({
      negocio: { id: LEAD, titulo: "Plano Anual – Clínica Rosa" },
      etapa: "Sent proposal",
      produtos: [
        { descricao: "Implantação", quantidade: 1 },
        { descricao: "Mensalidade", quantidade: 12 },
      ],
      cliente: { nome: "Rosa de Souza", telefone: "(11) 98765-4321" },
      link: "https://app.deskcomm.test/app/leads/555",
    });

    expect(block).toBe(
      [
        "<b>Deal:</b> Plano Anual – Clínica Rosa<br>",
        "<b>Stage:</b> Sent proposal<br>",
        "<b>Products / services:</b>",
        "<ul>",
        "  <li>Implantação (1×)</li>",
        "  <li>Mensalidade (12×)</li>",
        "</ul>",
        "<b>Client:</b> Rosa de Souza<br>",
        "<b>Phone:</b> (11) 98765-4321<br>",
        '<a href="https://app.deskcomm.test/app/leads/555">Open in CRM</a>',
      ].join("\n"),
    );
  });

  it("what came from the bank escapes: name with `<` does not become a tag in anyone's event", () => {
    const block = buildDealBlock({
      negocio: { id: LEAD, titulo: "Plano <Anual> & Cia" },
      cliente: { nome: null, telefone: null },
    });
    expect(block).toContain("Plano &lt;Anual&gt; &amp; Cia");
    expect(block).not.toContain("<Anual>");
  });

  it("no business, empty block — and the description continues to be just the person’s text", () => {
    expect(buildDealBlock(null)).toBe("");
    expect(buildDealBlock({ negocio: null })).toBe("");
    expect(eventDescription("Alinhar proposta", "")).toBe("Alinhar proposta");
    expect(eventDescription("Alinhar proposta", null)).toBe("Alinhar proposta");
  });

  it("without text and without block returns null (Google treats `\"\"` as a present field)", () => {
    expect(eventDescription(null, "")).toBeNull();
    expect(eventDescription("   ", null)).toBeNull();
  });
});

describe("#4006 · who can be a guest on the team", () => {
  it("normalizes: no repeats, no voids, in lowercase, with ceiling", () => {
    const id = (i: number) => `b${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;
    expect(
      normalizeTeamGuests(Array.from({ length: 30 }, (_, i) => id(i))),
    ).toHaveLength(MAX_TEAM_GUESTS);
    expect(
      normalizeTeamGuests([U_SDR.toUpperCase(), ` ${U_SDR} `, "", U_CLOSER]),
    ).toEqual([U_SDR, U_CLOSER]);
    expect(normalizeTeamGuests(null)).toEqual([]);
  });

  it("only UUID enters, and what is not does not occupy a space in the ceiling", () => {
    const invalid = Array.from({ length: 25 }, (_, i) => `invalida-${i}`);
    expect(normalizeTeamGuests([...invalid, U_SDR])).toEqual([U_SDR]);
    expect(
      normalizeTeamGuests([
        "u-sdr",
        `{${U_SDR}}`,
        U_SDR.replaceAll("-", ""),
        `${U_SDR}x`,
        "x".repeat(36),
      ]),
    ).toEqual([]);
  });

  it("anyone who is NOT from the organization returns as an explicit refusal, not as a discard", () => {
    const { aceitos: accepted, recusados: refused } = splitTeamGuests(
      [U_SDR, U_OF_OUT],
      new Set([U_SDR]),
    );
    expect(accepted).toEqual([U_SDR]);
    expect(refused).toEqual([U_OF_OUT]);
  });
});

describe("#4006 · whose calendar the appointment appears in", () => {
  const commitment = { responsavelId: "dono", convidadosDaEquipe: ["bruna"] };

  it("the person in charge and the guest see; whoever was left out, no", () => {
    expect(isOnCalendarOf(commitment, "dono")).toBe(true);
    expect(isOnCalendarOf(commitment, "bruna")).toBe(true);
    expect(isOnCalendarOf(commitment, "eva")).toBe(false);
  });

  it("block without the list (Google occupation, old server) only falls to the person responsible", () => {
    expect(isOnCalendarOf({ responsavelId: "dono" }, "dono")).toBe(true);
    expect(isOnCalendarOf({ responsavelId: "dono" }, "bruna")).toBe(false);
  });
});

describe("#4006 · the invitation email, resolved by the bank", () => {
  const members = [
    { user_id: U_SDR, organization_id: ORG, revoked_at: null },
    { user_id: U_CLOSER, organization_id: ORG, revoked_at: null },
    { user_id: U_CAME, organization_id: ORG, revoked_at: "2026-01-01T00:00:00Z" },
    { user_id: U_OF_OUT, organization_id: OTHER_ORG, revoked_at: null },
  ];

  it("uses CONNECTED (healthy) Google account before login email", async () => {
    const db = dbFalse(
      {
        user_organizations: members,
        calendar_connections: [
          {
            user_id: U_SDR,
            organization_id: ORG,
            account_email: "sdr.calendario@deskcomm.test",
            status: "healthy",
            updated_at: "2026-11-01T00:00:00Z",
          },
        ],
      },
      { [U_SDR]: { email: "sdr@login.test" } },
    );
    await expect(teamGuestEmails(db, ORG, [U_SDR])).resolves.toEqual([
      { user_id: U_SDR, email: "sdr.calendario@deskcomm.test", nome: null },
    ]);
  });

  it("without a connected account, it goes to the login email — the person continues to see the appointment", async () => {
    const db = dbFalse(
      { user_organizations: members, calendar_connections: [] },
      { [U_CLOSER]: { email: "closer@login.test", nome: "Closer" } },
    );
    await expect(teamGuestEmails(db, ORG, [U_CLOSER])).resolves.toEqual([
      { user_id: U_CLOSER, email: "closer@login.test", nome: "Closer" },
    ]);
  });

  it("person from ANOTHER organization is refused even with a valid ID (the route can be bypassed)", async () => {
    const db = dbFalse(
      { user_organizations: members, calendar_connections: [] },
      { [U_OF_OUT]: { email: "intruso@outra.test" } },
    );
    await expect(teamGuestEmails(db, ORG, [U_OF_OUT])).resolves.toEqual([]);
  });

  it("revoked member does not become a guest (the id may be saved on someone's screen)", async () => {
    const db = dbFalse(
      { user_organizations: members, calendar_connections: [] },
      { [U_CAME]: { email: "saiu@login.test" } },
    );
    await expect(teamGuestEmails(db, ORG, [U_CAME])).resolves.toEqual([]);
  });

  it("Invalid or missing email will NOT go to Google (refusal would cost the entire event)", async () => {
    const db = dbFalse(
      { user_organizations: members, calendar_connections: [] },
      { [U_SDR]: { email: "sem-arroba" }, [U_CLOSER]: { email: null } },
    );
    await expect(teamGuestEmails(db, ORG, [U_SDR, U_CLOSER])).resolves.toEqual([]);
  });
});

describe("#4006 · who leaves the event", () => {
  const members = [
    { user_id: U_STAYS, organization_id: ORG, revoked_at: null },
    { user_id: U_REMOVED, organization_id: ORG, revoked_at: null },
    { user_id: U_CAME, organization_id: ORG, revoked_at: "2026-01-01T00:00:00Z" },
    { user_id: U_OF_OUT, organization_id: OTHER_ORG, revoked_at: null },
  ];
  const users = {
    [U_STAYS]: { email: "fica@login.test" },
    [U_REMOVED]: { email: "tirado@login.test" },
    [U_CAME]: { email: "saiu@login.test" },
    [U_OF_OUT]: { email: "fora@login.test" },
  };

  it("removed from the list leaves; whoever is on the list and active stays", async () => {
    const db = dbFalse({ user_organizations: members, calendar_connections: [] }, users);
    await expect(
      removedAttendeeEmails(db, ORG, [U_STAYS, U_REMOVED], [U_STAYS]),
    ).resolves.toEqual(["tirado@login.test"]);
  });

  it("revoked, it leaves even if it remains on the list, with the Google account you have, whether healthy or not", async () => {
    const db = dbFalse(
      {
        user_organizations: members,
        calendar_connections: [
          {
            user_id: U_CAME,
            organization_id: ORG,
            account_email: "saiu.calendario@deskcomm.test",
            status: "disconnected",
          },
        ],
      },
      users,
    );
    await expect(removedAttendeeEmails(db, ORG, [U_CAME], [U_CAME])).resolves.toEqual([
      "saiu.calendario@deskcomm.test",
      "saiu@login.test",
    ]);
  });

  it("id that was never from this organization does not resolve any email", async () => {
    const db = dbFalse({ user_organizations: members, calendar_connections: [] }, users);
    await expect(removedAttendeeEmails(db, ORG, [U_OF_OUT], [])).resolves.toEqual([]);
  });

  it("list published with invalid entries: reading only receives UUID and whoever is real leaves", async () => {
    const orders: unknown[][] = [];
    const db = dbFalse(
      {
        user_organizations: (f) => {
          orders.push(f.in.user_id ?? []);
          return members;
        },
        calendar_connections: [],
      },
      users,
    );
    const invalid = Array.from({ length: 25 }, (_, i) => `invalida-${i}`);
    await expect(
      removedAttendeeEmails(db, ORG, [...invalid, U_REMOVED], []),
    ).resolves.toEqual(["tirado@login.test"]);
    expect(orders).toEqual([[U_REMOVED]]);
  });

  it("event without published list does not cost reading", async () => {
    const queries: string[] = [];
    const db = { from: (t: string) => queries.push(t) } as never;
    await expect(removedAttendeeEmails(db, ORG, [""], [U_STAYS])).resolves.toEqual([]);
    expect(queries).toEqual([]);
  });

  it("Failed to read the LANCE link: the published list cannot advance without the email", async () => {
    const q = {
      select: () => q,
      eq: () => q,
      in: async () => ({ data: null, error: { message: "fora do ar" } }),
    };
    const db = { from: () => q } as never;
    await expect(removedAttendeeEmails(db, ORG, [U_REMOVED], [])).rejects.toThrow();
  });

  it("user registration failure also LAUNCHES, instead of forgetting who left", async () => {
    const db = dbFalse({ user_organizations: members, calendar_connections: [] }, {});
    await expect(removedAttendeeEmails(db, ORG, [U_REMOVED], [])).rejects.toThrow();
  });
});

describe("#4006 · the CRM read context", () => {
  const appointment = {
    id: APPOINTMENT,
    contact_id: CONTACT,
    description: "Alinhar proposta",
    starts_at: "2026-11-10T17:00:00.000Z",
    event_type_id: TYPE,
  };
  const future = new Date("2026-11-01T00:00:00.000Z");

  const date = {
    crm_lead_links: [
      { lead_id: LEAD, organization_id: ORG, target_id: APPOINTMENT, target_kind: "appointment" },
    ],
    crm_leads: [
      {
        id: LEAD,
        organization_id: ORG,
        title: "Plano Anual – Clínica Rosa",
        stage_id: "etapa-1",
        crm_stages: { name: "Sent proposal" },
      },
    ],
    contacts: [
      {
        id: CONTACT,
        organization_id: ORG,
        name: "Rosa de Souza",
        display_name: null,
        phone_number: "5511987654321",
        is_anonymized: false,
      },
    ],
    crm_proposals: [
      { id: PROPOSAL, organization_id: ORG, lead_id: LEAD, status: "enviada", sent_at: "2026-10-20T00:00:00Z", created_at: "2026-10-19T00:00:00Z" },
    ],
    crm_proposal_items: [
      { proposal_id: PROPOSAL, organization_id: ORG, descricao: "Implantação", quantidade: 1, position: 1 },
    ],
    calendar_event_types: [
      { id: TYPE, organization_id: ORG, levar_dados_do_negocio: true },
    ],
  };

  it("commitment WITHOUT linked business does not invent context", async () => {
    const db = dbFalse({ ...date, crm_lead_links: [] });
    await expect(eventDealBlock(db, ORG, appointment, future)).resolves.toBe("");
  });

  it("takes business, stage, product and phone number of the linked business", async () => {
    const db = dbFalse(date);
    const block = await eventDealBlock(db, ORG, appointment, future);
    expect(block).toContain("<b>Deal:</b> Plano Anual – Clínica Rosa");
    expect(block).toContain("<b>Stage:</b> Sent proposal");
    expect(block).toContain("<li>Implantação (1×)</li>");
    expect(block).toContain("<b>Phone:</b>");
  });

  it("commitment that has already passed does not get a block (rewriting the past is sending emails for nothing)", async () => {
    const db = dbFalse(date);
    const after = new Date("2027-01-01T00:00:00.000Z");
    await expect(eventDealBlock(db, ORG, appointment, after)).resolves.toBe("");
  });

  it("the type switch turns off the block — internal business name does not go to the customer", async () => {
    const db = dbFalse({
      ...date,
      calendar_event_types: [{ id: TYPE, organization_id: ORG, levar_dados_do_negocio: false }],
    });
    await expect(eventDealBlock(db, ORG, appointment, future)).resolves.toBe("");
  });



  it("type without the engraved key (factory default) does not carry the block", async () => {
    const db = dbFalse({ ...date, calendar_event_types: [{ id: TYPE, organization_id: ORG }] });
    await expect(eventDealBlock(db, ORG, appointment, future)).resolves.toBe("");
  });

  it("commitment without type, or with type from another organization, does not take the block", async () => {
    const db = dbFalse(date);
    await expect(
      eventDealBlock(db, ORG, { ...appointment, event_type_id: null }, future),
    ).resolves.toBe("");
    const other = dbFalse({
      ...date,
      calendar_event_types: [{ id: TYPE, organization_id: "outra-org", levar_dados_do_negocio: true }],
    });
    await expect(eventDealBlock(other, ORG, appointment, future)).resolves.toBe("");
  });

  it("anonymized contact (LGPD) does not include name or telephone number in the invitation", async () => {
    const db = dbFalse({
      ...date,
      contacts: [
        {
          id: CONTACT,
          organization_id: ORG,
          name: "Rosa de Souza",
          display_name: null,
          phone_number: "5511987654321",
          is_anonymized: true,
        },
      ],
    });
    const block = await eventDealBlock(db, ORG, appointment, future);
    expect(block).not.toContain("Rosa de Souza");
    expect(block).not.toContain("Phone");
  });
});
