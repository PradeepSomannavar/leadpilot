import { describe, expect, it } from "vitest";

import { avisosDoBanco, carimboDaTransacao, type EventoDeNegocio } from "./aviso-de-negocio";

const CURRENT = "2026-10-25T15:00:01.123456Z";
const event = (created_at: string): EventoDeNegocio => ({
  organization_id: "org-a", entity_id: "lead-a", event_type: "lead.assigned",
  to_user_id: "pessoa-a", created_at,
});
function notify(created_at: string) {
  return avisosDoBanco({
    organizationId: "org-a", leadId: "lead-a", carimboDoUpdate: carimboDaTransacao(CURRENT)!,
    novo: { owner_user_id: "pessoa-a", status: "open" }, userId: "pessoa-a", eventos: [event(created_at)],
  });
}

describe("the event must belong to the exact same transaction, without an approximation window", () => {
  it.each([
    "2026-10-25T15:00:00.123456Z",
    "2026-10-25T15:00:01.122456Z",
    "2026-10-25T15:00:01.124456Z",
    "2026-10-25T14:59:59.623456Z",
    "2026-10-25T15:00:02.623456Z",
    "2026-10-25T15:00:01.123455Z",
    "2026-10-25T15:00:01.123457Z",
  ])("does not announce a neighboring assignment: %s", (instant) => {
    expect(notify(instant)).toEqual([]);
  });

  it.each([CURRENT, "2026-10-25T12:00:01.123456-03:00", "2026-10-25T15:00:01.123456+00:00"])(
    "control: the same instant announces the assignment: %s", (instant) => {
      expect(notify(instant)).toEqual(["lead_assigned"]);
    },
  );

  it("precision zeros and different offsets represent the same instant", () => {
    expect(carimboDaTransacao("2026-10-25T15:00:01.123000Z"))
      .toBe(carimboDaTransacao("2026-10-25T12:00:01.123-03:00"));
    expect(carimboDaTransacao("2026-10-25T15:00:01Z"))
      .toBe(carimboDaTransacao("2026-10-25 15:00:01.000000+00"));
  });

  it.each([undefined, null, "ontem", "2026-10-25T15:00:01", "2026-10-25T15:00:01.1234567Z"])(
    "without an unambiguous instant the match is refused: %s", (value) => {
      expect(carimboDaTransacao(value)).toBeNull();
    },
  );
});
