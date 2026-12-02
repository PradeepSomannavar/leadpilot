import { describe, it, expect, vi } from "vitest";

import { avisarEnvioQueFalhou } from "@/lib/automation/desfecho-do-envio";

const ORG = "11111111-1111-4111-8111-111111111111";
const ENTRY = { organizationId: ORG, ruleName: "Boas-vindas do formulário", motivo: "O WhatsApp não respondeu." };

function admin(existing: unknown[], errorOfSearch: { message: string } | null = null) {
  const inserted: Record<string, unknown>[] = [];
  const filters: Record<string, unknown> = {};
  const search = {
    select: () => search,
    eq: (col: string, val: unknown) => { filters[col] = val; return search; },
    gte: (col: string, val: unknown) => { filters[col] = val; return search; },
    limit: async () => ({ data: errorOfSearch ? null : existing, error: errorOfSearch }),
  };
  const client = {
    from: () => ({
      ...search,
      insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null }; },
    }),
  };
  return { client: client as never, inseridos: inserted, filtros: filters };
}

describe("the gust doesn't bury the Central", () => {
  it("with a recent OPEN notice, the second failed submission does NOT open another", async () => {
    const { client, inseridos: inserted } = admin([{ id: "aviso-que-ja-existe" }]);
    await avisarEnvioQueFalhou(client, ENTRY);
    expect(inserted).toHaveLength(0);
  });

  it("no recent notice, let us know", async () => {
    const { client, inseridos: inserted } = admin([]);
    await avisarEnvioQueFalhou(client, ENTRY);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.kind).toBe("message_send_stuck");
    expect(inserted[0]?.severity).toBe("critical");

    expect(String(inserted[0]?.body)).toContain("Boas-vindas do formulário");
  });

  it("the search is for the OPEN ones from the SAME org, inside the window — not for any warning", async () => {
    const NOW = new Date("2026-08-25T12:00:00Z");
    const { client, filtros: filters } = admin([]);
    await avisarEnvioQueFalhou(client, ENTRY, NOW);

    expect(filters.organization_id).toBe(ORG);
    expect(filters.kind).toBe("message_send_stuck");


    expect(filters.status).toBe("open");


    expect(filters.created_at).toBe("2026-08-25T11:45:00.000Z");
  });
});

describe("fail OPEN: when the check breaks, the warning goes out", () => {
  it("error when fetching repeated warnings does not swallow the warning", async () => {
    const notice = vi.spyOn(await import("@/lib/logger").then((m) => m.logger), "warn")
      .mockImplementation(() => {});
    const { client, inseridos: inserted } = admin([], { message: "connection reset" });

    await avisarEnvioQueFalhou(client, ENTRY);

    expect(inserted).toHaveLength(1);
    expect(notice).toHaveBeenCalledOnce();
    notice.mockRestore();
  });
});
