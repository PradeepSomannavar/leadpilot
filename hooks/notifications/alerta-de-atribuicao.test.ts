import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { entregarAvisoFalso: deliverFakeNotice, canais: channels, eventosDoBancoFalso: fakeDatabaseEvents } = vi.hoisted(() => ({
  entregarAvisoFalso: vi.fn(),
  canais: {} as Record<string, (p: unknown) => void>,
  eventosDoBancoFalso: vi.fn(async (_leadId: string): Promise<unknown[]> => []),
}));

vi.mock("@/lib/notifications/deliver", () => ({ deliverNotice: deliverFakeNotice }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1" }),
  useUser: () => ({ id: "vendedor-1", email: "vendedor@empresa.test", full_name: "Vendedor" }),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { name: string; onChange: (p: unknown) => void }) => {
    channels[opts.name] = opts.onChange;
    return { status: "subscribed" };
  },
}));
vi.mock("./eventos-do-negocio", () => ({
  buscaEventosDoNegocio: (leadId: string) => fakeDatabaseEvents(leadId),
}));

import {
  avisosDoBanco,
  avisosDoNegocio,
  carimboDaTransacao,
  estadoDoAntigo,
  estadoDoNovo,
  type EstadoVisto,
  type EventoDeNegocio,
} from "./aviso-de-negocio";
import { useCrmAlerts } from "./useCrmAlerts";

const SALESPERSON = "vendedor-1";
const OTHER = "outro-vendedor";

const TIMESTAMP = "2026-10-25T12:00:00.000Z";
const TIMESTAMP_AFTER = "2026-10-25T12:05:00.000Z";

function eventUpdate(newValue: Record<string, unknown>, old: Record<string, unknown> | null): unknown {
  return { eventType: "UPDATE", new: newValue, old: old };
}

function deal(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "lead-1", title: "Ana Lima", pipeline_id: "pipe-1", status: "open", ...extra };
}

function databaseEvent(extra: Partial<EventoDeNegocio> = {}): EventoDeNegocio {
  return {
    organization_id: "org-1",
    event_type: "lead.assigned",
    entity_id: "lead-1",
    created_at: TIMESTAMP,
    to_user_id: SALESPERSON,
    ...extra,
  };
}

const drainQueue = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the function deciding notifications (#3040)", () => {
  it("(1) UPDATE without an assignee change does NOT notify — the defect", () => {
    const previous: EstadoVisto = { owner_user_id: SALESPERSON, status: "open" };
    expect(avisosDoNegocio(previous, estadoDoNovo(deal({ owner_user_id: SALESPERSON })), SALESPERSON)).toEqual([]);
    expect(avisosDoNegocio(previous, { owner_user_id: SALESPERSON, status: "open" }, SALESPERSON)).toEqual([]);
  });

  it("(2) a real assignment notifies — from A to B and from nobody to A", () => {
    expect(
      avisosDoNegocio(
        { owner_user_id: OTHER, status: "open" },
        { owner_user_id: SALESPERSON, status: "open" },
        SALESPERSON,
      ),
    ).toEqual(["lead_assigned"]);
    expect(
      avisosDoNegocio(
        { owner_user_id: null, status: "open" },
        { owner_user_id: SALESPERSON, status: "open" },
        SALESPERSON,
      ),
    ).toEqual(["lead_assigned"]);
    expect(
      avisosDoNegocio(
        { owner_user_id: null, status: "open" },
        { owner_user_id: OTHER, status: "open" },
        SALESPERSON,
      ),
    ).toEqual([]);
  });

  it("(3) lead_won/lead_lost follow the same criterion — a status change, not any UPDATE", () => {
    const mine: EstadoVisto = { owner_user_id: SALESPERSON, status: "open" };
    expect(avisosDoNegocio(mine, { owner_user_id: SALESPERSON, status: "won" }, SALESPERSON)).toEqual(["lead_won"]);
    expect(avisosDoNegocio(mine, { owner_user_id: SALESPERSON, status: "lost" }, SALESPERSON)).toEqual(["lead_lost"]);
    const won: EstadoVisto = { owner_user_id: SALESPERSON, status: "won" };
    expect(avisosDoNegocio(won, { owner_user_id: SALESPERSON, status: "won" }, SALESPERSON)).toEqual([]);
    const lost: EstadoVisto = { owner_user_id: SALESPERSON, status: "lost" };
    expect(avisosDoNegocio(lost, { owner_user_id: SALESPERSON, status: "lost" }, SALESPERSON)).toEqual([]);
  });

  it("(4) the first event for a deal without known history does not notify", () => {
    expect(avisosDoNegocio(null, { owner_user_id: SALESPERSON, status: "won" }, SALESPERSON)).toEqual([]);
    expect(avisosDoNegocio(null, { owner_user_id: SALESPERSON, status: "lost" }, SALESPERSON)).toEqual([]);
    expect(avisosDoNegocio(null, { owner_user_id: SALESPERSON, status: "open" }, SALESPERSON)).toEqual([]);
  });

  it("`old` without fields is UNKNOWN, not 'unassigned'", () => {
    expect(estadoDoAntigo({ id: "lead-1" })).toBeNull();
    expect(estadoDoAntigo(null)).toBeNull();
    expect(estadoDoAntigo({})).toBeNull();
    expect(estadoDoAntigo({ owner_user_id: null, status: "open" })).toEqual({
      owner_user_id: null,
      status: "open",
    });
  });
});

describe("the database-backed rule when the session has no history (#3224)", () => {
  const timestamp = carimboDaTransacao(TIMESTAMP) as string;

  const decide = (entry: Partial<Parameters<typeof avisosDoBanco>[0]> = {}): ReturnType<typeof avisosDoBanco> =>
    avisosDoBanco({
      organizationId: "org-1",
      leadId: "lead-1",
      carimboDoUpdate: timestamp,
      eventos: [databaseEvent()],
      novo: { owner_user_id: SALESPERSON, status: "open" },
      userId: SALESPERSON,
      ...entry,
    });

  it("an event from the SAME transaction, SAME deal, and SAME organization decides", () => {
    expect(decide()).toEqual(["lead_assigned"]);
    expect(decide({ eventos: [databaseEvent({ event_type: "lead.won" })], novo: { owner_user_id: SALESPERSON, status: "won" } })).toEqual(["lead_won"]);
    expect(decide({ eventos: [databaseEvent({ event_type: "lead.lost" })], novo: { owner_user_id: SALESPERSON, status: "lost" } })).toEqual(["lead_lost"]);
  });

  it("(D) another organization → silence, even with an otherwise correct event", () => {
    expect(decide({ eventos: [databaseEvent({ organization_id: "org-de-fora" })] })).toEqual([]);
  });

  it("another deal → silence (the event belongs to a neighbor)", () => {
    expect(decide({ eventos: [databaseEvent({ entity_id: "lead-9" })] })).toEqual([]);
  });

  it("an event from ANOTHER transaction → silence: #3040 does not return", () => {
    expect(decide({ eventos: [databaseEvent({ created_at: "2026-10-24T09:00:00.000Z" })] })).toEqual([]);
    expect(decide({ carimboDoUpdate: "" })).toEqual([]);
  });

  it("an agent owner does not become a human notice: null to_user_id is not for me", () => {
    expect(decide({ eventos: [databaseEvent({ to_user_id: null })] })).toEqual([]);
    expect(decide({ eventos: [databaseEvent({ to_user_id: OTHER })] })).toEqual([]);
  });

  it("new status differs from the event: database win with open state does not notify", () => {
    expect(
      decide({ eventos: [databaseEvent({ event_type: "lead.won" })], novo: { owner_user_id: SALESPERSON, status: "open" } }),
    ).toEqual([]);
  });

  it("anyone other than the current assignee receives nothing, as with memory", () => {
    expect(decide({ novo: { owner_user_id: OTHER, status: "open" } })).toEqual([]);
    expect(decide({ novo: { owner_user_id: null, status: "won" } })).toEqual([]);
  });
});

describe("the real hook fed by the Realtime channel", () => {
  let onDealUpdate: (p: unknown) => void;

  beforeEach(() => {
    deliverFakeNotice.mockClear();
    fakeDatabaseEvents.mockReset();
    fakeDatabaseEvents.mockResolvedValue([]);
    renderHook(() => useCrmAlerts());
    const channel = channels["alerts-leads-org-1"];
    if (!channel) throw new Error("o hook não assinou o canal de negócios");
    onDealUpdate = channel;
  });

  it("two salesperson messages on their own deal do not notify — the #3040 defect", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, last_activity_at: "2026-10-21T10:00:00Z" }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, last_activity_at: "2026-10-21T10:04:00Z" }), { id: "lead-1" }));
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, last_activity_at: "2026-10-21T10:09:00Z" }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
  });

  it("a real assignment notifies with the deal's title and destination", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: OTHER }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON }), { id: "lead-1" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    expect(deliverFakeNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "lead_assigned",
        kind: "lead_assigned",
        title: "Lead assigned to you",
        body: "Ana Lima",
        tag: "lead-1",
        href: "/app/pipelines/pipe-1",
      }),
    );
  });

  it("an unassigned deal also notifies the assignment recipient", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: null }), { id: "lead-1" }));
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON }), { id: "lead-1" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
  });

  it("won and lost only notify on actual status changes; the first event stays quiet", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, status: "won" }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, status: "won" }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
    onDealUpdate(eventUpdate(deal({ id: "lead-2", owner_user_id: SALESPERSON, status: "open" }), { id: "lead-2" }));
    onDealUpdate(eventUpdate(deal({ id: "lead-2", owner_user_id: SALESPERSON, status: "won" }), { id: "lead-2" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    expect(deliverFakeNotice).toHaveBeenCalledWith(
      expect.objectContaining({ category: "lead_won", title: "Lead won", tag: "lead-2" }),
    );
    onDealUpdate(eventUpdate(deal({ id: "lead-3", owner_user_id: SALESPERSON, status: "open" }), { id: "lead-3" }));
    onDealUpdate(eventUpdate(deal({ id: "lead-3", owner_user_id: SALESPERSON, status: "lost" }), { id: "lead-3" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(2);
    expect(deliverFakeNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "lead_lost", title: "Lead lost", tag: "lead-3" }),
    );
  });

  it("an installation with REPLICA IDENTITY FULL (complete old) notifies on the first event again", () => {
    onDealUpdate(
      eventUpdate(deal({ owner_user_id: SALESPERSON }), { owner_user_id: null, status: "open" }),
    );
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    expect(deliverFakeNotice).toHaveBeenCalledWith(expect.objectContaining({ category: "lead_assigned" }));
  });
});

describe("the hook asks the database when the session has never seen the deal (#3224)", () => {
  let onDealUpdate: (p: unknown) => void;

  beforeEach(() => {
    deliverFakeNotice.mockClear();
    fakeDatabaseEvents.mockReset();
    fakeDatabaseEvents.mockResolvedValue([]);
    renderHook(() => useCrmAlerts());
    const channel = channels["alerts-leads-org-1"];
    if (!channel) throw new Error("o hook não assinou o canal de negócios");
    onDealUpdate = channel;
  });

  it("(A) unseen deal: assignment comes from the database exactly once", async () => {
    fakeDatabaseEvents.mockResolvedValue([databaseEvent()]);
    const assignment = eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP }), { id: "lead-1" });
    onDealUpdate(assignment);
    await vi.waitFor(() => expect(deliverFakeNotice).toHaveBeenCalledTimes(1));
    expect(deliverFakeNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "lead_assigned",
        kind: "lead_assigned",
        title: "Lead assigned to you",
        body: "Ana Lima",
        tag: "lead-1",
        href: "/app/pipelines/pipe-1",
      }),
    );
    onDealUpdate(assignment);
    await drainQueue();
    expect(fakeDatabaseEvents).toHaveBeenCalledTimes(1);
    expect(fakeDatabaseEvents).toHaveBeenCalledWith("lead-1");
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
  });

  it("(A) won and lost notices for unseen deals also arrive", async () => {
    fakeDatabaseEvents.mockResolvedValue([databaseEvent({ event_type: "lead.won" })]);
    onDealUpdate(
      eventUpdate(deal({ owner_user_id: SALESPERSON, status: "won", updated_at: TIMESTAMP }), { id: "lead-1" }),
    );
    await vi.waitFor(() => expect(deliverFakeNotice).toHaveBeenCalledTimes(1));
    expect(deliverFakeNotice).toHaveBeenCalledWith(
      expect.objectContaining({ category: "lead_won", kind: "lead_won", title: "Lead won", tag: "lead-1" }),
    );

    fakeDatabaseEvents.mockResolvedValue([
      databaseEvent({ event_type: "lead.lost", entity_id: "lead-2", created_at: TIMESTAMP_AFTER }),
    ]);
    onDealUpdate(
      eventUpdate(
        deal({ id: "lead-2", owner_user_id: SALESPERSON, status: "lost", updated_at: TIMESTAMP_AFTER }),
        { id: "lead-2" },
      ),
    );
    await vi.waitFor(() => expect(deliverFakeNotice).toHaveBeenCalledTimes(2));
    expect(deliverFakeNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "lead_lost", kind: "lead_lost", title: "Lead lost", tag: "lead-2" }),
    );
  });

  it("(A) assignment comes from the database and win from memory: two events, two notices", async () => {
    fakeDatabaseEvents.mockResolvedValue([databaseEvent()]);
    onDealUpdate(
      eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP }), { id: "lead-1" }),
    );
    await vi.waitFor(() => expect(deliverFakeNotice).toHaveBeenCalledTimes(1));
    onDealUpdate(
      eventUpdate(deal({ owner_user_id: SALESPERSON, status: "won", updated_at: TIMESTAMP_AFTER }), { id: "lead-1" }),
    );
    expect(deliverFakeNotice).toHaveBeenCalledTimes(2);
    expect(deliverFakeNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "lead_won", title: "Lead won" }),
    );
    expect(fakeDatabaseEvents).toHaveBeenCalledTimes(1);
  });

  it("(B) known history: notice unchanged, without querying the database", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: OTHER, updated_at: TIMESTAMP }), { id: "lead-1" }));
    expect(deliverFakeNotice).not.toHaveBeenCalled();
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP_AFTER }), { id: "lead-1" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    expect(fakeDatabaseEvents).not.toHaveBeenCalled();
  });

  it("(B) #3040 does not return: a database event from ANOTHER transaction does not notify", async () => {
    fakeDatabaseEvents.mockResolvedValue([
      databaseEvent({ created_at: "2026-10-24T09:00:00.000Z" }),
    ]);
    onDealUpdate(
      eventUpdate(
        deal({
          owner_user_id: SALESPERSON,
          updated_at: TIMESTAMP,
          last_activity_at: TIMESTAMP,
        }),
        { id: "lead-1" },
      ),
    );
    await drainQueue();
    expect(deliverFakeNotice).not.toHaveBeenCalled();
  });

  it("(C) redelivering the same UPDATE image neither repeats the notice nor queries twice", () => {
    onDealUpdate(eventUpdate(deal({ owner_user_id: OTHER, updated_at: TIMESTAMP }), { id: "lead-1" }));
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP_AFTER }), { id: "lead-1" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    onDealUpdate(eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP_AFTER }), { id: "lead-1" }));
    expect(deliverFakeNotice).toHaveBeenCalledTimes(1);
    expect(fakeDatabaseEvents).not.toHaveBeenCalled();
  });

  it("(D) another organization's event never becomes a notice", async () => {
    fakeDatabaseEvents.mockResolvedValue([
      databaseEvent({ organization_id: "org-de-fora" }),
    ]);
    onDealUpdate(
      eventUpdate(deal({ owner_user_id: SALESPERSON, updated_at: TIMESTAMP }), { id: "lead-1" }),
    );
    await drainQueue();
    expect(deliverFakeNotice).not.toHaveBeenCalled();
  });
});
