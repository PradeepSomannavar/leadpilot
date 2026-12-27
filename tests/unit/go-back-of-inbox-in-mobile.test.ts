import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { navigateInInbox, releaseHiddenFocus } from "@/components/inbox/InboxLayout";

beforeEach(() => {
  window.history.replaceState(null, "", "/app/inbox");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("navegarNoInbox", () => {
  it("list → open → back moves ONE entry backwards and does not add any", () => {
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    const before = window.history.length;

    expect(navigateInInbox("/app/inbox?id=a", null, "a")).toBe("trocou");
    expect(window.history.length).toBe(before + 1);

    expect(navigateInInbox("/app/inbox", "a", null)).toBe("pelo-historico");
    expect(go).toHaveBeenCalledWith(-1);
    expect(window.history.length, "voltar não pode empilhar").toBe(before + 1);
  });

  it("list → A → B → back falls into LIST, not A", () => {
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    navigateInInbox("/app/inbox?id=a", null, "a");
    navigateInInbox("/app/inbox?id=b", "a", "b");
    navigateInInbox("/app/inbox", "b", null);
    expect(go).toHaveBeenCalledWith(-2);
  });

  it("deep-link (unmarked) → back swaps the entry in place and the stack doesn't grow", () => {
    window.history.replaceState(null, "", "/app/inbox?id=x");
    const go = vi.spyOn(window.history, "go");
    const switchValue = vi.spyOn(window.history, "replaceState");
    const before = window.history.length;

    expect(navigateInInbox("/app/inbox", "x", null)).toBe("trocou");
    expect(go).not.toHaveBeenCalled();
    expect(switchValue).toHaveBeenCalledWith(null, "", "/app/inbox");
    expect(window.location.search).toBe("");
    expect(window.history.length).toBe(before);
  });

  it("conversation → conversation without a brand changes entry into place, without inventing depth", () => {
    window.history.replaceState(null, "", "/app/inbox?id=x");
    const before = window.history.length;
    expect(navigateInInbox("/app/inbox?id=y", "x", "y")).toBe("trocou");
    expect(window.history.state).toBeNull();
    expect(window.location.search).toBe("?id=y");
    expect(window.history.length).toBe(before);
  });

  it("direct link X → switch to Y → return: no entry of", () => {
    window.history.replaceState(null, "", "/app/inbox?id=x");
    const before = window.history.length;
    navigateInInbox("/app/inbox?id=y", "x", "y");
    navigateInInbox("/app/inbox", "y", null);
    expect(window.history.length).toBe(before);
    expect(window.location.search).toBe("");
  });
});

describe("soltarFocoEscondido", () => {
  function buildList(visibility: string) {
    const list = document.createElement("div");
    list.style.visibility = visibility;
    const search = document.createElement("input");
    list.appendChild(search);
    document.body.appendChild(list);
    search.focus();
    return { lista: list, busca: search };
  }

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("hidden list (cell phone): the field inside it loses focus", () => {
    const { lista: list, busca: search } = buildList("hidden");
    expect(document.activeElement).toBe(search);
    releaseHiddenFocus(list);
    expect(document.activeElement).not.toBe(search);
  });

  it("visible list (computer): focus stays where it was", () => {
    const { lista: list, busca: search } = buildList("visible");
    releaseHiddenFocus(list);
    expect(document.activeElement).toBe(search);
  });

  it("focus outside the list is not touched", () => {
    const { lista: list } = buildList("hidden");
    const out = document.createElement("textarea");
    document.body.appendChild(out);
    out.focus();
    releaseHiddenFocus(list);
    expect(document.activeElement).toBe(out);
  });
});
