import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";
import { PAPEIS_HUMANOS, ROLE_RANK, type Role } from "@/lib/auth/types";
import { NAV_CATALOG, type NavMetadata } from "@/lib/navigation/catalogo";
import { hubSections, searchable } from "@/lib/navigation/registry";

const ADDRESS_OF_CENTER = "/app/ai/inbox";

const scenario = vi.hoisted(() => ({
  papel: "viewer" as Role,
  abertos: 3,
  consultas: [] as string[],
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "pessoa-1", is_platform_admin: false, support: null },
    activeOrg: { orgId: "org-1", role: scenario.papel },
  }),
}));
vi.mock("@/hooks/ai/useAgentInbox", () => ({
  useAgentInbox: (status: string) => {
    scenario.consultas.push(status);
    return { data: { items: [], open_count: scenario.abertos } };
  },
}));
vi.mock("@/hooks/notifications/useSonsDaCentral", () => ({ useSonsDaCentral: () => undefined }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/app/inbox",
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AlertsBell } from "./AlertsBell";

const bell = () => screen.queryByTestId("alerts-bell");

const entryAlertsInMenu = (roleLocal: Role) =>
  [
    ...searchable(false, roleLocal),
    ...hubSections("ia", false, roleLocal).flatMap((section) => section.items),
  ].filter((d) => d.href === ADDRESS_OF_CENTER);

const reachesACenter = (roleLocal2: Role) => ROLE_RANK[roleLocal2] >= ROLE_RANK[PAPEL_MINIMO_DA_CENTRAL];

function openBell(roleLocal3: Role) {
  scenario.papel = roleLocal3;
  return render(<AlertsBell />);
}

describe("The notification bell appears only for users who can reach the center (#3163)", () => {
  beforeEach(() => {
    scenario.abertos = 3;
    scenario.consultas = [];
  });

  it("viewer sees neither the bell nor alerts entry and makes no query", () => {
    openBell("viewer");

    expect(bell()).toBeNull();
    expect(entryAlertsInMenu("viewer")).toEqual([]);
    expect(scenario.consultas).toEqual([]);
  });

  it("agent sees the bell and alerts menu entry", () => {
    openBell("agent");

    expect(bell()).not.toBeNull();
    expect(entryAlertsInMenu("agent").map((d) => d.label)).toContain("Alerts");
  });

  it("manager and admin also see them — the threshold is a minimum, not a list", () => {
    for (const roleLocal4 of ["manager", "admin"] as const) {
      openBell(roleLocal4);

      expect(bell(), `sino ausente para ${roleLocal4}`).not.toBeNull();
      expect(
        entryAlertsInMenu(roleLocal4).length,
        `entrada Alertas ausente para ${roleLocal4}`,
      ).toBeGreaterThan(0);
      cleanup();
    }
  });

  it("CONTROL: users who can reach the center keep a working counter", () => {
    scenario.abertos = 7;
    openBell("agent");

    expect(scenario.consultas).toEqual(["open"]);
    expect(screen.getByTestId("alerts-bell")).toHaveAttribute("href", ADDRESS_OF_CENTER);
    expect(screen.getByTestId("alerts-bell-count")).toHaveTextContent("7");
  });

  it("The threshold is PAPEL_MINIMO_DA_CENTRAL from the routes, never a literal", () => {
    const entry = (NAV_CATALOG as readonly NavMetadata[]).find(
      (d) => d.href === ADDRESS_OF_CENTER,
    );
    expect(entry, `a entrada ${ADDRESS_OF_CENTER} sumiu do catálogo`).toBeDefined();
    expect(entry!.minRole).toBe(PAPEL_MINIMO_DA_CENTRAL);

    for (const roleLocal5 of PAPEIS_HUMANOS) {
      openBell(roleLocal5);
      const showsInBell = bell() !== null;
      const showsInMenu = entryAlertsInMenu(roleLocal5).length > 0;

      expect(showsInBell, `sino para ${roleLocal5}`).toBe(reachesACenter(roleLocal5));
      expect(showsInMenu, `entrada Alertas para ${roleLocal5}`).toBe(reachesACenter(roleLocal5));
      cleanup();
    }
  });
});
