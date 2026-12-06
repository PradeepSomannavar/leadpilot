// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { AjudaConteudo } from "@/app/app/ajuda/_client";
import { IdiomaProvider, useApplyLanguage } from "@/lib/i18n/IdiomaProvider";
import * as navegacao from "@/lib/navigation/interface";

const authRef: {
  user: Pick<AuthUser, "is_platform_admin" | "support" | "idioma">;
  activeOrg: ActiveOrg | null;
} = { user: { is_platform_admin: false, idioma: "en" }, activeOrg: null };



vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => authRef }));

beforeEach(() => {
  authRef.user = { is_platform_admin: false, idioma: "en" };
  authRef.activeOrg = { orgId: "org-a", name: "Organização sintética", role: "manager" };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function urls() {
  return screen
    .queryAllByRole("link")
    .filter((a) => {
      const testid = a.getAttribute("data-testid") ?? "";
      return testid.startsWith("ajuda-") && !testid.startsWith("ajuda-papel-");
    })
    .map((a) => a.getAttribute("href"))
    .sort();
}

describe("Help content follows the menu context", () => {
  it("delegates to the real filter with the same five parameters as the Sidebar", () => {
    const settings = navegacao.combineInterfaces(
      { preset: "completa", destinos: ["/app/ajuda", "/app/contacts", "/app/kanban"] },
      { preset: "completa", destinos: ["/app/ajuda", "/app/contacts"] },
    );
    const modules = ["crm_b2b", "propostas"] as const;
    const capabilities: NonNullable<ActiveOrg["capacidades_ligadas"]> = ["propostas"];
    authRef.activeOrg = { ...authRef.activeOrg!, interface_settings: settings,
      modulos_ligados: modules, capacidades_ligadas: capabilities };
    const filter = vi.spyOn(navegacao, "interfaceDestinations");
    render(<AjudaConteudo />);
    expect(filter).toHaveBeenLastCalledWith(settings, false, "manager", modules, capabilities);
    expect(urls()).toEqual(["/app/contacts"]);
  });

  it("the exchange A → B does not preserve shortcuts from the previous organization", () => {
    authRef.activeOrg!.interface_settings = { preset: "completa", destinos: ["/app/ajuda", "/app/contacts"] };
    const view = render(<AjudaConteudo />);
    expect(urls()).toEqual(["/app/contacts"]);
    authRef.activeOrg = { orgId: "org-b", name: "Outra organização sintética", role: "agent",
      interface_settings: { preset: "completa", destinos: ["/app/ajuda", "/app/inbox"] } };
    view.rerender(<AjudaConteudo />);
    expect(urls()).toEqual(["/app/inbox"]);
  });

  it("no visible shortcuts keeps the page and omits empty sections", () => {
    authRef.activeOrg!.interface_settings = { preset: "completa", destinos: ["/app/ajuda"] };
    render(<AjudaConteudo />);
    expect(screen.getByRole("heading", { level: 1, name: "Help" })).toBeInTheDocument();


    const sectionsOfIndex = screen
      .queryAllByRole("heading", { level: 2 })
      .filter((h) => h.id !== "ajuda-do-papel-titulo");
    expect(sectionsOfIndex).toEqual([]);
    expect(urls()).toEqual([]);
  });

  it("does not use platform-to-support bypass; preserves the installer reading", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    authRef.user = { is_platform_admin: true, idioma: "en", support: {
      id, organization_id: id, actor_user_id: id, auth_session_id: id,
      previous_organization_id: null, expires_at: "2099-01-01T00:00:00Z",
      name: "Acompanhamento sintético", locale: "pt-BR", access_mode: "support_readonly", status: "active",
    } };
    authRef.activeOrg!.role = "viewer";
    const filter = vi.spyOn(navegacao, "interfaceDestinations");
    render(<AjudaConteudo />);
    expect(filter).toHaveBeenLastCalledWith(undefined, false, "viewer", [], []);
    expect(urls()).toEqual(["/app/contacts", "/app/inbox", "/app/kanban", "/app/settings/atualizacao", "/app/team"]);
  });

});
