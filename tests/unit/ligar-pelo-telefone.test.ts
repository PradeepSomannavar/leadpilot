// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { ligarPeloTelefone } from "@/hooks/leads/useParticipantesDoNegocio";
import { ApiError } from "@/lib/api/types";
import type { apiClient } from "@/lib/api/client";

const LEAD = "l-1";

function api(first: () => Promise<unknown>) {
  const post = vi.fn(async (path: string) => {
    if (path === "/api/v1/contacts") return first();
    return { data: { ok: true } };
  });
  return { post: post as never as typeof apiClient.post, chamadas: post };
}

describe("ligarPeloTelefone", () => {
  it("⭐ new number: create the contact with the number entered and connect it with the paper", async () => {
    const { post, chamadas: calls } = api(async () => ({ data: { contact: { id: "c-novo" } } }));

    const r = await ligarPeloTelefone(
      LEAD,
      { telefone: "(11) 98765-4321", nome: "Ana Compras", papel: "Comprador" },
      { post },
    );

    expect(r).toEqual({ contact_id: "c-novo", jaExistia: false });

    expect(calls.mock.calls).toEqual([
      ["/api/v1/contacts", { phone_number: "(11) 98765-4321", name: "Ana Compras" }],
      [`/api/v1/leads/${LEAD}/contatos-relacionados`, { contact_id: "c-novo", papel: "Comprador" }],
    ]);
  });

  it("⭐ number that already has contact: use the ID that the 409 registration returns", async () => {
    const { post, chamadas: calls } = api(async () => {
      throw new ApiError(409, "contact_exists", { contact_id: "c-existente" }, "req-1");
    });

    const r = await ligarPeloTelefone(LEAD, { telefone: "1133224455" }, { post });

    expect(r).toEqual({ contact_id: "c-existente", jaExistia: true });
    expect(calls.mock.calls[1]).toEqual([
      `/api/v1/leads/${LEAD}/contatos-relacionados`,
      { contact_id: "c-existente", papel: null },
    ]);
  });

  it("without a name, the registration only receives the number (not an empty name)", async () => {
    const { post, chamadas: calls } = api(async () => ({ data: { contact: { id: "c-novo" } } }));
    await ligarPeloTelefone(LEAD, { telefone: "11987654321", nome: null }, { post });
    expect(calls.mock.calls[0]).toEqual(["/api/v1/contacts", { phone_number: "11987654321" }]);
  });

  it("invalid phone number (422) for ali: no link attempted", async () => {
    const error = new ApiError(422, "validation_failed", undefined, "req-2");
    const { post, chamadas: calls } = api(async () => {
      throw error;
    });

    await expect(ligarPeloTelefone(LEAD, { telefone: "123" }, { post })).rejects.toBe(error);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("409 without `contact_id` does not become a link with an invented id", async () => {
    const error = new ApiError(409, "contact_exists", {}, "req-3");
    const { post, chamadas: calls } = api(async () => {
      throw error;
    });

    await expect(ligarPeloTelefone(LEAD, { telefone: "11987654321" }, { post })).rejects.toBe(error);
    expect(calls).toHaveBeenCalledTimes(1);
  });
});
