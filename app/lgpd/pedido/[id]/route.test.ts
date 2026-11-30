import { describe, expect, it, vi } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
}));

import { GET } from "./route";

const ID = "22222222-2222-4222-8222-222222222222";
const abrir = (id: string) =>
  GET(new Request(`https://crm.test/lgpd/pedido/${id}`), { params: Promise.resolve({ id }) });

describe("/lgpd/pedido/<id>: the email entry point decides on click", () => {
  it("a valid request goes to the hub with ?pedido=, returning the operator to the request", async () => {
    await expect(abrir(ID)).rejects.toThrow(`NEXT_REDIRECT:/account-suspended?pedido=${ID}`);
  });

  it("a non-UUID id goes to /app (the value never enters the destination)", async () => {
    await expect(abrir("..%2Fadmin")).rejects.toThrow(/^NEXT_REDIRECT:\/app$/);
  });

  // Esta porta não pode ser pública: é o proxy que, sem sessão, grava
  // `next=/lgpd/pedido/<id>` e traz o DPO de volta ao pedido depois do login.
  it("not a public route: login preserves the request", () => {
    expect(isPublicPath(`/lgpd/pedido/${ID}`)).toBe(false);
  });
});
