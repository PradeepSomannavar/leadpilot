import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  lerLimiteDoPlano,
  lerLimiteEstourado,
  mensagemDoLimite,
  traduzirLimiteDoPlano,
} from "./limites";

describe("Translate plan limit", () => {
  it("⭐ Channel-trigger PT402 becomes 409 plan_limit_reached with the limit", () => {
    expect(
      traduzirLimiteDoPlano({ code: "PT402", message: "limite_do_plano:canais:2" }, "en"),
    ).toEqual({
      code: "plan_limit_reached",
      message:
        "Your plan allows 2 connected numbers. Delete a number in Connections or change plans in Settings › Plan and billing.",
      details: { recurso: "canais", limite: 2 },
    });
  });

  it("A rejection arriving as STRING is also read because save*Session returns only error.message", () => {
    expect(lerLimiteEstourado("limite_do_plano:assentos:3")).toEqual({ recurso: "assentos", limite: 3 });
  });

  it.each([
    null,
    undefined,
    "deadlock detected",
    { code: "23505", message: "duplicate key value" },
    { code: "PT402", message: 42 },
  ])("%j is not a plan limit", (errorLocal) => {
    expect(traduzirLimiteDoPlano(errorLocal, "en")).toBeNull();
  });


  it("A limit of 1 uses singular wording; a one-person plan must not display a plural", () => {
    expect(mensagemDoLimite("assentos", 1, "en")).toBe(
      "Your plan allows 1 person and the seat is taken. Revoke someone's access in Team or change plans in Settings › Plan and billing.",
    );
    expect(mensagemDoLimite("canais", 1, "en")).toBe(
      "Your plan allows 1 connected number. Delete a number in Connections or change plans in Settings › Plan and billing.",
    );
  });
});

describe("Read plan limit", () => {
  it("Returns the limit and null for unlimited by querying the database function", async () => {
    const rpc = vi.fn(async (): Promise<{ data: number | null; error: null }> => ({ data: 3, error: null }));
    expect(await lerLimiteDoPlano({ rpc } as never, "org-1", "assentos")).toBe(3);
    expect(rpc).toHaveBeenCalledWith("fn_limite_do_plano", { p_org: "org-1", p_recurso: "assentos" });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await lerLimiteDoPlano({ rpc } as never, "org-1", "assentos")).toBeNull();
  });

  it("Database errors THROW with SQLSTATE so the caller decides whether to continue", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "42883", message: "function does not exist" } }));
    await expect(lerLimiteDoPlano({ rpc } as never, "org-1", "canais")).rejects.toThrow(/42883/);
  });

  it("A resource outside vocabulary rejects BEFORE database access, not as Postgres log 22023", async () => {
    const rpc = vi.fn(async () => ({ data: 3, error: null }));
    await expect(
      lerLimiteDoPlano({ rpc } as never, "org-1", "armazenamento" as never),
    ).rejects.toThrow(/recurso_do_plano_invalido:armazenamento/);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("Contract with database triggers", () => {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

  it.each(["assentos", "canais"])(
    "The %s trigger raises PT402 with the message read by this module",
    (feature) => {
      expect(
        baseline,
        `o baseline não tem \`raise exception 'limite_do_plano:${feature}:%' ... errcode = 'PT402'\` — ` +
          "se a mensagem do gatilho mudou, toda recusa de limite volta a ser 500 na tela",
      ).toMatch(
        new RegExp(`raise\\s+exception\\s+'limite_do_plano:${feature}:%'[^;]*errcode\\s*=\\s*'PT402'`, "i"),
      );
    },
  );
});
