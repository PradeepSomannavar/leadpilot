import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";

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
const reservation = () => rowLocal("calendar_appointments");
const type = () => reservation().calendar_event_types as Record<string, unknown>;
const template = () => rowLocal("meta_templates");
const sent = () => m.enviar.mock.calls.at(0)?.[2] as Record<string, unknown> | undefined;
const reasons = async (response: Response) =>
  ((await response.json()) as { data: { motivos: Record<string, number> } }).data.motivos;
const HOUR = 60 * 60_000;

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
        conversation_id: "conversa-oficial",
        title: "Consulta de retorno",
        status: "confirmed",
        starts_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        reminder_sent_offsets_minutes: [],
        calendar_event_types: {
          name: "Consulta de retorno",
          reminder_enabled: true,
          reminder_minutes_before: 60,
          reminder_meta_template_id: "modelo-lembrete",
        },
        organizations: { status: "active" },
      },
    ],
    contacts: [
      { id: "cliente", organization_id: "org", name: "Ana Teste", phone_number: "+5511900000000", is_blocked: false },
    ],

    channel_sessions: [
      { id: "oficial", organization_id: "org", provider: CHANNEL_PROVIDER_META, status: "WORKING", archived_at: null },
    ],

    conversations: [
      {
        id: "conversa-oficial",
        organization_id: "org",
        contact_id: "cliente",
        channel_session_id: "oficial",
        last_inbound_at: new Date(Date.now() - 72 * HOUR).toISOString(),
      },
    ],
    meta_templates: [
      {
        id: "modelo-lembrete",
        organization_id: "org",
        channel_session_id: "oficial",
        name: "lembrete_da_consulta",
        language: "pt_BR",
        status: "APPROVED",
        parameter_format: "POSITIONAL",
        components: [{ type: "BODY", text: "Oi {{1}}, lembrando da sua consulta: {{2}}." }],
      },
    ],
    agent_inbox_items: [],
  };
});

describe("Outside the 24-hour window, the reminder goes out by the approved model number", () => {
  it("send the model with the name and day and time, and stamp it before", async () => {
    expect((await run()).status).toBe(200);
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      type: "template",
      template_name: "lembrete_da_consulta",
      template_language: "pt_BR",
      template_values: { "1": "Ana" },
    });
    const values = sent()?.template_values as Record<string, string>;
    expect(values["2"]).toMatch(/\d{2}:\d{2}/);

    expect(sent()?.body).toBe(`Oi Ana, lembrando da sua consulta: ${values["2"]}.`);
    expect(m.conversa).toHaveBeenCalledWith(expect.anything(), "org", "cliente", "oficial");
    expect(m.ordem.indexOf("update:calendar_appointments")).toBeLessThan(m.ordem.indexOf("enviar"));
    expect(reservation().reminder_sent_offsets_minutes).toEqual([60]);

    expect(rowsLocal("agent_inbox_items")).toHaveLength(0);
    expect(m.audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ enviados: 1, por_modelo: 1 }) }),
    );
  });

  it("with the window open, follow the usual free text", async () => {
    rowLocal("conversations").last_inbound_at = new Date(Date.now() - HOUR).toISOString();
    await run();
    expect(sent()).toMatchObject({ type: "text" });
  });

  it("no model configured, outside the window does not send or stamp, and notifies the team (as before)", async () => {
    type().reminder_meta_template_id = null;
    const response = await run();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    expect(rowsLocal("agent_inbox_items")).toHaveLength(1);
    expect(await reasons(response)).toMatchObject({ canal_fora_da_janela_24h: 1 });
  });

  it.each([
    ["não aprovado", () => (template().status = "PENDING")],
    ["de outro número", () => (template().channel_session_id = "outro")],
    ["de outra organização", () => (template().organization_id = "outra")],
    ["sem corpo", () => (template().components = [])],
    ["com variável nomeada", () => {
      template().parameter_format = "NAMED";
      template().components = [{ type: "BODY", text: "Oi {{nome_do_cliente}}" }];
    }],
  ])("model %s is not used: does not send, does not stamp, informs the team and says the reason", async (caseValue, estragar) => {
    estragar();
    const response = await run();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    expect(rowsLocal("agent_inbox_items")).toHaveLength(1);
    expect(await reasons(response)).toMatchObject({ modelo_do_lembrete_indisponivel: 1 });
  });

  it("model with a value that does not close does not consume the step, and the team is warned", async () => {
    template().components = [{ type: "BODY", text: "{{1}} {{2}} {{3}} {{4}}" }];
    const response = await run();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(reservation().reminder_sent_offsets_minutes).toEqual([]);
    expect(await reasons(response)).toMatchObject({ modelo_do_lembrete_sem_valores: 1 });

    expect(rowsLocal("agent_inbox_items")).toHaveLength(1);
    expect(rowLocal("agent_inbox_items").status).toBe("open");
  });

  it("nameless contact: the {{1}} leaves with the substitute, never empty", async () => {
    rowLocal("contacts").name = null;
    await run();
    expect((sent()?.template_values as Record<string, string>)["1"]).toBe("cliente");
  });
});
