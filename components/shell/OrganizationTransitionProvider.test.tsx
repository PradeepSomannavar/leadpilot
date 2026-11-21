import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVISO, OrganizationTransitionProvider } from "./OrganizationTransitionProvider";
import { notifySupportTransition } from "@/components/app/ImpersonateBanner";

vi.mock("@/lib/supabase/browser", () => ({ resetRealtimeAuthentication: vi.fn() }));

const reload = vi.fn();
const original = window.location;
const DOCUMENTO_COMECOU_HA_MS = 5000;

beforeEach(() => {
  reload.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(performance, "now").mockReturnValue(DOCUMENTO_COMECOU_HA_MS);
  // `window.location.reload` não é substituível direto no jsdom.
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", { configurable: true, value: original });
});

const montar = () => render(<OrganizationTransitionProvider><p>Tela</p></OrganizationTransitionProvider>);

describe("aviso de troca de acompanhamento dado antes da hidratação", () => {
  it("aviso gravado depois de o documento começar: recarrega uma vez ao montar", () => {
    localStorage.setItem(AVISO, String(Date.now() - 1000));
    montar();
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByTestId("organization-transition").textContent).toBe("Updating support session…");
  });

  it("aviso anterior ao documento: ele já nasceu com o contexto novo e não recarrega", () => {
    localStorage.setItem(AVISO, String(Date.now() - DOCUMENTO_COMECOU_HA_MS - 1000));
    montar();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByTestId("organization-transition")).toBeNull();
  });

  it("aviso gravado por esta mesma aba: não recarrega, mesmo que o relógio diga posterior", () => {
    notifySupportTransition();
    montar();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByTestId("organization-transition")).toBeNull();
  });

  it("aviso de outra aba depois do desta: volta a recarregar", () => {
    notifySupportTransition();
    localStorage.setItem(AVISO, String(Date.now() + 1));
    montar();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("sem aviso nenhum: não recarrega", () => {
    montar();
    expect(reload).not.toHaveBeenCalled();
  });

  it("armazenamento bloqueado: monta sem derrubar a tela e sem recarregar", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("bloqueado", "SecurityError"); });
    montar();
    expect(screen.getByText("Tela")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("aba vizinha: a recarga do evento storage abre um documento só", () => {
  it("o documento aberto pela recarga do evento não recarrega uma segunda vez", () => {
    const documentoA = montar();
    const agora = Date.now();
    const carimbo = String(agora); // a outra aba encerra o acompanhamento
    localStorage.setItem(AVISO, carimbo);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: AVISO, newValue: carimbo })); });
    // A recarga legítima acontece uma vez — e a aba marca o carimbo que tratou.
    expect(reload).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(AVISO)).toBe(carimbo);
    documentoA.unmount(); // a recarga troca o documento; a sessionStorage fica

    reload.mockClear();
    // Documento B, na MESMA aba: começou 0,2 ms ANTES do carimbo — a margem
    // negativa do trace. Relógio congelado para a conta não derivar.
    vi.spyOn(performance, "now").mockReturnValue(0.2);
    vi.spyOn(Date, "now").mockReturnValue(agora);
    expect(Date.now() - performance.now() - Number(carimbo)).toBeLessThanOrEqual(0);
    montar();
    // Sem o carimbo, a comparação de relógio diria "aviso posterior" e B
    // recarregaria: dois documentos. Com ele, um só.
    expect(reload).not.toHaveBeenCalled();
  });

  it("um aviso mais novo, dado depois do tratado, ainda recarrega a aba", () => {
    const documentoA = montar();
    const carimbo = String(Date.now());
    localStorage.setItem(AVISO, carimbo);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: AVISO, newValue: carimbo })); });
    documentoA.unmount();
    montar(); // documento B nasce sem recarregar de novo

    reload.mockClear();
    const carimboNovo = String(Date.now() + 1); // outro encerramento, minutos depois
    localStorage.setItem(AVISO, carimboNovo);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: AVISO, newValue: carimboNovo })); });
    // O aviso legítimo continua valendo: tratar um carimbo não cala os próximos.
    expect(reload).toHaveBeenCalledOnce();
  });
});
