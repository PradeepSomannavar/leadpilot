import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { identidadeDoResponsavel, rotuloDoResponsavel } from "./identidade-do-responsavel";

describe("name or email, only in calendar presentation", () => {
  it("a valid name has priority and is normalized without exposing email", () => {
    expect(identidadeDoResponsavel("a", { email: "secret@example.test", user_metadata: { full_name: "  Joana  " } }, false))
      .toEqual({ full_name: "Joana", display_label: "Joana" });
  });
  it.each([undefined, null, "", " \t\n ", 42, false, {}, []])("invalid name %j uses the user's email", (full_name) => {
    expect(identidadeDoResponsavel("a", { email: "  joana@example.test  ", user_metadata: { full_name } }, false))
      .toEqual({ full_name: null, display_label: "joana@example.test" });
  });
  it.each([null, "x", 42, []])("unexpected metadata %j does not break the page", (user_metadata) => {
    expect(identidadeDoResponsavel("a", { email: "a@example.test", user_metadata }, false).display_label).toBe("a@example.test");
  });
  it("absence and unavailability remain distinct states without collapsing IDs", () => {
    const a = identidadeDoResponsavel("same-prefix-1", {}, false);
    const b = identidadeDoResponsavel("same-prefix-2", {}, false);
    expect(a.display_label).toBe("No name or email · BNDS");
    expect(b.display_label).toBe("No name or email · AGGP");
    expect(a.display_label).not.toBe(b.display_label);
    for (const labelLocal of [a.display_label, b.display_label]) {
      expect(labelLocal).not.toContain("same-prefix");
      expect(labelLocal).not.toContain("same-p");
    }
    expect(identidadeDoResponsavel("same-prefix-1", null, true).display_label).toBe("Identity unavailable · BNDS");
  });
  it("an email with an unexpected type does not become identity", () => {
    expect(identidadeDoResponsavel("a", { email: {} }, false).display_label).toBe("No name or email · WI7G");
  });
  it("a malformed legacy label remains distinguishable and translatable", () => {
    expect(rotuloDoResponsavel("a", {}, "   ", (s) => s === "Identity unavailable" ? "Identidad no disponible" : s))
      .toBe("Identidad no disponible · WI7G");
    expect(rotuloDoResponsavel("a", undefined, "  Joana ")).toBe("Joana");
  });
  it("a valid name retains priority in an inconsistent DTO", () => {
    expect(rotuloDoResponsavel("a", "private@example.test", "  Joana ")).toBe("Joana");
  });
  it("an HTML-like name remains rendered text", () => {
    const label = identidadeDoResponsavel("a", { user_metadata: { full_name: '<img src=x onerror="boom">' } }, false).display_label;
    const html = renderToStaticMarkup(createElement("span", null, label));
    expect(html).toContain("&lt;img"); expect(html).not.toContain("<img");
  });
});
