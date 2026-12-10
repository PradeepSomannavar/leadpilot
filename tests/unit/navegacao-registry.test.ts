import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";
import {
  NAV_DESTINATIONS,
  NAV_GROUPS,
  canSee,
  hubSections,
  searchable,
  sidebarGroups,
} from "@/lib/navigation/registry";

const ADMIN = { platform: false, role: "admin" as const };
const MANAGER = { platform: false, role: "manager" as const };
const AGENT = { platform: false, role: "agent" as const };
const VIEWER = { platform: false, role: "viewer" as const };

function dest(href: string) {
  const d = NAV_DESTINATIONS.find((x) => x.href === href);
  if (!d) throw new Error(`destino ausente do registro: ${href}`);
  return d;
}

describe("registry integrity", () => {
  it("does not have duplicate href", () => {
    const seen = new Map<string, number>();
    for (const d of NAV_DESTINATIONS) seen.set(d.href, (seen.get(d.href) ?? 0) + 1);
    const duplicates = [...seen.entries()].filter(([, n]) => n > 1).map(([href]) => href);
    expect(duplicates).toEqual([]);
  });

  it("every destination points to a declared group", () => {
    const ids = new Set(NAV_GROUPS.map((g) => g.id));
    const orfaos = NAV_DESTINATIONS.filter((d) => !ids.has(d.group)).map((d) => d.href);
    expect(orfaos).toEqual([]);
  });

  it("every destination has a description — that's what the hub and ⌘K show", () => {
    const withoutText = NAV_DESTINATIONS.filter((d) => d.description.trim() === "").map((d) => d.href);
    expect(withoutText).toEqual([]);
  });

  it("every destination of a hub group declares its section", () => {
    const withHub = new Set(NAV_GROUPS.filter((g) => g.hub).map((g) => g.id));
    const withoutSection = NAV_DESTINATIONS.filter((d) => withHub.has(d.group) && !d.section).map(
      (d) => d.href,
    );
    expect(withoutSection).toEqual([]);
  });
});

describe("canSee", () => {
  it("denies who is below minRole", () => {
    expect(canSee(dest("/app/audit"), MANAGER.platform, MANAGER.role)).toBe(true);
    expect(canSee(dest("/app/audit"), AGENT.platform, AGENT.role)).toBe(false);
  });

  it("destination without minRole is visible even to the viewer", () => {
    expect(canSee(dest("/app/inbox"), VIEWER.platform, VIEWER.role)).toBe(true);
  });

  it("platform admin sees everything, even without active org", () => {
    for (const d of NAV_DESTINATIONS) expect(canSee(d, true, null)).toBe(true);
  });

  it("without paper and without being a platform admin doesn't see anything", () => {
    expect(canSee(dest("/app/inbox"), false, null)).toBe(false);
  });
});

describe("sidebarGroups", () => {
  it("returns the groups in the order declared in NAV_GROUPS", () => {
    const order = sidebarGroups(true, null).map((g) => g.group.id);
    const expected = NAV_GROUPS.map((g) => g.id).filter((id) => order.includes(id));
    expect(order).toEqual(expected);
  });

  it("only includes destination marked as sidebar", () => {
    const hrefs = sidebarGroups(true, null).flatMap((g) => g.items.map((i) => i.href));

    expect(hrefs).not.toContain("/app/ai/knowledge/sources");
    expect(hrefs).toContain("/app/ai/agents");
  });

  it("Funnel stages are CRM, not Settings — the finding that led to this change", () => {
    expect(dest("/app/settings/tenant/pipelines").group).toBe("crm");
    const hub = hubSections("crm", true, null).flatMap((s) => s.items.map((i) => i.href));
    expect(hub).toContain("/app/settings/tenant/pipelines");
  });

  it("CRM has a hub, and its sidebar is only for daily use", () => {

    const crm = sidebarGroups(true, null).find((g) => g.group.id === "crm");
    expect(crm?.items.map((i) => i.href)).toEqual([
      "/app/kanban",
      "/app/contacts",
      "/app/tasks",







    ]);

    expect(
      hubSections("crm", true, null).flatMap((s) => s.items.map((i) => i.href)),
    ).toContain("/app/comandas");
    expect(NAV_GROUPS.find((g) => g.id === "crm")?.hub?.href).toBe("/app/crm");
  });

  it("omits the entire group when the role does not see any items from it", () => {

    const ids = sidebarGroups(AGENT.platform, AGENT.role).map((g) => g.group.id);
    expect(ids).not.toContain("canais");
    expect(ids).toContain("atendimento");
  });

  it("the order within the AI group is that of actual use: agents, follow-ups, cases", () => {
    const ia = sidebarGroups(true, null).find((g) => g.group.id === "ia");


    expect(ia?.items.map((i) => i.href)).toEqual([
      "/app/ai/agents",
      "/app/ai/followups",
      "/app/ai/cases",
    ]);
  });
});

describe("hubSections", () => {
  it("the CRM hub is inventory: the group screens, in both sections", () => {
    const sections = hubSections("crm", true, null);
    expect(sections.map((s) => s.section)).toEqual(["The day-to-day of selling", "Prepare the sale", "Close the sale"]);
    expect(sections.flatMap((s) => s.items.map((i) => i.href))).toEqual([
      "/app/prospecting",

      "/app/agenda/lista-de-espera",
      "/app/kanban",
      "/app/campaigns",
      "/app/contacts",
      "/app/companies",
      "/app/people",
      "/app/tasks",
      "/app/tasks/planos",
      "/app/calls",

      "/app/cold-call",
      "/app/comandas",
      "/app/cadencias",
      "/app/products",
      "/app/imports",
      "/app/settings/tenant/pipelines",
      "/app/proposals",
    ]);
  });

  it("companies, people and imports only exist with the crm_b2b module turned on (doc 68)", () => {
    const B_2_B = ["/app/companies", "/app/people", "/app/imports"];
    const hrefs = (modules: readonly OptionalModule[]) =>
      hubSections("crm", true, null, undefined, modules).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs([]).filter((h) => B_2_B.includes(h))).toEqual([]);
    expect(hrefs(["crm_b2b"]).filter((h) => B_2_B.includes(h))).toEqual(B_2_B);
  });

  it("the waiting list only has a port with the waiting_list module installed (doc 208)", () => {
    const hrefs = (modules: readonly OptionalModule[]) =>
      hubSections("crm", true, null, undefined, modules).flatMap((s) => s.items.map((i) => i.href));
    expect(dest("/app/agenda/lista-de-espera").modulo).toBe("lista_de_espera");
    expect(hrefs([])).not.toContain("/app/agenda/lista-de-espera");
    expect(hrefs(["lista_de_espera"])).toContain("/app/agenda/lista-de-espera");
  });

  it("groups the AI into the three stages of the journey, in the order", () => {
    const sections = hubSections("ia", true, null).map((s) => s.section);
    expect(sections).toEqual(["Set up the agent", "Teach the agent", "Monitor the agent"]);
  });

  it("the hub also shows what's already in the sidebar — it's inventory, there's no leftovers", () => {
    const hrefs = hubSections("ia", true, null).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain("/app/ai/agents");
    expect(hrefs).toContain("/app/ai/knowledge/sources");
  });

  it("does not leak destiny above the paper", () => {
    const hrefs = hubSections("organizacao", VIEWER.platform, VIEWER.role).flatMap((s) =>
      s.items.map((i) => i.href),
    );
    expect(hrefs).not.toContain("/app/settings/api-tokens");
    expect(hrefs).toContain("/app/settings/profile");
  });

  it("disappear with the section that was left empty by permission", () => {
    for (const group of NAV_GROUPS) {
      for (const who of [VIEWER, AGENT, MANAGER, ADMIN]) {
        for (const s of hubSections(group.id, who.platform, who.role)) {
          expect(
            s.items.length,
            `${group.id} / "${s.section}" veio vazia para ${who.role}`,
          ).toBeGreaterThan(0);
        }
      }
    }

    const sectionsOf = (who: typeof VIEWER | typeof ADMIN) =>
      new Set(
        NAV_GROUPS.flatMap((g) =>
          hubSections(g.id, who.platform, who.role).map((s) => `${g.id}/${s.section}`),
        ),
      );
    const viewer = sectionsOf(VIEWER);
    const disappearToViewer = [...sectionsOf(ADMIN)].filter((s) => !viewer.has(s));
    expect(
      disappearToViewer.length,
      "nenhuma seção some para o viewer — a projeção por papel deixou de ser exercitada",
    ).toBeGreaterThan(0);
  });
});

describe("searchable", () => {
  it("exposes every destination visible, from the sidebar or not", () => {
    const hrefs = searchable(ADMIN.platform, ADMIN.role).map((d) => d.href);
    expect(hrefs).toContain("/app/ai/knowledge/sources");
    expect(hrefs).toContain("/app/inbox");
  });

  it("respect the role", () => {
    const hrefs = searchable(AGENT.platform, AGENT.role).map((d) => d.href);
    expect(hrefs).not.toContain("/app/audit");
  });
});

describe("organization capacity (#1290): Calls only when telephony is in use", () => {

  function menu(capabilities: readonly OrganizationCapability[]) {
    return {
      sidebar: sidebarGroups(true, null, undefined, [], capabilities).flatMap((g) =>
        g.items.map((i) => i.href),
      ),
      hub: hubSections("crm", true, null, undefined, [], capabilities).flatMap((s) =>
        s.items.map((i) => i.href),
      ),
      busca: searchable(true, null, undefined, [], capabilities).map((d) => d.href),
    };
  }

  it("telephony disconnected for the organization: the item does not exist in any menu", () => {
    const without = menu([]);
    expect(without.hub, "o hub é menu: item de módulo desligado não pode estar nele").not.toContain(
      "/app/calls",
    );
    expect(without.busca, "⌘K também é menu").not.toContain("/app/calls");
    expect(without.sidebar).not.toContain("/app/calls");
  });

  it("⭐ telephony in use: the item appears (control — the filter does not hide the connected module)", () => {
    const withValue = menu(["telefonia"]);
    expect(withValue.hub).toContain("/app/calls");
    expect(withValue.busca).toContain("/app/calls");
  });

  it("the filter is surgical: the rest of the CRM menu does not move", () => {
    const without = menu([]);
    const withValue = menu(["telefonia"]);
    expect(withValue.hub.filter((h) => !without.hub.includes(h))).toEqual(["/app/calls"]);
    expect(withValue.busca.filter((h) => !without.busca.includes(h))).toEqual(["/app/calls"]);
    expect(without.hub.filter((h) => !withValue.hub.includes(h))).toEqual([]);


    expect(without.hub).toContain("/app/kanban");
    expect(without.hub).toContain("/app/products");
  });

  it("Even the installation administrator does not get the module port turned off", () => {
    const doAdminOfPlatform = searchable(true, null, undefined, [], []).map((d) => d.href);
    expect(doAdminOfPlatform).not.toContain("/app/calls");
  });

  it("hiding from menu does not delete the port: the direct URL continues to exist", () => {


    expect(NAV_DESTINATIONS.map((d) => d.href)).toContain("/app/calls");
    expect(existsSync(join(process.cwd(), "app/app/calls/page.tsx"))).toBe(true);
  });
});
