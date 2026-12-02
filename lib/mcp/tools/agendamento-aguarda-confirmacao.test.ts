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

const ENTRY = {
  event_type_slug: "consulta",
  starts_at: "2026-12-01T12:00:00.000Z",
  contact_id: "22222222-2222-4222-8222-222222222222",
} as never;

function appointment(over: Record<string, unknown>) {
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

describe("crm_book_appointment — marcado nãthe é confirmado", () => {
  it("pendente avisa that still NÃthe está confirmado", async () => {
    deps.marcar.mockResolvedValue(appointment({ status: "pending" }));

    const r = (await crmBookAppointment.handler(ENTRY, CTX)) as Record<string, unknown>;

    expect(r.marcado).toBe(true);
    expect(r.aguarda_confirmacao).toBe(true);
    const msg = String(r.mensagem);
    expect(msg).toContain("The time was RESERVED for this person, and nobody else can take it — but");
    expect(msg).toContain("is NOT confirmed yet:");

    expect(msg).toContain("Não diga que está confirmado");
  });

  it("confirmado nãthe ganha aviso none — and the field é false, nãthe ausente", async () => {
    deps.marcar.mockResolvedValue(appointment({ status: "confirmed" }));

    const r = (await crmBookAppointment.handler(ENTRY, CTX)) as Record<string, unknown>;

    expect(r.aguarda_confirmacao).toBe(false);


    expect("aguarda_confirmacao" in r).toBe(true);
    expect(r.mensagem).toBeUndefined();
  });

  it("⚠️ the DOIS pending sãthe coisas diferentes, and the dois avisos convivem", async () => {
    deps.marcar.mockResolvedValue(
      appointment({ status: "pending", meeting_state: "pending" }),
    );

    const r = (await crmBookAppointment.handler(ENTRY, CTX)) as Record<string, unknown>;
    const msg = String(r.mensagem);

    expect(r.aguarda_confirmacao).toBe(true);
    expect(msg).toContain("is NOT confirmed yet:");
    expect(msg).toContain("The link is still being created.");
  });

  it("the link pendente sozinho NÃthe vira aviso of confirmaçãthe", async () => {
    deps.marcar.mockResolvedValue(
      appointment({ status: "confirmed", meeting_state: "pending" }),
    );

    const r = (await crmBookAppointment.handler(ENTRY, CTX)) as Record<string, unknown>;

    expect(r.aguarda_confirmacao).toBe(false);
    expect(String(r.mensagem)).toContain("The link is still being created.");
    expect(String(r.mensagem)).not.toContain("RESERVADO");
  });
});
