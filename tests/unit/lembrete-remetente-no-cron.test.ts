

import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";

const m = vi.hoisted(() => ({
  enviar: vi.fn(),
  conversa: vi.fn(),
  audit: vi.fn(),
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  erro: null as string | null,
  ordem: [] as string[],
}));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: m.enviar }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: m.conversa }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ deferUntilWindowOpens: async () => null }));
vi.mock("@/lib/automation/throttle", () => ({ spaceOutSend: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: 0, error: null }),
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      let written: Record<string, unknown> | null = null;
      let inserido: Record<string, unknown> | null = null;
      let limit = Infinity;
      function result(unique = false) {
        if (m.erro === table) return { data: null, error: { message: "falha simulada" } };
        const rows = (m.rows[table] ?? [])
          .filter((r) => filters.every((f) => f(r)))
          .slice(0, limit);
        if (written) {
          for (const r of rows) Object.assign(r, written);
          m.ordem.push(`update:${table}`);
        }
        if (inserido) {
          const newValue = { id: `novo-${m.rows[table]?.length ?? 0}`, ...inserido };
          (m.rows[table] ??= []).push(newValue);
          m.ordem.push(`insert:${table}`);
          return { data: newValue, error: null };
        }
        return { data: unique ? (rows[0] ?? null) : rows, error: null };
      }
      const q = {
        select: () => q,
        eq(k: string, v: unknown) {
          if (!k.includes(".")) filters.push((r) => r[k] === v);
          return q;
        },
        is(k: string, v: unknown) {
          filters.push((r) => r[k] === v);
          return q;
        },
        in(k: string, v: unknown[]) {
          filters.push((r) => v.includes(r[k]));
          return q;
        },
        not: () => q,
        gt: () => q,
        lte: () => q,
        order: () => q,
        or: () => q,
        limit(n: number) {
          limit = n;
          return q;
        },
        update(v: Record<string, unknown>) {
          written = v;
          return q;
        },
        insert(v: Record<string, unknown>) {
          inserido = v;
          return q;
        },
        maybeSingle: async () => result(true),
        then(r: (x: unknown) => unknown) {
          return Promise.resolve(result()).then(r);
        },
      };
      return q;
    },
  }),
}));
import { GET } from "@/app/api/v1/cron/agenda-reminder/route";
function rowsLocal(tableLocal: string) {
  const rows = m.rows[tableLocal];
  if (!rows) throw new Error(`Fixture ausente: ${tableLocal}`);
  return rows;
}
function rowLocal(tableLocal: string, index = 0) {
  const row = rowsLocal(tableLocal)[index];
  if (!row) throw new Error(`Linha de fixture ausente: ${tableLocal}[${index}]`);
  return row;
}
const run = () => GET(new Request("http://localhost/api/v1/cron/agenda-reminder") as never);
const reservation = () => rowLocal("calendar_appointments", 0);
const type = () => reservation().calendar_event_types as Record<string, unknown>;
beforeEach(() => {
  vi.clearAllMocks();
  m.erro = null;
  m.ordem = [];
  m.enviar.mockImplementation(async () => {
    m.ordem.push("enviar");
    return { id: "msg", status: "queued" };
  });
  m.conversa.mockImplementation(async (_a, org, contact, channel) => `conversa-${channel}`);
  m.rows = {
    organizations: [{ id: "org", timezone: "America/Sao_Paulo", locale: "pt-BR" }],
    calendar_appointments: [
      {
        id: "reserva",
        organization_id: "org",
        contact_id: "cliente",
        conversation_id: "conversa-clinica",
        title: "Design",
        status: "confirmed",
        starts_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        reminder_sent_offsets_minutes: [],
        calendar_event_types: {
          name: "Design",
          reminder_enabled: true,
          reminder_minutes_before: 60,
        },
        organizations: { status: "active" },
      },
    ],
    contacts: [
      {
        id: "cliente",
        organization_id: "org",
        name: "Client",
        phone_number: "+5500000000000",
        is_blocked: false,
      },
    ],
    channel_sessions: ["cursos", "clinica"].map((id) => ({
      id,
      organization_id: "org",
      provider: DEFAULT_CHANNEL_PROVIDER,
      status: "WORKING",
      archived_at: null,
    })),
    conversations: [
      {
        id: "conversa-clinica",
        organization_id: "org",
        contact_id: "cliente",
        channel_session_id: "clinica",
      },
    ],
    agent_inbox_items: [],
  };
});
describe("cron chooses sender before any sending or stamping", () => {
  it("linked reservation leaves through the clinic even with courses first", async () => {
    expect((await run()).status).toBe(200);
    expect(m.conversa).toHaveBeenCalledWith(expect.anything(), "org", "cliente", "clinica");
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.ordem.indexOf("update:calendar_appointments")).toBeLessThan(m.ordem.indexOf("enviar"));
  });
  it("type setting wins different conversation", async () => {
    type().reminder_channel_session_id = "cursos";
    await run();
    expect(m.conversa).toHaveBeenCalledWith(expect.anything(), "org", "cliente", "cursos");
  });
  it("manual reservation with configured service sends via the indicated channel", async () => {
    reservation().conversation_id = null;
    type().reminder_channel_session_id = "clinica";
    await run();
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.conversa.mock.calls.at(0)?.[3]).toBe("clinica");
  });
  it("ambiguous manual does not send/stamp; two rounds keep a warning", async () => {
    reservation().conversation_id = null;
    await run();
    await run();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    expect(rowsLocal("agent_inbox_items")).toHaveLength(1);
    expect(rowLocal("agent_inbox_items", 0)).toMatchObject({
      status: "open",
      ref_id: "reserva",
      kind: "other",
    });
  });
  it("correct configuration closes warning and sends in the next round", async () => {
    reservation().conversation_id = null;
    await run();
    type().reminder_channel_session_id = "clinica";
    await run();
    expect(rowLocal("agent_inbox_items", 0).status).toBe("resolved");
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });
  it.each(["organization_id", "contact_id"])(
    "conversation with different %s never releases fallback",
    async (field) => {
      rowLocal("conversations", 0)[field] = "outro";
      await run();
      expect(m.enviar).not.toHaveBeenCalled();
      expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    },
  );
  it("channel configured from another organization does not send", async () => {
    type().reminder_channel_session_id = "fora";
    rowsLocal("channel_sessions").push({
      id: "fora",
      organization_id: "outra",
      provider: DEFAULT_CHANNEL_PROVIDER,
      status: "WORKING",
      archived_at: null,
    });
    await run();
    expect(m.enviar).not.toHaveBeenCalled();
  });
  it.each(["conversations", "channel_sessions"])(
    "error in %s is not absence and does not release fallback",
    async (table) => {
      m.erro = table;
      await run();
      expect(m.enviar).not.toHaveBeenCalled();
      expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    },
  );
  it("channel switched off air does not use the other sector", async () => {
    rowLocal("channel_sessions", 1).status = "STOPPED";
    await run();
    expect(m.enviar).not.toHaveBeenCalled();
  });
  it("Previous blocking and stamping continue to be respected", async () => {
    rowLocal("contacts", 0).is_blocked = true;
    await run();
    expect(m.enviar).not.toHaveBeenCalled();
    rowLocal("contacts", 0).is_blocked = false;
    reservation().reminder_sent_offsets_minutes = [60];
    await run();
    expect(m.enviar).not.toHaveBeenCalled();
  });
});
