import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const TYPE_RECORDED = {
  id: "tipo-1",
  name: "Meeting",
  levar_dados_do_negocio: true,
  buffer_before_minutes: 5,
};


function projetar(columns: string, row: Record<string, unknown>) {
  const requests = columns.split(",").map((c) => c.trim());
  return Object.fromEntries(Object.entries(row).filter(([k]) => requests.includes(k)));
}

function query(date: unknown) {
  const answer = { data: date, error: null };
  const elo = {
    eq: () => elo,
    is: () => elo,
    order: () => elo,
    maybeSingle: () => Promise.resolve(answer),
    then: (ok: (r: typeof answer) => unknown) => Promise.resolve(answer).then(ok),
  };
  return elo;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) =>
        query(table === "calendar_event_types" ? [projetar(columns, TYPE_RECORDED)] : null),
    }),
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: async () => ({ id: "u", is_platform_admin: false, idioma: "pt-BR" }),
  resolveActiveOrg: async () => ({ orgId: "org", role: "admin" }),
}));
vi.mock("@/lib/channels/selectable", () => ({ listSelectableChannels: async () => [] }));
vi.mock("@/lib/agenda/lembrete-por-modelo", () => ({ modelosQueOLembreteEnvia: async () => [] }));
vi.mock("@/lib/agenda/rotulos-dos-responsaveis", () => ({
  rotulosDosResponsaveisDaAgenda: async () => new Map(),
}));
vi.mock("@/app/app/settings/tenant/agenda/_client", () => ({
  TiposDeAgendamentoClient: function TypesOfAppointmentClient() {
    return null;
  },
}));

function findForm(inValue: ReactNode): ReactElement<{ tiposIniciais: unknown[] }> | null {
  for (const child of Children.toArray(inValue)) {
    if (!isValidElement<{ children?: ReactNode; tiposIniciais?: unknown[] }>(child)) continue;
    if (child.props.tiposIniciais) return child as ReactElement<{ tiposIniciais: unknown[] }>;
    const inside = findForm(child.props.children);
    if (inside) return inside;
  }
  return null;
}

describe("#4006 · the type screen reopens with what is in the bank", () => {
  it("the connected key arrives linked to the form", async () => {
    const { default: Page } = await import("@/app/app/settings/tenant/agenda/page");

    const form = findForm(await Page());

    expect(form?.props.tiposIniciais).toEqual([
      expect.objectContaining({ id: "tipo-1", levar_dados_do_negocio: true }),
    ]);
  });
});
