import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", email: "dono@acme.com", is_platform_admin: false },
    activeOrg: { orgId: "11111111-1111-4111-8111-111111111111", name: "ACME", role: "manager" },
    isAuthenticated: true,
    refreshing: false,
    signOut: async () => undefined,
  }),
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, prefetch: vi.fn(), replace: vi.fn() }),
}));

import { CompanyDetailClient } from "@/app/app/companies/[id]/_client";

const COMPANY = "22222222-2222-4222-8222-222222222222";
const CNPJ_FORMATADO = "33.547.054/0001-20";

const company = {
  id: COMPANY,
  legal_name: "ACME LTDA",
  trade_name: "Acme",
  cnpj: CNPJ_FORMATADO,
  normalized_cnpj: "33547054000120",
  registration_status: "ACTIVE",
  company_size: "ME",
  street: "Rua Beira Mar",
  number: "1000",
  complement: null,
  district: "Meireles",
  city: "Fortaleza",
  state: "CE",
  zip_code: "60000-000",
  email: null,
  phone: null,
  enrichment_status: "failed",
  enrichment_error: "upstream_error: BrasilAPI respondeu 403.",
};

function answer(ok: boolean, payload: unknown) {
  return { ok, json: async () => payload } as Response;
}


let deleteAnswer: { ok: boolean; payload: unknown } = {
  ok: true,
  payload: { data: { deleted: true, id: COMPANY } },
};
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  if (method === "PATCH")
    return answer(true, { data: { ...company, ...JSON.parse(init!.body as string) } });
  if (method === "DELETE") return answer(deleteAnswer.ok, deleteAnswer.payload);
  return answer(true, { data: { company: company, people: [], contacts: [] } });
});

beforeEach(() => {
  vi.clearAllMocks();
  deleteAnswer = { ok: true, payload: { data: { deleted: true, id: COMPANY } } };
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderScreen() {
  render(<CompanyDetailClient id={COMPANY} />);
  await screen.findByText("ACME LTDA");
}

describe("edit company (#1937)", () => {
  it("open the already completed edition and send the PATCH with the CNPJ WITH mask", async () => {
    await renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Edit company" }));
    const reason = await screen.findByDisplayValue("ACME LTDA");
    fireEvent.change(reason, { target: { value: "ACME COMERCIO LTDA" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find((c) => (c[1]?.method ?? "GET") === "PATCH");
      expect(patch).toBeTruthy();
      expect(patch![0]).toBe(`/api/v1/companies/${COMPANY}`);
      const body = JSON.parse(patch![1]!.body as string);
      expect(body.legal_name).toBe("ACME COMERCIO LTDA");

      expect(body.cnpj).toBe(CNPJ_FORMATADO);
      expect(body.city).toBe("Fortaleza");

      expect(body.email).toBeNull();
    });


    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    });
  });
});

describe("delete company (#1937)", () => {
  it("server refusal (409) shows reason and DOES NOT browse", async () => {
    deleteAnswer = {
      ok: false,
      payload: {
        error: {
          code: "conflict",
          message: "Não é possível excluir: há vínculos ativos com esta empresa.",
        },
      },
    };
    await renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Delete company" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await screen.findByText(/há vínculos ativos com esta empresa/);
    expect(push).not.toHaveBeenCalled();

    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("deletion accepted back to the list", async () => {
    await renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Delete company" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/companies"));
    const deletions = fetchMock.mock.calls.filter((c) => c[1]?.method === "DELETE");
    expect(deletions).toHaveLength(1);
    expect(deletions[0]![0]).toBe(`/api/v1/companies/${COMPANY}`);
  });
});
