import { describe, expect, it } from "vitest";
import { hashContract } from "@/lib/channels/meta/contract-hash";

describe("hashContract", () => {
  it("key reordering is stable — otherwise the entire config becomes obsolete with each sync", () => {
    const a = [{ type: "BODY", text: "Oi {{1}}" }];
    const b = [{ text: "Oi {{1}}", type: "BODY" }];
    expect(hashContract(a)).toBe(hashContract(b));
  });

  it("changes when a placeholder is ADDED", () => {
    const before = [{ type: "BODY", text: "Oi {{1}}" }];
    const after = [{ type: "BODY", text: "Oi {{1}}, pedido {{2}}" }];
    expect(hashContract(before)).not.toBe(hashContract(after));
  });

  it("changes when the header FORMAT changes (the case of 132012)", () => {
    const text = [{ type: "HEADER", format: "TEXT", text: "Oi" }];
    const image = [{ type: "HEADER", format: "IMAGE" }];
    expect(hashContract(text)).not.toBe(hashContract(image));
  });

  it("Text change is stable and does NOT affect parameter", () => {

    const a = [{ type: "BODY", text: "Olá {{1}}, tudo bem?" }];
    const b = [{ type: "BODY", text: "Olá {{1}} tudo bem?" }];
    expect(hashContract(a)).toBe(hashContract(b));
  });

  it("changes when the Meta changes POSITIONAL to NAMED, with the SAME components", () => {
    const components = [{ type: "BODY", text: "Oi {{1}}" }];
    expect(hashContract(components, "POSITIONAL")).not.toBe(hashContract(components, "NAMED"));
  });

  it("omitting the format is the same as declaring POSITIONAL — it is the Meta's default", () => {
    const components = [{ type: "BODY", text: "Oi {{1}}" }];
    expect(hashContract(components)).toBe(hashContract(components, "POSITIONAL"));
  });
});
