import { describe, expect, it, vi } from "vitest";

import { allocateNumber } from "./numbering";

function world(opts: { numero?: number; rpcError?: { message: string } | null; updateError?: { code?: string; message: string } | null; fuso?: string | null }) {
  const rpc = vi.fn(async () =>
    opts.rpcError ? { data: null, error: opts.rpcError } : { data: opts.numero ?? 7, error: null },
  );
  const single = vi.fn(async () =>
    opts.updateError
      ? { data: null, error: opts.updateError }
      : { data: { id: "prop-1", number: opts.numero ?? 7, year: new Date().getFullYear() }, error: null },
  );
  const admin = {
    rpc,
    from: (table: string) => {
      if (table === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { timezone: opts.fuso ?? "America/Sao_Paulo" }, error: null }),
            }),
          }),
        };
      }
      return {
        update: () => ({ eq: () => ({ eq: () => ({ is: () => ({ select: () => ({ single }) }) }) }) }),
      };
    },
  };
  return { admin: admin as unknown as Parameters<typeof allocateNumber>[0], rpc, single };
}

describe("alocarNumero", () => {
  it("chama o contador UMA vez e devolve numero/ano", async () => {
    const { admin, rpc } = world({ numero: 7 });
    const r = await allocateNumber(admin, { orgId: "org-1", propostaId: "prop-1" });
    expect(r.numero).toBe(7);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("erro do contador (rpc) propaga sem retry", async () => {
    const { admin, rpc } = world({ rpcError: { message: "contador indisponível" } });
    await expect(allocateNumber(admin, { orgId: "org-1", propostaId: "prop-1" })).rejects.toEqual({
      message: "contador indisponível",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("erro do UPDATE (mesmo 23505) propaga sem retry — o contador não permite mais colisão de numero", async () => {
    const { admin, rpc } = world({ updateError: { code: "23505", message: "boom" } });
    await expect(allocateNumber(admin, { orgId: "org-1", propostaId: "prop-1" })).rejects.toEqual({
      code: "23505",
      message: "boom",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("usa o ANO NO FUSO DA ORGANIZAÇÃO para chamar o contador, não o ano UTC (D8)", async () => {
    const { admin, rpc } = world({ fuso: "America/Sao_Paulo" });
    const now = new Date("2026-01-01T01:30:00Z");
    await allocateNumber(admin, { orgId: "org-1", propostaId: "prop-1", agora: now });
    expect(rpc).toHaveBeenCalledWith("fn_proposal_allocate_number", expect.objectContaining({ p_ano: 2025 }));
  });
});
