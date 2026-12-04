import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const COLLEAGUE = "00000000-0000-4000-8000-0000000000bb";
const TYPE = "00000000-0000-4000-8000-0000000000dd";

function sbOfTeste(calls: string[]) {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({
      data: { id: TYPE, name: "Aula", is_active: true, duration_minutes: 30, service_enabled: true },
      error: null,
    }),
  };
  return {
    from: () => q,
    rpc: async (name: string) => {
      calls.push(name);
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
}

const ctx = {
  organization_id: ORG,
  requestId: "req-4006",
  actor: { type: "user", id: OWNER, role: "agent" },
} as unknown as HandlerCtx;

const marking = {
  event_type_id: TYPE,
  starts_at: "2026-09-21T13:00:00.000Z",
  team_guest_user_ids: [COLLEAGUE],
};

describe("#4006 · the team is left out of the type of service", () => {
  it("POST with guests is 422 named and reservation is not called", async () => {
    const calls: string[] = [];
    await expect(marcarAgendamentoHandler(sbOfTeste(calls), ctx, marking)).rejects.toMatchObject({
      status: 422,
      code: "agenda_equipe_no_servico",
    });
    expect(calls).toEqual([]);
  });

  const screen = readFileSync("app/app/agenda/_client.tsx", "utf8");

  it("the screen does not show the guest buttons in a service", () => {
    expect(screen).toMatch(/\{!(?:tipo|eventType)\?\.servico \? \(\n              <fieldset>/);
  });

  it("marking the team and then switching to a service does not send the list", () => {
    const start = screen.search(/return (?:marcar|book)\b/);
    expect(start).toBeGreaterThan(-1);
    const block = screen.slice(start, screen.indexOf(".then((r) => {", start));
    expect(block).toMatch(/team_guest_user_ids:\s*(?:convidadosDaEquipe|teamGuestIds)\.length && !(?:tipo|eventType)\.servico/);
  });
});
