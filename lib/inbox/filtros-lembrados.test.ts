import { describe, expect, it } from "vitest";
import { CHAVE_DOS_FILTROS, gravarFiltrosLembrados, lerFiltrosLembrados } from "./filtros-lembrados";

function storage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    dados: data,
    getItem: (k: string): string | null => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("remembered Inbox filters", () => {
  it("stores and reads number and unread filters separately per organization", () => {
    const s = storage();
    gravarFiltrosLembrados(s, "org-a", { channel_session_id: "num-a", onlyUnread: true });
    gravarFiltrosLembrados(s, "org-b", { channel_session_id: "num-b" });
    expect(lerFiltrosLembrados(s, "org-a")).toEqual({ channel_session_id: "num-a", onlyUnread: true });
    expect(lerFiltrosLembrados(s, "org-b")).toEqual({ channel_session_id: "num-b" });
    expect(lerFiltrosLembrados(s, "org-c")).toEqual({});
  });

  it("disabling filters clears remembered values", () => {
    const s = storage();
    gravarFiltrosLembrados(s, "org-a", { channel_session_id: "num", onlyUnread: true });
    gravarFiltrosLembrados(s, "org-a", {});
    expect(lerFiltrosLembrados(s, "org-a")).toEqual({});
  });

  it("garbage or blocked storage does not break the screen", () => {
    expect(lerFiltrosLembrados(storage({ [CHAVE_DOS_FILTROS]: "{quebrado" }), "org-a")).toEqual({});
    expect(lerFiltrosLembrados(storage({ [CHAVE_DOS_FILTROS]: '{"org-a":{"onlyUnread":"sim"}}' }), "org-a")).toEqual({});
    expect(lerFiltrosLembrados(null, "org-a")).toEqual({});
    const filled = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); } };
    expect(() => gravarFiltrosLembrados(filled, "org-a", { onlyUnread: true })).not.toThrow();
  });
});
