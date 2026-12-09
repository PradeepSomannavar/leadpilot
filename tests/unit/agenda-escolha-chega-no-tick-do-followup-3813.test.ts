import { describe, expect, it, vi } from "vitest";

const reading = vi.hoisted(() => ({ escolha: "nao_enviar" as string }));
const stores = vi.hoisted(() => ({ chamadas: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/calendar/escolha-no-envio-leitura", () => ({
  flowChoice: vi.fn(async () => reading.escolha),
  flowChoicePg: vi.fn(async () => reading.escolha),
}));

vi.mock("@/lib/calendar/efeito", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/lib/calendar/efeito")),
  assertCalendarEffectSupabase: vi.fn(async (db: unknown, ctx: Record<string, unknown>) => {
    stores.chamadas.push(ctx);
  }),
}));

const ENROLLMENT = {
  id: "enr-1",
  organization_id: "org-1",
  contact_id: "contato-1",
  current_node_id: "no-1",
};

describe("choosing the flow in the follow-up tick (#3813)", () => {
  it.each(["nao_enviar", "enviar", "adiar"])("`%s` published arrives in the tick's agenda storage", async (choice) => {
    reading.escolha = choice;
    stores.chamadas.length = 0;
    const { createSupabaseAdminClient } = await import("@/lib/followup/engine");

    await createSupabaseAdminClient({} as never).assertAgenda?.(ENROLLMENT as never);

    expect(stores.chamadas).toHaveLength(1);
    expect(stores.chamadas[0]).toMatchObject({
      organizationId: "org-1",
      contactId: "contato-1",
      enrollmentId: "enr-1",
      nodeId: "no-1",
      escolhaNoEnvio: choice,
    });
  });
});
