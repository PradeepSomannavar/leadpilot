import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sessao: session, canais: channels, buscar: search, entregar: deliver } = vi.hoisted(() => ({
  sessao: { orgId: "org-a" as string | null, userId: "pessoa-a" },
  canais: {} as Record<string, (payload: unknown) => void>,
  buscar: vi.fn(),
  entregar: vi.fn(),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => session.orgId ? { orgId: session.orgId } : null,
  useUser: () => ({ id: session.userId, email: "sintetico@example.test", full_name: "Pessoa sintética" }),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { name: string; onChange: (p: unknown) => void }) => {
    channels[opts.name] = opts.onChange;
    return { status: "subscribed" };
  },
}));
vi.mock("./eventos-do-negocio", () => ({ buscaEventosDoNegocio: search }));
vi.mock("@/lib/notifications/deliver", () => ({ entregarAviso: deliver }));

import type { EventoDeNegocio } from "./aviso-de-negocio";
import { useCrmAlerts } from "./useCrmAlerts";

const TIMESTAMP = "2026-10-25T15:00:01.123456Z";
const LEAD = "negocio-a";
function pending() {
  let resolveLocal!: (events: EventoDeNegocio[]) => void;
  const promise = new Promise<EventoDeNegocio[]>((resolve) => { resolveLocal = resolve; });
  return { promessa: promise, resolver: resolveLocal };
}
function row(orgId = "org-a", userId = "pessoa-a"): EventoDeNegocio {
  return { organization_id: orgId, entity_id: LEAD, event_type: "lead.assigned", created_at: TIMESTAMP, to_user_id: userId };
}
function update(owner: string | null = "pessoa-a", extra: Record<string, unknown> = {}) {
  return {
    old: { id: LEAD },
    new: { id: LEAD, organization_id: session.orgId, title: "Negócio sintético", pipeline_id: "funil-a", status: "open", updated_at: TIMESTAMP, owner_user_id: owner, ...extra },
  };
}
function emit(owner: string | null = "pessoa-a", extra: Record<string, unknown> = {}) {
  act(() => { channels[`alerts-leads-${session.orgId}`]!(update(owner, extra)); });
}
async function respond(p: ReturnType<typeof pending>, events = [row()]) {
  await act(async () => { p.resolver(events); await p.promessa; });
}

beforeEach(() => {
  vi.clearAllMocks();
  search.mockReset();
  session.orgId = "org-a";
  session.userId = "pessoa-a";
  for (const name of Object.keys(channels)) delete channels[name];
});

describe("a pending notice query belongs to the context where it started", () => {
  it.each(["org", "pessoa", "sem-org"])("discards the response after changing %s", async (change) => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    const hook = renderHook(() => useCrmAlerts());
    emit();
    expect(search).toHaveBeenCalledWith(LEAD);
    act(() => {
      if (change === "org") session.orgId = "org-b";
      else if (change === "pessoa") session.userId = "pessoa-b";
      else session.orgId = null;
      hook.rerender();
    });
    await respond(p);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("discards the response after unmounting the hook", async () => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    const hook = renderHook(() => useCrmAlerts());
    emit();
    hook.unmount();
    await respond(p);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("returning to organization A does not revalidate an old query; the current generation still notifies", async () => {
    const old = pending();
    const current = pending();
    search.mockReturnValueOnce(old.promessa).mockReturnValueOnce(current.promessa);
    const hook = renderHook(() => useCrmAlerts());
    emit();
    act(() => { session.orgId = "org-b"; hook.rerender(); });
    act(() => { session.orgId = "org-a"; hook.rerender(); });
    emit();
    expect(search).toHaveBeenCalledTimes(2);
    await respond(old);
    expect(deliver).not.toHaveBeenCalled();
    await respond(current);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ category: "lead_assigned", tag: LEAD }));
  });

  it.each([null, "pessoa-b"])("a later UPDATE removes the assignee (%s): the old response does not notify", async (ownerLocal) => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    renderHook(() => useCrmAlerts());
    emit();
    emit(ownerLocal, { updated_at: "2026-10-25T15:00:02.123456Z" });
    await respond(p);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("reassigning the same person does not revalidate the query from before removal", async () => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    renderHook(() => useCrmAlerts());
    emit();
    emit("pessoa-b", { updated_at: "2026-10-25T15:00:02.123456Z" });
    emit("pessoa-a", { updated_at: "2026-10-25T15:00:03.123456Z" });
    expect(deliver).toHaveBeenCalledTimes(1);
    await respond(p);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("control: active context and retained assignee receive the confirmed event", async () => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    renderHook(() => useCrmAlerts());
    emit();
    await respond(p);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ category: "lead_assigned", tag: LEAD, body: "Negócio sintético" }));
  });

  it("control: an irrelevant UPDATE with the same owner does not cancel pending confirmation", async () => {
    const p = pending();
    search.mockReturnValueOnce(p.promessa);
    renderHook(() => useCrmAlerts());
    emit();
    emit("pessoa-a", { updated_at: "2026-10-25T15:00:02.123456Z", last_activity_at: "2026-10-25T15:00:02.123456Z" });
    await respond(p);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
  });
});
