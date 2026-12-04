import { beforeEach, describe, expect, it, vi } from "vitest";

import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  abrirConversa: vi.fn(),
  compromissos: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.enviar }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: mocks.abrirConversa }));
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
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "gt", "lte", "order", "limit", "or", "update", "is"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: unique[table] ?? null, error: null });
      c.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({
          data:
            table === "calendar_appointments"
              ? mocks.compromissos
              : table === "channel_sessions"
                ? [unique.channel_sessions]
                : null,
          error: null,
        }).then(r);
      return c;
    },
  }),
}));

import { GET } from "@/app/api/v1/cron/agenda-reminder/route";

const order = () => new Request("http://localhost/api/v1/cron/agenda-reminder") as never;
const type = {
  name: "Consultation", reminder_enabled: true, reminder_minutes_before: 60, reminder_extra_offsets_minutes: null,
  reminder_template_name: null, reminder_body: null, reminder_bodies: null, location_details: null,
};
const commitment = (id: string, organization_id: string, status?: string | null) => ({
  id, organization_id, contact_id: "contato-1", title: "Follow-up",
  starts_at: new Date(Date.now() + 30 * 60_000).toISOString(), location_details: null,
  reminder_sent_offsets_minutes: null, calendar_event_types: type,
  organizations: status === undefined ? null : { status },
});

beforeEach(() => {
  mocks.enviar.mockReset();
  mocks.abrirConversa.mockReset();
  mocks.abrirConversa.mockResolvedValue("conversa-1");
  mocks.enviar.mockResolvedValue({ id: "msg-1", status: "queued" });
  mocks.compromissos = [commitment("c-parada", "org-parada", "suspended"), commitment("c-ativa", "org-ativa", "active")];
});

describe("agenda-reminder × stopped organization", () => {
  it("does not open a conversation or send it to the stopped org (embedded status + ehOperante); the operator follows", async () => {
    const response = await GET(order());
    expect(response.status).toBe(200);
    expect(mocks.abrirConversa).toHaveBeenCalledTimes(1);
    expect(mocks.abrirConversa.mock.calls[0]?.[1]).toBe("org-ativa");
    expect(mocks.enviar).toHaveBeenCalledTimes(1);
    expect(mocks.enviar.mock.calls[0]?.[1]).toMatchObject({ organization_id: "org-ativa" });
    expect((await response.json()).data).toMatchObject({ enviados: 1, motivos: { org_nao_operante: 1 } });
  });

  it("race with the output port: OrgNaoOperanteError becomes skipped org_nao_operante, not error_no_envio", async () => {
    mocks.compromissos = [commitment("c-um", "org-um", "active"), commitment("c-dois", "org-dois", "active")];
    mocks.enviar.mockRejectedValueOnce(new OrgNaoOperanteError("org-um", "suspended"));
    const response = await GET(order());
    const { data } = await response.json();
    expect(data.motivos).toMatchObject({ org_nao_operante: 1 });
    expect(data.motivos.erro_no_envio).toBeUndefined();
  });

  it("org commit without built-in status does not exit (closed failure: no status = not operational)", async () => {
    mocks.compromissos = [commitment("c-sem-status", "org-x")];
    const response = await GET(order());
    expect(response.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(mocks.abrirConversa).not.toHaveBeenCalled();
  });
});
