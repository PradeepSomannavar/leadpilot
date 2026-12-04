import { describe, expect, it } from "vitest";

import {
  bindingState,
  explainBindingState,
  isSendable,
  type CurrentTemplate,
  type TemplateBinding,
} from "@/lib/channels/meta/template-binding";

const SAVED: TemplateBinding = {
  name: "pedido_confirmado",
  language: "pt_BR",
  contractHash: "abc123",
  values: { "1": "{{lead.nome}}" },
};

const CURRENT: CurrentTemplate = {
  name: "pedido_confirmado",
  language: "pt_BR",
  contractHash: "abc123",
  status: "APPROVED",
};

describe("bindingState", () => {
  it("equal hash and APPROVED = ok", () => {
    expect(bindingState(SAVED, CURRENT)).toBe("ok");
    expect(isSendable("ok")).toBe(true);
  });

  it("divergent hash = stale — someone edited the template in Meta", () => {


    expect(bindingState(SAVED, { ...CURRENT, contractHash: "def456" })).toBe("stale");
    expect(isSendable("stale")).toBe(false);
  });

  it("template disappeared from Meta = missing", () => {
    expect(bindingState(SAVED, null)).toBe("missing");
  });

  it("template paused or rejected = not_approved, even with equal hash", () => {
    expect(bindingState(SAVED, { ...CURRENT, status: "PAUSED" })).toBe("not_approved");
    expect(bindingState(SAVED, { ...CURRENT, status: "REJECTED" })).toBe("not_approved");
  });

  it("PENDING is also not sendable — 'almost approved' does not exist in the trigger", () => {
    expect(bindingState(SAVED, { ...CURRENT, status: "PENDING" })).toBe("not_approved");
  });

  it("different language DOES NOT match — the key is (name, language)", () => {


    expect(bindingState(SAVED, { ...CURRENT, language: "pt" })).toBe("missing");
  });

  it("different name NOT home", () => {
    expect(bindingState(SAVED, { ...CURRENT, name: "outro_template" })).toBe("missing");
  });

  it("precedence: unapproved And changed hash reports not_approved, do not stale", () => {


    expect(
      bindingState(SAVED, { ...CURRENT, status: "REJECTED", contractHash: "def456" }),
    ).toBe("not_approved");
  });

  it("precedence: gone beats all", () => {
    expect(bindingState({ ...SAVED, contractHash: "qualquer" }, null)).toBe("missing");
  });
});

describe("explainBindingState", () => {
  it("each state has its own phrase, naming the template and the next step", () => {
    const states = ["missing", "not_approved", "stale", "ok"] as const;
    const phrases = states.map((e) => explainBindingState(e, SAVED));



    expect(new Set(phrases).size).toBe(4);
    for (const f of phrases) {
      expect(f).toContain("pedido_confirmado");
      expect(f).toContain("pt_BR");
    }
    expect(explainBindingState("stale", SAVED)).toMatch(/The template pedido_confirmado \(pt_BR\) changed at Meta since it was configured — the parameters need to be reviewed before the next broadcast\./);
    expect(explainBindingState("missing", SAVED)).toMatch(/The template pedido_confirmado \(pt_BR\) no longer exists at Meta\./);
  });
});
