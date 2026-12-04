import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { fail } from "@/lib/api/wrappers";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import {
  alineasDoArt15Visiveis,
  art15DoControlador,
  NAO_INFORMADO_PELO_CONTROLADOR,
} from "@/lib/legal/art15";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
const cli = vi.hoisted(() => ({
  patch: vi.fn(async (path: string, body: unknown): Promise<unknown> => undefined),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { patch: cli.patch } }));

const ORG = "11111111-1111-4111-8111-111111111111";
const state: { settings: Record<string, unknown>; erroDeLeitura: boolean; updates: unknown[] } = {
  settings: {},
  erroDeLeitura: false,
  updates: [],
};



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            state.erroDeLeitura
              ? { data: null, error: { message: "falhou" } }
              : { data: { settings: state.settings }, error: null },
        }),
      }),
      update: (patch: { settings: Record<string, unknown> }) => ({
        eq: async () => {
          state.updates.push(patch);
          state.settings = patch.settings;
          return { error: null };
        },
      }),
    }),
  }),
}));

const { PATCH } = await import("@/app/api/v1/settings/art15/route");
const { Art15Form } = await import("@/app/app/settings/tenant/_art15");

function session(role: Role) {
  const user: AuthUser = {
    id: "22222222-2222-4222-8222-222222222222",
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

const patch = (bodyLocal: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/v1/settings/art15", {
      method: "PATCH",
      body: JSON.stringify(bodyLocal),
      headers: { "content-type": "application/json" },
    }),
  );

const FULL = {
  finalidades: "Atendimento ao cliente, gestão de pedidos e faturação.",
  destinatarios: "Prestadores de alojamento e de e-mail, dentro da UE.",
  prazo_conservacao: "5 anos depois do último contato.",
};

beforeEach(() => {
  state.settings = { routing: { mode: "round_robin" }, campanhas: { x: 1 } };
  state.erroDeLeitura = false;
  state.updates = [];
  vi.mocked(audit).mockClear();
  cli.patch.mockClear();
});

describe("/api/v1/settings/art15 — the missing entry", () => {
  it("writes settings.art15 WITHOUT deleting the other keys, and audits org.art15_updated", async () => {
    session("admin");
    const res = await patch(FULL);
    expect(res.status).toBe(200);
    expect(state.settings).toEqual({
      routing: { mode: "round_robin" },
      campanhas: { x: 1 },
      art15: FULL,
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "org.art15_updated", organizationId: ORG }),
    );

    expect(art15DoControlador(state.settings)).toEqual(FULL);
    expect(NAO_INFORMADO_PELO_CONTROLADOR).toBe("not provided by the controller");
  });

  it("the blank field becomes null — the document continues saying that it was not informed", async () => {
    session("admin");
    expect(
      (
        await patch({
          finalidades: "  ",
          destinatarios: "",
          prazo_conservacao: null,
        })
      ).status,
    ).toBe(200);
    expect(state.settings.art15).toEqual({
      finalidades: null,
      destinatarios: null,
      prazo_conservacao: null,
    });
    const read = art15DoControlador(state.settings);
    expect(read.finalidades).toBeNull();
    expect(read.destinatarios).toBeNull();
    expect(read.prazo_conservacao).toBeNull();
  });

  it.each([
    ["finalidades acima de 2000", { finalidades: "x".repeat(2001) }],
    ["destinatários acima de 2000", { destinatarios: "x".repeat(2001) }],
    ["prazo acima de 500", { prazo_conservacao: "x".repeat(501) }],
    ["nada no corpo", null],
    ["tipo errado", { finalidades: 42 }],
  ])("%s: 422 from the schema itself and nothing recorded", async (label, bodyLocal) => {
    session("admin");
    expect((await patch(bodyLocal)).status).toBe(422);
    expect(state.updates).toHaveLength(0);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("Failed reading does NOT become recording (I would rewrite the settings only with this key)", async () => {
    session("admin");
    state.erroDeLeitura = true;
    expect((await patch(FULL)).status).toBe(500);
    expect(state.updates).toHaveLength(0);
  });

  it("manager does not declare items before the supervisory authority (403)", async () => {
    session("manager");
    expect((await patch(FULL)).status).toBe(403);
    expect(state.updates).toHaveLength(0);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});

describe("the Settings › Company card", () => {
  it("exists outside Brazil and does not exist in Brazil (LGPD does not have this section)", () => {
    expect(alineasDoArt15Visiveis("PT")).toBe(true);
    expect(alineasDoArt15Visiveis("ES")).toBe(true);
    expect(alineasDoArt15Visiveis("BR")).toBe(false);

    expect(alineasDoArt15Visiveis(null)).toBe(false);
  });

  it("renders exactly the three paragraphs of the issue, with the limits of the schema", () => {
    render(
      <Art15Form pais="PT" initial={{ finalidades: "", destinatarios: "", prazo_conservacao: "" }} />,
    );
    const fields = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    expect(fields, "a tela precisa ter exatamente os três campos pedidos").toHaveLength(3);
    expect(fields.map((c) => c.maxLength)).toEqual([2000, 2000, 500]);
    expect(fields.map((c) => c.id)).toEqual([
      "art15-finalidades",
      "art15-destinatarios",
      "art15-prazo_conservacao",
    ]);
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent ?? "");
    for (const letter of ["Purposes of processing (point (a))", "Data recipients (point (c))", "Data retention period (point (d))"]) {
      expect(labels.join(" ")).toContain(letter);
    }

    expect(screen.getByText(/«not provided by the controller»/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/controlador|responsável pelo tratamento/i);
  });

  it("saving sends the three texts to /api/v1/settings/art15", async () => {
    render(
      <Art15Form
        pais="PT"
        initial={{ finalidades: "A", destinatarios: "C", prazo_conservacao: "D" }}
      />,
    );
    fireEvent.change(screen.getByTestId("art15-finalidades"), {
      target: { value: "Fins novos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save points" }));
    await waitFor(() => expect(cli.patch).toHaveBeenCalledTimes(1));
    expect(cli.patch).toHaveBeenCalledWith("/api/v1/settings/art15", {
      finalidades: "Fins novos",
      destinatarios: "C",
      prazo_conservacao: "D",
    });
  });
});
