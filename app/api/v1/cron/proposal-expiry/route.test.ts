import { describe, expect, it } from "vitest";
import { encontrarPropostasVencidas } from "./route";

const TIMEZONES = new Map<string, string>();

describe("encontrarPropostasVencidas", () => {
  it("proposta enviada com valid_until no passado: vencida", () => {
    const r = encontrarPropostasVencidas(
      [{ id: "p1", organization_id: "org-1", lead_id: "l1", contact_id: "c1", status: "enviada", valid_until: "2026-09-01" }],
      new Date("2026-09-17"),
      TIMEZONES,
    );
    expect(r).toHaveLength(1);
  });

  it("valid_until no futuro: não vence", () => {
    const r = encontrarPropostasVencidas(
      [{ id: "p1", organization_id: "org-1", lead_id: "l1", contact_id: "c1", status: "enviada", valid_until: "2026-12-01" }],
      new Date("2026-09-17"),
      TIMEZONES,
    );
    expect(r).toHaveLength(0);
  });

  it("status já decidido (aceita/recusada): não vence de novo", () => {
    const r = encontrarPropostasVencidas(
      [{ id: "p1", organization_id: "org-1", lead_id: "l1", contact_id: "c1", status: "aceita", valid_until: "2026-09-01" }],
      new Date("2026-09-17"),
      TIMEZONES,
    );
    expect(r).toHaveLength(0);
  });

  it("valid_until nulo: nunca vence (rascunho sem prazo definido não deveria chegar aqui, mas se chegar, não quebra)", () => {
    const r = encontrarPropostasVencidas(
      [{ id: "p1", organization_id: "org-1", lead_id: "l1", contact_id: "c1", status: "enviada", valid_until: null }],
      new Date("2026-09-17"),
      TIMEZONES,
    );
    expect(r).toHaveLength(0);
  });

  it("duas organizações em fusos diferentes: 'hoje' é calculado POR ORGANIZAÇÃO, não globalmente (D8)", () => {
    // 2026-06-16T02:00:00Z: já é 15/06 às 23h em America/Sao_Paulo (UTC-3),
    // but it's already 06/16 in Europe/Lisbon (European summer, UTC+1 => 03h).
    const now = new Date("2026-06-16T02:00:00Z");
    const timezoneByOrganization = new Map([["org-sp", "America/Sao_Paulo"], ["org-lisboa", "Europe/Lisbon"]]);
    const proposals = [
      { id: "p1", organization_id: "org-sp", lead_id: "l1", contact_id: "c1", status: "enviada", valid_until: "2026-06-15" },
      { id: "p2", organization_id: "org-lisboa", lead_id: "l2", contact_id: "c2", status: "enviada", valid_until: "2026-06-15" },
    ];
    const expired = encontrarPropostasVencidas(proposals, now, timezoneByOrganization);
    // org-sp: "today" is still 06/15 there — the proposal has NOT expired yet.
    // org-lisboa: "today" is already 06/16 there — the proposal HAS expired.
    expect(expired.map((p) => p.id)).toEqual(["p2"]);
  });
});
