// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { AjudaConteudo } from "@/app/app/ajuda/_client";
import { ajudaDoPapel, AJUDA_POR_PAPEL } from "@/lib/ajuda/papel";
import { PAPEIS_HUMANOS, ROLE_RANK, type Role } from "@/lib/auth/types";
import { NAV_CATALOG, type NavMetadata } from "@/lib/navigation/catalogo";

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

const rank = (role: string) => ROLE_RANK[role as Role] ?? 0;
const inCatalog = (href: string): NavMetadata | undefined =>
  (NAV_CATALOG as readonly NavMetadata[]).find((d) => d.href === href);

describe("the help tells the scope of each role", () => {
  it("covers the four human roles and never the machine role", () => {
    expect(Object.keys(AJUDA_POR_PAPEL).sort()).toEqual([...PAPEIS_HUMANOS].sort());
    expect(ajudaDoPapel("ai_operator")).toBeNull();
    expect(ajudaDoPapel(null)).toBeNull();
    expect(ajudaDoPapel("papel-que-nao-existe")).toBeNull();
  });

  it("all power is a screen that that paper REALLY reaches", () => {
    for (const help of Object.values(AJUDA_POR_PAPEL)) {
      for (const item of help.poderes) {
        const destination = inCatalog(item.href);
        expect(destination, `${help.papel}: ${item.href} fora do catálogo`).toBeTruthy();
        expect(rank(help.papel), `${help.papel} não alcança ${item.href}`)
          .toBeGreaterThanOrEqual(rank(destination!.minRole ?? "viewer"));
      }
    }
  });

  it("every limit is a screen that that paper DOES NOT reach", () => {
    for (const help of Object.values(AJUDA_POR_PAPEL)) {
      for (const item of help.limites) {
        const destination = inCatalog(item.href);
        expect(destination, `${help.papel}: ${item.href} fora do catálogo`).toBeTruthy();
        expect(rank(help.papel), `${help.papel} alcança ${item.href}, que ele diz não abrir`)
          .toBeLessThan(rank(destination!.minRole ?? "viewer"));
      }
    }
  });

});

describe("the block appears on the screen with the role of whoever is looking", () => {
  it("the manager sees the agent and the steps, and does not see the channels", () => {
    render(<AjudaConteudo />);
    expect(screen.getByTestId("ajuda-do-papel")).toBeInTheDocument();
    expect(screen.getByTestId("ajuda-papel--app-ai-agents")).toBeInTheDocument();
    expect(screen.getByTestId("ajuda-papel--app-settings-tenant-pipelines")).toBeInTheDocument();
    expect(screen.getByTestId("ajuda-limite--app-connections")).toBeInTheDocument();
    expect(screen.queryByTestId("ajuda-papel--app-connections")).toBeNull();
  });

  it("The door that the company hid from the menu does not become a shortcut in the block, as in the index", () => {


    authRef.activeOrg!.interface_settings = {
      preset: "completa",
      destinos: ["/app/ajuda", "/app/kanban"],
    };
    render(<AjudaConteudo />);
    expect(screen.getByTestId("ajuda-do-papel")).toBeInTheDocument();
    expect(screen.getByTestId("ajuda-papel--app-kanban")).toBeInTheDocument();
    expect(screen.queryByTestId("ajuda-papel--app-contacts")).toBeNull();
  });

  it("the screen does not show the repository file path", () => {
    render(<AjudaConteudo />);
    expect(screen.getByTestId("ajuda-do-papel").textContent).not.toMatch(/catalogo\.ts|Fonte/);
  });

  it("read-only does not receive configuration shortcut", () => {
    authRef.activeOrg = { orgId: "org-a", name: "Org", role: "viewer" };
    render(<AjudaConteudo />);
    expect(screen.getByTestId("ajuda-papel--app-inbox")).toBeInTheDocument();
    expect(screen.queryByTestId("ajuda-papel--app-ai-agents")).toBeNull();
    expect(screen.getByTestId("ajuda-limite--app-ai-agents")).toBeInTheDocument();
  });

  it("the agent sees the AI cases and does not see the agent configuration", () => {
    authRef.activeOrg = { orgId: "org-a", name: "Org", role: "agent" };
    render(<AjudaConteudo />);
    expect(screen.getByTestId("ajuda-papel--app-ai-cases")).toBeInTheDocument();
    expect(screen.queryByTestId("ajuda-papel--app-ai-agents")).toBeNull();
  });

  it("without resolved paper — or with machine paper — the block does not render", () => {
    authRef.activeOrg = null;
    const withoutBond = render(<AjudaConteudo />);
    expect(screen.queryByTestId("ajuda-do-papel")).toBeNull();
    withoutBond.unmount();

    authRef.activeOrg = { orgId: "org-a", name: "Org", role: "ai_operator" as Role };
    render(<AjudaConteudo />);
    expect(screen.queryByTestId("ajuda-do-papel")).toBeNull();
  });
});
