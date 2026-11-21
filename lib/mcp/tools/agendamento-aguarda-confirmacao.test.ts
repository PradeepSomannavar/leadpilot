import { describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ marcar: vi.fn(), tipoPorSlug: vi.fn() }));

vi.mock("@/app/api/v1/agenda/agendamentos/_handler", () => ({
  marcarAgendamentoHandler: deps.marcar,
  horariosLivresHandler: vi.fn(),
  alterarAgendamentoHandler: vi.fn(),
  cancelarAgendamentoHandler: vi.fn(),
}));

import { crmBookAppointment } from "./agendamento";

const CTX = {
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { id: "tipo-1" }, error: null }),
          }),
        }),
      }),
    }),
  },
  organizationId: "11111111-1111-4111-8111-111111111111",
  actor: { type: "ai_agent", id: "a" },
  requestId: "r",
} as never;

const ENTRADA = {
  event_type_slug: "consulta",
  starts_at: "2026-12-01T12:00:00.000Z",
  contact_id: "22222222-2222-4222-8222-222222222222",
} as never;

function compromisso(over: Record<string, unknown>) {
  return {
    id: "c1",
    starts_at: "2026-12-01T12:00:00.000Z",
    ends_at: "2026-12-01T13:00:00.000Z",
    time_zone: "America/Sao_Paulo",
    revision: 1,
    meeting_state: "not_requested",
    ...over,
  };
}

describe("crm_book_appointment — marcado não é confirmado", () => {
  it("pendente avisa que AINDA NÃO está confirmado", async () => {
    deps.marcar.mockResolvedValue(compromisso({ status: "pending" }));

    const r = (await crmBookAppointment.handler(ENTRADA, CTX)) as Record<string, unknown>;

    expect(r.marcado).toBe(true);
    expect(r.aguarda_confirmacao).toBe(true);
    const msg = String(r.mensagem);
    expect(msg).toContain("The time was RESERVED for this person, and nobody else can take it — but");
    expect(msg).toContain("is NOT confirmed yet:");
    // A instrução precisa nomear o que NÃO dizer, senão o modelo escolhe sozinho.
    expect(msg).toContain("Não diga que está confirmado");
  });

  it("confirmado não ganha aviso nenhum — e o campo é false, não ausente", async () => {
    deps.marcar.mockResolvedValue(compromisso({ status: "confirmed" }));

    const r = (await crmBookAppointment.handler(ENTRADA, CTX)) as Record<string, unknown>;

    expect(r.aguarda_confirmacao).toBe(false);
    // Ausente faria o modelo ter que distinguir "não veio" de "false"; um
    // booleano sempre presente não tem essa ambiguidade.
    expect("aguarda_confirmacao" in r).toBe(true);
    expect(r.mensagem).toBeUndefined();
  });

  it("⚠️ os DOIS pending são coisas diferentes, e os dois avisos convivem", async () => {
    deps.marcar.mockResolvedValue(
      compromisso({ status: "pending", meeting_state: "pending" }),
    );

    const r = (await crmBookAppointment.handler(ENTRADA, CTX)) as Record<string, unknown>;
    const msg = String(r.mensagem);

    expect(r.aguarda_confirmacao).toBe(true);
    expect(msg).toContain("is NOT confirmed yet:"); // status do compromisso
    expect(msg).toContain("The link is still being created."); // meeting_state
  });

  it("o link pendente sozinho NÃO vira aviso de confirmação", async () => {
    deps.marcar.mockResolvedValue(
      compromisso({ status: "confirmed", meeting_state: "pending" }),
    );

    const r = (await crmBookAppointment.handler(ENTRADA, CTX)) as Record<string, unknown>;

    expect(r.aguarda_confirmacao).toBe(false);
    expect(String(r.mensagem)).toContain("The link is still being created.");
    expect(String(r.mensagem)).not.toContain("RESERVADO");
  });
});
