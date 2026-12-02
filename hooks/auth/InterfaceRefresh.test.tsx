import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), realtime: vi.fn(), toast: vi.fn(), aviso: vi.fn(), recarregar: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { info: mocks.toast, warning: mocks.aviso } }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({ useRealtimeChannel: mocks.realtime }));
vi.mock("@/lib/auth/recarregar-aba", () => ({ recarregarAba: mocks.recarregar }));
import { InterfaceRefresh } from "./InterfaceRefresh";
const a = { orgId: "a", name: "A", role: "agent" as const, interface_settings: { preset: "completa" as const } };
const fetcher = vi.fn();
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const response = (org: string, preset = "simplificada") => ({ ok: true, json: async () => ({ data: { organization_id: org, signature: JSON.stringify({ preset }) } }) });
it("invalidation during a stale read triggers a fresh read without waiting for polling", async () => {
  let resolveOld!: (value: ReturnType<typeof response>) => void;
  fetcher.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce(response("a"));
  render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({}); });
  await act(async () => {
    mocks.realtime.mock.lastCall![0].onChange({});
    mocks.realtime.mock.lastCall![0].onChange({});
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).not.toHaveBeenCalled();
  await act(async () => { resolveOld(response("a", "completa")); });
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(mocks.toast).toHaveBeenCalledOnce();
});
it("pending invalidation for A does not reread or interfere with B's in-flight query", async () => {
  let resolveThe!: (value: ReturnType<typeof response>) => void;
  let resolveB!: (value: ReturnType<typeof response>) => void;
  fetcher.mockReturnValueOnce(new Promise(resolve => { resolveThe = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { resolveB = resolve; }))
    .mockResolvedValueOnce(response("b"));
  const view = render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => {
    mocks.realtime.mock.lastCall![0].onChange({});
    mocks.realtime.mock.lastCall![0].onChange({});
  });
  view.rerender(<InterfaceRefresh userId="user" org={{ ...a, orgId: "b" }} support={false} />);
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({}); });
  await act(async () => { resolveThe(response("a")); });
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({}); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(mocks.refresh).not.toHaveBeenCalled();
  await act(async () => { resolveB(response("b", "completa")); });
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("unmounting discards pending invalidation without another query or refresh", async () => {
  let resolveOld!: (value: ReturnType<typeof response>) => void;
  fetcher.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
  const view = render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => {
    mocks.realtime.mock.lastCall![0].onChange({});
    mocks.realtime.mock.lastCall![0].onChange({});
  });
  view.unmount();
  await act(async () => { resolveOld(response("a")); });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it("an event only invalidates: rereads authenticated context and refresh preserves the document", async () => {
  fetcher.mockResolvedValue(response("a"));
  render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({ interface_settings: { preset: "fake" } }); });
  expect(fetcher).toHaveBeenCalledWith("/api/v1/auth/interface", { cache: "no-store" });
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalled();
});
it("a delayed response from A does not update context after switching to B", async () => {
  let resolve!: (v: unknown) => void;
  fetcher.mockReturnValue(new Promise(r => { resolve = r; }));
  const view = render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({}); });
  view.rerender(<InterfaceRefresh userId="user" org={{ ...a, orgId: "b" }} support={false} />);
  await act(async () => { resolve(response("a")); });
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it("focus covers lost events; support neither subscribes nor queries member preferences", async () => {
  fetcher.mockResolvedValue(response("a"));
  const view = render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mocks.refresh).toHaveBeenCalledOnce();
  view.rerender(<InterfaceRefresh userId="user" org={a} support />);
  expect(mocks.realtime.mock.lastCall![0].enabled).toBe(false);
  fetcher.mockClear();
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(fetcher).not.toHaveBeenCalled();
});
it("#2335 — a session change in another tab NOTIFIES, without silent refresh or automatic reload", async () => {
  fetcher.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        organization_id: "b",
        organization_name: "B",
        signature: JSON.stringify({ preset: "completa" }),
      },
    }),
  });
  render(<InterfaceRefresh userId="user" org={a} support={false} />);
  await act(async () => { mocks.realtime.mock.lastCall![0].onChange({}); });

  await waitFor(() => expect(mocks.aviso).toHaveBeenCalledOnce());
  const [message, options] = mocks.aviso.mock.calls[0]!;
  expect(message).toContain("This tab is on a different organization than the session.");
  expect(message).toContain("(A → B)");
  expect(options.id).toBe("org-divergente");
  expect(options.action.label).toBe("Reload");
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.recarregar).not.toHaveBeenCalled();
  options.action.onClick();
  expect(mocks.recarregar).toHaveBeenCalledOnce();
});
