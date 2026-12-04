import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  ordem: [] as string[],
  carimbos: [] as Array<Record<string, unknown>>,
  erroNoCarimbo: null as { message: string } | null,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.enviar }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: async () => "conversa-1" }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ deferUntilWindowOpens: async () => null }));
vi.mock("@/lib/automation/throttle", () => ({ spaceOutSend: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: 0, error: null }),
    from: (table: string) => {
      const unique: Record<string, unknown> = {
        contacts: { id: "contato-1", name: "Ana", display_name: null, phone_number: "+5531999998888", is_blocked: false },
        channel_sessions: { id: "canal-1", provider: "waha", status: "WORKING", archived_at: null },
        organizations: { timezone: "America/Sao_Paulo", locale: "pt-BR" },
      };
      let isStamp = false;
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "gt", "lte", "order", "limit", "is", "or"]) c[m] = () => c;
      c.update = (values: Record<string, unknown>) => {
        if (table !== "calendar_appointments") return c;
        isStamp = true;
        mocks.ordem.push("carimbo");
        mocks.carimbos.push(values);
        return c;
      };
      c.maybeSingle = async () => ({ data: unique[table] ?? null, error: null });
      c.then = (r: (v: unknown) => unknown) =>
        Promise.resolve(
          isStamp
            ? { data: null, error: mocks.erroNoCarimbo }
            : {
                data:
                  table === "calendar_appointments"
                    ? [commitment]
                    : table === "channel_sessions"
                      ? [unique.channel_sessions]
                      : null,
                error: null,
              },
        ).then(r);
      return c;
    },
  }),
}));

import { GET } from "@/app/api/v1/cron/agenda-reminder/route";

const order = () => new Request("http://localhost/api/v1/cron/agenda-reminder") as never;
const commitment = {
  id: "c-1", organization_id: "org-1", contact_id: "contato-1", title: "Follow-up",
  starts_at: new Date(Date.now() + 30 * 60_000).toISOString(), created_at: null, location_details: null,
  reminder_sent_offsets_minutes: null, organizations: { status: "active" },
  calendar_event_types: {
    name: "Consultation", reminder_enabled: true, reminder_minutes_before: 60, reminder_extra_offsets_minutes: null,
    reminder_template_name: null, reminder_body: null, reminder_bodies: null, location_details: null,
  },
};

beforeEach(() => {
  mocks.ordem.length = 0;
  mocks.carimbos.length = 0;
  mocks.erroNoCarimbo = null;
  mocks.enviar.mockReset();
  mocks.enviar.mockImplementation(async () => {
    mocks.ordem.push("enviar");
    return { id: "msg-1", status: "queued" };
  });
});

describe("agenda-reminder × stamp before sending (#2223)", () => {
  it("happy path: stamp the step and only then send", async () => {
    const { data } = await (await GET(order())).json();
    expect(mocks.ordem).toEqual(["carimbo", "enviar"]);
    expect(mocks.carimbos[0]).toMatchObject({ reminder_sent_offsets_minutes: [60] });
    expect(data.enviados).toBe(1);
  });

  it("stamp refused by the bank: does not send, and the round counts stamp_failed", async () => {
    mocks.erroNoCarimbo = { message: "permission denied" };
    const { data } = await (await GET(order())).json();
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(data.enviados).toBe(0);
    expect(data.motivos.carimbo_falhou).toBe(1);
  });

  it("sending that fails after stamping: the step was already stamped, and there is no second stamp", async () => {
    mocks.enviar.mockImplementation(async () => {
      mocks.ordem.push("enviar");
      throw new Error("waha fora");
    });
    const { data } = await (await GET(order())).json();
    expect(mocks.ordem).toEqual(["carimbo", "enviar"]);
    expect(data.motivos.erro_no_envio).toBe(1);
  });
});
