import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHANNEL_PROVIDER_SOCIAL, DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  carimbos: [] as Array<Record<string, unknown>>,
  canais: [] as Array<{ id: string; provider: string }>,
  conversas: [] as Array<{ channel_session_id: string; last_inbound_at: string | null }>,
  canalDaConversa: [] as string[],
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.enviar }));
vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: async (_a: unknown, _o: string, cLocal: string, channel: string) => {
    mocks.canalDaConversa.push(channel);
    return "conversa-1";
  },
}));
vi.mock("@/lib/automation/janela-do-canal", () => ({ deferUntilWindowOpens: async () => null }));
vi.mock("@/lib/automation/throttle", () => ({ spaceOutSend: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: 0, error: null }),
    from: (table: string) => {
      const unique: Record<string, unknown> = {
        contacts: { id: "contato-1", name: "Ana", display_name: null, phone_number: "+5531999998888", is_blocked: false },
        organizations: { timezone: "America/Sao_Paulo", locale: "pt-BR" },
      };
      let isStamp = false;
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "gt", "lte", "order", "limit", "is", "or", "in"]) c[m] = () => c;
      c.update = (values: Record<string, unknown>) => {
        if (table !== "calendar_appointments") return c;
        isStamp = true;
        mocks.carimbos.push(values);
        return c;
      };
      c.maybeSingle = async () => ({ data: unique[table] ?? null, error: null });
      const list: Record<string, unknown> = {
        calendar_appointments: [commitment],
        channel_sessions: mocks.canais.map((channel) => ({ ...channel, status: "WORKING", archived_at: null })),
        conversations: mocks.conversas,
      };
      c.then = (r: (v: unknown) => unknown) =>
        Promise.resolve(isStamp ? { data: null, error: null } : { data: list[table] ?? null, error: null }).then(r);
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
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

beforeEach(() => {
  mocks.carimbos.length = 0;
  mocks.canalDaConversa.length = 0;
  mocks.canais = [];
  mocks.conversas = [];
  mocks.enviar.mockReset();
  mocks.enviar.mockImplementation(async () => ({ id: "msg-1", status: "queued" }));
});

describe("agenda-reminder × 24h channel window (#2595)", () => {
  it("channel with window, customer silent for 3 days: doesn't stamp, doesn't send, motivates", async () => {
    mocks.canais = [{ id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL }];
    mocks.conversas = [{ channel_session_id: "canal-social", last_inbound_at: ago(72) }];
    const { data } = await (await GET(order())).json();
    expect(mocks.carimbos).toEqual([]);
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(data.motivos.canal_fora_da_janela_24h).toBe(1);
  });

  it("the SAME channel with the customer writing 1 hour ago: the route reads the conversation and sends", async () => {
    mocks.canais = [{ id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL }];
    mocks.conversas = [{ channel_session_id: "canal-social", last_inbound_at: ago(1) }];
    const { data } = await (await GET(order())).json();
    expect(mocks.carimbos).toHaveLength(1);
    expect(mocks.canalDaConversa).toEqual(["canal-social"]);
    expect(data.enviados).toBe(1);
  });

  it("recent inbound on ANOTHER channel does not open this window", async () => {
    mocks.canais = [{ id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL }];
    mocks.conversas = [{ channel_session_id: "canal-outro", last_inbound_at: ago(1) }];
    const { data } = await (await GET(order())).json();
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(data.motivos.canal_fora_da_janela_24h).toBe(1);
  });

  it("channel with a closed window gives its turn to the next channel that can, and only it sends", async () => {
    mocks.canais = [
      { id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL },
      { id: "canal-livre", provider: DEFAULT_CHANNEL_PROVIDER },
    ];
    const { data } = await (await GET(order())).json();
    expect(mocks.canalDaConversa).toEqual(["canal-livre"]);
    expect(mocks.carimbos).toHaveLength(1);
    expect(data.enviados).toBe(1);
  });
});
