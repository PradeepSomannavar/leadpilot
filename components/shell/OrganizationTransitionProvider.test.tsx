import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE, OrganizationTransitionProvider } from "./OrganizationTransitionProvider";
import { notifySupportTransition } from "@/components/app/ImpersonateBanner";

vi.mock("@/lib/supabase/browser", () => ({ resetRealtimeAuthentication: vi.fn() }));

const reload = vi.fn();
const original = window.location;
const DOCUMENT_STARTED_HAS_MS = 5000;

beforeEach(() => {
  reload.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(performance, "now").mockReturnValue(DOCUMENT_STARTED_HAS_MS);
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", { configurable: true, value: original });
});

const mount = () => render(<OrganizationTransitionProvider><p>Tela</p></OrganizationTransitionProvider>);

describe("Tracking-switch notice issued before hydration", () => {
  it("A notice stored after the document starts reloads once on mount", () => {
    localStorage.setItem(NOTICE, String(Date.now() - 1000));
    mount();
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByTestId("organization-transition").textContent).toBe("Updating support session…");
  });

  it("A notice predating the document does not reload because the document already has new context", () => {
    localStorage.setItem(NOTICE, String(Date.now() - DOCUMENT_STARTED_HAS_MS - 1000));
    mount();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByTestId("organization-transition")).toBeNull();
  });

  it("A notice stored by this same tab does not reload even if the clock says it is later", () => {
    notifySupportTransition();
    mount();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByTestId("organization-transition")).toBeNull();
  });

  it("Another tab's notice newer than this tab's notice reloads again", () => {
    notifySupportTransition();
    localStorage.setItem(NOTICE, String(Date.now() + 1));
    mount();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("Without any notice, does not reload", () => {
    mount();
    expect(reload).not.toHaveBeenCalled();
  });

  it("Blocked storage mounts without crashing or reloading", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("bloqueado", "SecurityError"); });
    mount();
    expect(screen.getByText("Tela")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("Neighboring tab: storage-event reload opens only one document", () => {
  it("The document opened by event reload does not reload a second time", () => {
    const documentA = mount();
    const nowLocal = Date.now();
    const timestamp = String(nowLocal);
    localStorage.setItem(NOTICE, timestamp);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: NOTICE, newValue: timestamp })); });
    expect(reload).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(NOTICE)).toBe(timestamp);
    documentA.unmount();

    reload.mockClear();
    vi.spyOn(performance, "now").mockReturnValue(0.2);
    vi.spyOn(Date, "now").mockReturnValue(nowLocal);
    expect(Date.now() - performance.now() - Number(timestamp)).toBeLessThanOrEqual(0);
    mount();
    expect(reload).not.toHaveBeenCalled();
  });

  it("A newer notice issued after the handled notice still reloads the tab", () => {
    const documentALocal = mount();
    const timestampLocal = String(Date.now());
    localStorage.setItem(NOTICE, timestampLocal);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: NOTICE, newValue: timestampLocal })); });
    documentALocal.unmount();
    mount();

    reload.mockClear();
    const timestampNew = String(Date.now() + 1);
    localStorage.setItem(NOTICE, timestampNew);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: NOTICE, newValue: timestampNew })); });
    expect(reload).toHaveBeenCalledOnce();
  });
});
