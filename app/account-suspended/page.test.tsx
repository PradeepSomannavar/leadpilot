import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Hub from "@/lib/cobranca/hub";

const scenario = vi.hoisted(() => ({
  B: "00000000-0000-4000-8000-00000000000b",
  C: "00000000-0000-4000-8000-00000000000c",
  D: "00000000-0000-4000-8000-00000000000d",
  papel: "admin" as "admin" | "agent",
  status: {} as Record<string, string>,
  statusNaSessao: undefined as string | undefined,
  falhaNaLeitura: false,
  suporte: "suporte@revenda.test",
  platformAdmin: false,
  scope: "full",
  modoSuporte: null as { reason: string } | null,
  semOrgAtiva: false,
  cobranca: false,
  inicial: true,
  falhaNoPrimeiroPagamento: false,
  logWarn: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    email: "admin@empresa.test",
    is_platform_admin: scenario.platformAdmin,
    platform_admin_scope: scenario.scope,
    support: scenario.modoSuporte,
    idioma: "pt-BR",
    organizations: [
      { organization_id: scenario.B, organization_name: "Empresa B", role: scenario.papel },
      { organization_id: scenario.C, organization_name: "Empresa C", role: "admin" },
      { organization_id: scenario.D, organization_name: "Empresa D", role: "admin" },
    ],
  }),
  // The SESSION check (the `loadAuthUser` embed) is what the layout's `resolveActiveOrg`
  // uses; `statusNaSessao` only differs from the database in the mismatch case.
  activeOrganizationWithoutGate: async () => scenario.semOrgAtiva ? null : ({
    orgId: scenario.B, name: "Empresa B", role: scenario.papel,
    org_status: scenario.statusNaSessao ?? scenario.status[scenario.B],
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => table === "cobranca_assinaturas" ? ({
      select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: async () => {
        expect(id).toBe(scenario.B);
        if (scenario.falhaNoPrimeiroPagamento) return { data: null, error: { code: "57014", message: "timeout" } };
        return { data: { estado: "inadimplente", pagamento_inicial_pendente: scenario.inicial, periodo_pago_desde: scenario.inicial ? null : "2026-01-01T00:00:00Z" }, error: null };
      } }) }),
    }) : ({
      select: () => ({
        in: async (_column: string, ids: string[]) =>
          scenario.falhaNaLeitura
            ? { data: null, error: { message: "rede" } }
            : { data: ids.map((id) => ({ id, status: scenario.status[id] ?? "active", suspended_kind: scenario.cobranca ? "cobranca" : null })), error: null },
      }),
    }),
  }),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: scenario.logWarn, error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: async () => scenario.cobranca }));
vi.mock("@/lib/cobranca/hub", async (original) => ({
  ...await original<typeof Hub>(),
  readHubDashboard: async () => null,
}));
vi.mock("@/lib/branding/saida", () => ({ supportEmail: async () => scenario.suporte }));
vi.mock("@/app/actions/auth/signOut", () => ({ signOut: vi.fn() }));
vi.mock("@/app/app/lgpd/requests/RequestsTable", () => ({
  RequestsTable: ({ baseDoPedido: requestBase }: { baseDoPedido?: string }) => <p data-testid="lgpd-lista">{requestBase}</p>,
}));
vi.mock("@/app/app/lgpd/requests/[id]/_client", () => ({
  LgpdRequestDetail: ({ id, hrefDaLista: listHref }: { id: string; hrefDaLista?: string }) => (
    <p data-testid="lgpd-pedido">{`${id} ${listHref}`}</p>
  ),
}));
vi.mock("@/app/onboarding/_components/OutrasOrganizacoes", () => ({
  OtherOrganizations: ({ outras: otherOrganizations }: { outras: Array<{ id: string; nome: string }> }) => (
    <p data-testid="outras">{otherOrganizations.map((o) => o.nome).join(",")}</p>
  ),
}));

import AccountSuspendedPage from "./page";

async function renderPage(requestId?: string) {
  return render(await AccountSuspendedPage({ searchParams: Promise.resolve(requestId ? { pedido: requestId } : {}) }));
}

beforeEach(() => {
  scenario.papel = "admin";
  scenario.status = { [scenario.B]: "suspended", [scenario.C]: "active", [scenario.D]: "suspended" };
  scenario.statusNaSessao = undefined;
  scenario.falhaNaLeitura = false;
  scenario.suporte = "suporte@revenda.test";
  scenario.platformAdmin = false;
  scenario.scope = "full";
  scenario.modoSuporte = null;
  scenario.semOrgAtiva = false;
  scenario.cobranca = false;
  scenario.inicial = true;
  scenario.falhaNoPrimeiroPagamento = false;
  scenario.logWarn.mockClear();
});

describe("/account-suspended: the hub for people in a suspended company", () => {
  it("takes the administrator to first payment without a third Subscribe step", async () => {
    scenario.cobranca = true;
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT:/cobranca/contratar");
  });
  it("gives a full-access platform admin with the agent role the same payment entry point without a loop", async () => {
    scenario.cobranca = true; scenario.platformAdmin = true; scenario.papel = "agent";
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT:/cobranca/contratar");
  });
  it("does not loop or offer a financial action to a read-only platform admin", async () => {
    scenario.cobranca = true; scenario.platformAdmin = true; scenario.scope = "read_only"; scenario.papel = "agent";
    await renderPage();
    expect(screen.getByRole("heading", { name: "Awaiting first payment" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Continue to payment" })).toBeNull();
  });

  it("logs a failed first-payment read and keeps the suspended account hub with LGPD available", async () => {
    scenario.cobranca = true; scenario.falhaNoPrimeiroPagamento = true;
    await renderPage();
    expect(screen.getByRole("heading", { name: "Account suspended" })).toBeVisible();
    expect(screen.getByTestId("lgpd-lista")).toBeVisible();
    expect(scenario.logWarn).toHaveBeenCalledWith("account_suspended.primeiro_pagamento_indisponivel", expect.objectContaining({ code: "57014" }));
  });

  it("verifies payment on return from the provider without automatically restarting checkout", async () => {
    scenario.cobranca = true;
    await expect(AccountSuspendedPage({ searchParams: Promise.resolve({ voltou: "1" }) }))
      .rejects.toThrow("NEXT_REDIRECT:/cobranca/contratar?voltou=1&retomar=1");
  });

  it("keeps the selected LGPD request in the hub while first payment is pending", async () => {
    scenario.cobranca = true;
    await renderPage("22222222-2222-4222-8222-222222222222");
    expect(screen.getByRole("heading", { name: "Awaiting first payment" })).toBeVisible();
    expect(screen.getByTestId("lgpd-pedido")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
  });

  it("keeps help accessible without a payment redirect loop", async () => {
    scenario.cobranca = true;
    render(await AccountSuspendedPage({ searchParams: Promise.resolve({ ajuda: "1" }) }));
    expect(screen.getByTestId("lgpd-lista")).toBeVisible();
    expect(screen.getByRole("link", { name: "Continue to payment" })).toHaveAttribute("href", "/cobranca/contratar");
    expect(screen.getByRole("link", { name: "suporte@revenda.test" })).toHaveAttribute("href", "mailto:suporte@revenda.test");
  });

  it.each(["agent", "suporte"])("%s is not sent to an automatic financial action", async (role) => {
    scenario.cobranca = true;
    if (role === "agent") scenario.papel = "agent";
    else scenario.modoSuporte = { reason: "acompanhamento" };
    await renderPage();
    expect(screen.getByRole("heading", { name: "Awaiting first payment" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Continue to payment" })).toBeNull();
  });

  it("keeps the suspension hub for debt after a paid period", async () => {
    scenario.cobranca = true;
    scenario.inicial = false;
    await renderPage();
    expect(screen.getByRole("heading", { name: "Account suspended" })).toBeVisible();
  });

  it("identifies WHICH company is suspended for people who belong to several", async () => {
    await renderPage();
    const title = screen.getByRole("heading", { level: 1, name: "Account suspended" });
    expect(title.nextElementSibling).toHaveTextContent("Empresa B");
    expect(screen.getByTestId("outras")).not.toHaveTextContent("Empresa B");
  });

  it("does not trap an operational company here: redirects to /app", async () => {
    scenario.status[scenario.B] = "active";
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT:/app");
  });

  // Finishing touch 7: the deadline email sent while the company is suspended points
  // here; if it resumes operations before the link is clicked, the request must not be lost.
  it("takes an operational company with ?pedido= straight to the request, not the home page", async () => {
    scenario.status[scenario.B] = "active";
    const id = "22222222-2222-4222-8222-222222222222";
    await expect(renderPage(id)).rejects.toThrow(`NEXT_REDIRECT:/app/lgpd/requests/${id}`);
  });

  it("redirects an operational company to /app when ?pedido= is not a UUID", async () => {
    scenario.status[scenario.B] = "active";
    await expect(renderPage("../admin")).rejects.toThrow(/^NEXT_REDIRECT:\/app$/);
  });

  it.each([
    ["sessão diz parada, banco diz ativa", "suspended", "active"],
    ["sessão diz ativa, banco diz parada", "active", "suspended"],
  ])("%s → renders the hub without redirecting", async (_name, inSession, inDatabase) => {
    scenario.statusNaSessao = inSession;
    scenario.status[scenario.B] = inDatabase;
    await renderPage();
    expect(screen.getByRole("heading", { name: "Account suspended" })).toBeVisible();
  });

  it("shows admins support, LGPD in the hub itself, and only operational companies", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { name: "Account suspended" })).toBeVisible();
    expect(screen.getByRole("link", { name: "suporte@revenda.test" })).toHaveAttribute("href", "mailto:suporte@revenda.test");
    expect(screen.getByTestId("lgpd-lista")).toHaveTextContent("/account-suspended?pedido=");
    expect(screen.getByTestId("outras")).toHaveTextContent(/^Empresa C$/);
  });

  it("without SUPPORT_EMAIL, points admins to the system administrator without a link and keeps LGPD available", async () => {
    scenario.suporte = "";
    await renderPage();
    expect(
      screen.getByText("Your account is suspended. Talk to whoever administers this system to find out why and how to reactivate it."),
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("lgpd-lista")).toBeVisible();
  });

  it("shows the admin dashboard to a platform owner with the agent role", async () => {
    scenario.papel = "agent";
    scenario.platformAdmin = true;
    await renderPage();
    expect(screen.getByTestId("lgpd-lista")).toBeVisible();
    expect(screen.getByRole("link", { name: "suporte@revenda.test" })).toBeVisible();
  });

  it("does not grant admin access to a platform owner in support mode with the agent role", async () => {
    scenario.papel = "agent";
    scenario.platformAdmin = true;
    scenario.modoSuporte = { reason: "acompanhamento" };
    await renderPage();
    expect(screen.getByText("Your account is suspended. Let your company's administrator know.")).toBeVisible();
    expect(screen.queryByTestId("lgpd-lista")).toBeNull();
  });

  it("redirects to /app when there is no active company to show", async () => {
    scenario.semOrgAtiva = true;
    await expect(renderPage()).rejects.toThrow(/^NEXT_REDIRECT:\/app$/);
  });

  it("points non-admins to their administrator without showing LGPD or the support address", async () => {
    scenario.papel = "agent";
    await renderPage();
    expect(screen.getByText("Your account is suspended. Let your company's administrator know.")).toBeVisible();
    expect(screen.queryByTestId("lgpd-lista")).toBeNull();
    expect(screen.queryByRole("link", { name: "suporte@revenda.test" })).toBeNull();
  });

  it("opens the request details in the hub when ?pedido= is a UUID", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    await renderPage(id);
    expect(screen.getByTestId("lgpd-pedido")).toHaveTextContent(`${id} /account-suspended`);
  });

  it("falls back to the list when ?pedido= is not a UUID", async () => {
    await renderPage("../app/inbox");
    expect(screen.getByTestId("lgpd-lista")).toBeVisible();
    expect(screen.queryByTestId("lgpd-pedido")).toBeNull();
  });

  it("'Log out' ends the session: it is a form submit button, not a link to /login", async () => {
    await renderPage();
    const logout = screen.getByRole("button", { name: "Log out" });
    expect(logout).toHaveAttribute("type", "submit");
    expect(logout.closest("form")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Log out" })).toBeNull();
  });

  it("THROWS when the status read fails: no hub or redirect based on a guess", async () => {
    scenario.falhaNaLeitura = true;
    await expect(renderPage()).rejects.toThrow(/account_suspended_status_indisponivel/);
  });
});
