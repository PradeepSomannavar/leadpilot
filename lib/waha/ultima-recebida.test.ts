import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: mocks.warn, info: vi.fn(), error: vi.fn() } }));

import { resolveWahaChatId } from "./send";
import { chatIdDaUltimaRecebida, chatIndividualDaMensagem } from "./ultima-recebida";

let responses: Record<string, { data: unknown; error: unknown }>;
let filters: Record<string, string[]>;
let queriedItems: string[];

function adminOfTest(): SupabaseClient {
  return {
    from(table: string) {
      queriedItems.push(table);
      filters[table] ??= [];
      const chain = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          filters[table]!.push(`${col}=${String(val)}`);
          return chain;
        },
        not: (col: string, op: string) => {
          filters[table]!.push(`not:${col}:${op}`);
          return chain;
        },
        order: (col: string, opts: { ascending: boolean }) => {
          filters[table]!.push(`order:${col}:${opts.ascending ? "asc" : "desc"}`);
          return chain;
        },
        limit: () => chain,
        then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
          Promise.resolve(responses[table] ?? { data: [], error: null }).then(ok, failure),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

const ARGS = { organizationId: "org-A", conversationId: "conv-1", contactId: "ficha-1" };

beforeEach(() => {
  responses = {};
  filters = {};
  queriedItems = [];
  mocks.warn.mockClear();
});

describe("Latest inbound chat ID — the number the person used", () => {
  it("Record WITHOUT extra phone returns null without message queries", async () => {
    responses = {
      contact_phones: { data: [], error: null },
      messages: { data: [{ external_id: "false_5515999998888@c.us_3EB0AAA" }], error: null },
    };
    expect(await chatIdDaUltimaRecebida(adminOfTest(), ARGS)).toBeNull();
    expect(queriedItems).not.toContain("messages");
  });

  it("Record WITH extra and latest inbound @c.us returns that chat", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: [{ external_id: "false_5515999998888@c.us_3EB0AAA" }], error: null },
    };
    expect(await chatIdDaUltimaRecebida(adminOfTest(), ARGS)).toBe("5515999998888@c.us");
  });

  it("Latest inbound @lid is also valid because WhatsApp supplied it", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: [{ external_id: "false_100000000000001@lid_3A60443E83484256AF03" }], error: null },
    };
    expect(await chatIdDaUltimaRecebida(adminOfTest(), ARGS)).toBe("100000000000001@lid");
  });

  it("Latest inbound GROUP returns null for normal caller fallback", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: [{ external_id: "false_1203630@g.us_3EB0AAA" }], error: null },
    };
    expect(await chatIdDaUltimaRecebida(adminOfTest(), ARGS)).toBeNull();
  });

  it("Bare message IDs without chat return null", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: [{ external_id: "3EB0AAA" }], error: null },
    };
    expect(await chatIdDaUltimaRecebida(adminOfTest(), ARGS)).toBeNull();
  });

  it("Extra-phone query errors return null without throwing and warn only with organization", async () => {
    responses = { contact_phones: { data: null, error: { message: "banco caiu" } } };
    await expect(chatIdDaUltimaRecebida(adminOfTest(), ARGS)).resolves.toBeNull();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0]![1]).toMatchObject({ organization_id: "org-A" });
  });

  it("Message-query errors return null without throwing", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: null, error: { message: "timeout" } },
    };
    await expect(chatIdDaUltimaRecebida(adminOfTest(), ARGS)).resolves.toBeNull();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
  });

  it("Null contacts return null without queries", async () => {
    expect(await chatIdDaUltimaRecebida(adminOfTest(), { ...ARGS, contactId: null })).toBeNull();
    expect(queriedItems).toEqual([]);
  });

  it("BOTH queries filter by trusted-source organization for multi-tenancy", async () => {
    responses = {
      contact_phones: { data: [{ phone_number: "+5515999998888" }], error: null },
      messages: { data: [{ external_id: "false_5515999998888@c.us_3EB0AAA" }], error: null },
    };
    await chatIdDaUltimaRecebida(adminOfTest(), ARGS);
    expect(filters.contact_phones).toContain("organization_id=org-A");
    expect(filters.contact_phones).toContain("contact_id=ficha-1");
    expect(filters.messages).toContain("organization_id=org-A");
    expect(filters.messages).toContain("conversation_id=conv-1");
    expect(filters.messages).toContain("direction=inbound");
    // Sabotagem: tirar `.eq("organization_id", ...)` de qualquer das duas consultas
    // deixa vermelho (a RLS não protege o cliente administrador).
  });
});

describe("Latest inbound chat ID — number must remain on the record", () => {
  type Row = Record<string, unknown>;
  const ORG_A = "org-A";
  const ORG_B = "org-B";
  const PRIMARY = "+5511999990020";
  const EXTRA = "+5511999990022";
  const receivedBy = (chat: string): Row => ({
    organization_id: ORG_A,
    conversation_id: "conv-1",
    direction: "inbound",
    external_id: `false_${chat}_3EB0AAA`,
  });
  const contact = (phone_number: string | null, organization_id = ORG_A): Row => ({
    id: "ficha-1",
    organization_id,
    phone_number,
  });
  const extra = (phone_number: string, organization_id = ORG_A): Row => ({
    contact_id: "ficha-1",
    organization_id,
    phone_number,
  });

  function customer(
    tables: { contacts?: Row[]; contact_phones?: Row[]; messages?: Row[] },
    options: { rlsOrg?: string; erroEm?: string } = {},
  ): SupabaseClient {
    return {
      from(tableLocal: keyof typeof tables) {
        queriedItems.push(tableLocal);
        let rows = (tables[tableLocal] ?? []).filter(
          (l) => !options.rlsOrg || l.organization_id === options.rlsOrg,
        );
        const response = (data: unknown) =>
          options.erroEm === tableLocal ? { data: null, error: { message: "banco caiu" } } : { data, error: null };
        const chain = {
          select: () => chain,
          eq: (col: string, val: unknown) => {
            rows = rows.filter((l) => l[col] === val);
            return chain;
          },
          not: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => response(rows[0] ?? null),
          then: (ok: (v: unknown) => unknown, failureLocal?: (e: unknown) => unknown) =>
            Promise.resolve(response(rows)).then(ok, failureLocal),
        };
        return chain;
      },
    } as unknown as SupabaseClient;
  }

  it("Removed record phones return null and fall back to primary", async () => {
    const chat = await chatIdDaUltimaRecebida(
      customer({
        contacts: [contact(PRIMARY)],
        contact_phones: [extra(EXTRA)],
        messages: [receivedBy("5511999990021@c.us")],
      }),
      ARGS,
    );
    expect(chat).toBeNull();
    expect(
      resolveWahaChatId({
        isGroup: false,
        groupChatId: null,
        phoneNumber: PRIMARY,
        waIdentity: null,
        ultimoRecebidoChatId: chat,
      }),
    ).toBe("5511999990020@c.us");
  });

  it("Remaining extra phones return the chat without primary-phone reads", async () => {
    const chat = await chatIdDaUltimaRecebida(
      customer({
        contact_phones: [extra(EXTRA)],
        messages: [receivedBy("5511999990022@c.us")],
      }),
      ARGS,
    );
    expect(chat).toBe("5511999990022@c.us");
    expect(queriedItems).not.toContain("contacts");
  });

  it("Latest inbound primary phone remains valid even with record extras", async () => {
    expect(
      await chatIdDaUltimaRecebida(
        customer({
          contacts: [contact(PRIMARY)],
          contact_phones: [extra(EXTRA)],
          messages: [receivedBy("5511999990020@c.us")],
        }),
        ARGS,
      ),
    ).toBe("5511999990020@c.us");
  });

  it("Ninth-digit variants match without changing the address", async () => {
    expect(
      await chatIdDaUltimaRecebida(
        customer({
          contacts: [contact(PRIMARY)],
          contact_phones: [extra("+5531988887777")],
          messages: [receivedBy("553188887777@c.us")],
        }),
        ARGS,
      ),
    ).toBe("553188887777@c.us");
  });

  it("@s.whatsapp.net uses the same verification", async () => {
    const tablesLocal = (number: string) => ({
      contacts: [contact(PRIMARY)],
      contact_phones: [extra(number)],
      messages: [receivedBy("5511999990022@s.whatsapp.net")],
    });
    expect(await chatIdDaUltimaRecebida(customer(tablesLocal(EXTRA)), ARGS)).toBe("5511999990022@s.whatsapp.net");
    expect(await chatIdDaUltimaRecebida(customer(tablesLocal("+5511999990099")), ARGS)).toBeNull();
  });

  it("@lid has no comparable phone and remains valid without primary reads", async () => {
    expect(
      await chatIdDaUltimaRecebida(
        customer(
          { contact_phones: [extra(EXTRA)], messages: [receivedBy("100000000000001@lid")] },
          { erroEm: "contacts" },
        ),
        ARGS,
      ),
    ).toBe("100000000000001@lid");
    expect(queriedItems).not.toContain("contacts");
  });

  it("Failed primary reading returns null with warning; unverified addresses are unused", async () => {
    await expect(
      chatIdDaUltimaRecebida(
        customer(
          { contact_phones: [extra(EXTRA)], messages: [receivedBy("5511999990021@c.us")] },
          { erroEm: "contacts" },
        ),
        ARGS,
      ),
    ).resolves.toBeNull();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
  });

  it("Database-missing records without errors return null", async () => {
    expect(
      await chatIdDaUltimaRecebida(
        customer({ contact_phones: [extra(EXTRA)], messages: [receivedBy("5511999990021@c.us")] }),
        ARGS,
      ),
    ).toBeNull();
  });

  // O número só existe na ficha de OUTRA organização: o cliente administrador (agente) não
  // tem RLS e depende do filtro explícito; o de sessão tem os dois.
  it.each([
    ["administrador", undefined],
    ["sessão", ORG_A],
  ])("Another organization cannot verify the phone: client %s", async (_name, rlsOrg) => {
    expect(
      await chatIdDaUltimaRecebida(
        customer(
          {
            contacts: [contact("+5511999990021", ORG_B), contact(PRIMARY)],
            contact_phones: [extra("+5511999990021", ORG_B), extra(EXTRA)],
            messages: [receivedBy("5511999990021@c.us")],
          },
          { rlsOrg },
        ),
        ARGS,
      ),
    ).toBeNull();
    // Sabotagem: tirar `.eq("organization_id", ...)` de contact_phones ou de contacts
    // deixa vermelho o caso do administrador; o da sessão segue verde pela RLS.
  });

  it.each([
    ["administrador", undefined],
    ["sessão", ORG_A],
  ])("Phones on the same organization's record are valid: client %s", async (_nameLocal, rlsOrg) => {
    expect(
      await chatIdDaUltimaRecebida(
        customer(
          {
            contacts: [contact(PRIMARY)],
            contact_phones: [extra(EXTRA)],
            messages: [receivedBy("5511999990020@c.us")],
          },
          { rlsOrg },
        ),
        ARGS,
      ),
    ).toBe("5511999990020@c.us");
  });

  it("Primary-only contacts without contact_phones rows return null for normal rules", async () => {
    expect(
      await chatIdDaUltimaRecebida(
        customer({ contacts: [contact(PRIMARY)], messages: [receivedBy("5511999990020@c.us")] }),
        ARGS,
      ),
    ).toBeNull();
    expect(queriedItems).toEqual(["contact_phones"]);
  });
});

describe("Individual message chat — no groups", () => {
  it("Accepts @c.us, @s.whatsapp.net and @lid preceded by digits", () => {
    expect(chatIndividualDaMensagem("5515999998888@c.us")).toBe("5515999998888@c.us");
    expect(chatIndividualDaMensagem("5515999998888@s.whatsapp.net")).toBe("5515999998888@s.whatsapp.net");
    expect(chatIndividualDaMensagem("100000000000001@lid")).toBe("100000000000001@lid");
  });

  it("Rejects groups, null, empty and digitless suffixes", () => {
    expect(chatIndividualDaMensagem("1203630@g.us")).toBeNull();
    expect(chatIndividualDaMensagem(null)).toBeNull();
    expect(chatIndividualDaMensagem("@c.us")).toBeNull();
    expect(chatIndividualDaMensagem("abc@lid")).toBeNull();
  });
});
