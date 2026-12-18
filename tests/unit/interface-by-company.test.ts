import { describe, expect, it } from "vitest";

import { NAV_CATALOG } from "@/lib/navigation/catalog";
import {
  combineInterfaces,
  interfaceDestinations,
  isEssential,
  interfaceSettingsSchema,
  interfaceHasDestination,
  ESSENTIAL_ENTRY_POINTS,
  FULL_INTERFACE,
  readInterface,
  type InterfaceSettings,
} from "@/lib/navigation/interface";
import { FOOTER_GROUP, sidebarGroups } from "@/lib/navigation/registry";

const complete = { preset: "full" } as const;
const simplified = { preset: "simplified" } as const;

const hrefs = (settings: unknown, role: "agent" | "admin" = "admin") =>
  interfaceDestinations(settings, false, role).map((d) => d.href);

const itemsInMenuSide = (settings: unknown, role: "agent" | "admin" = "admin") =>
  sidebarGroups(false, role, settings as InterfaceSettings | undefined)
    .filter((group) => group.group.id !== FOOTER_GROUP)
    .reduce((total, group) => total + group.items.length, 0);

const essential = (role: "agent" | "admin" = "admin") =>
  NAV_CATALOG.filter((d) => isEssential(d, role)).map((d) => d.href);

describe("ports per company (issue #1341)", () => {
  it("without a choice on either side, nothing changes: the complete company remains complete", () => {
    expect(combineInterfaces(complete, complete)).toEqual(FULL_INTERFACE);
    expect(combineInterfaces(undefined, null).destinations).toBeUndefined();
    expect(hrefs(combineInterfaces(complete, complete))).toEqual(NAV_CATALOG.filter((d) => !("agenciaOnly" in d && d.agenciaOnly)).map((d) => d.href));
  });

  it("the bond does NOT open doors that the company does not offer", () => {


    const ofCompany = { preset: "full", destinations: ["/app/inbox", "/app/contacts"] } as const;
    const result = hrefs(combineInterfaces(ofCompany, complete));
    expect(result).toContain("/app/inbox");
    expect(result).toContain("/app/contacts");
    expect(result).not.toContain("/app/products");
    expect(result).not.toContain("/app/ai/agents");
  });

  it("the bond tightens WITHIN the company, and never beyond it", () => {
    const ofCompany = {
      preset: "full",
      destinations: ["/app/inbox", "/app/contacts", "/app/products", "/app/ai/agents"],
    } as const;
    const doBond = { preset: "full", destinations: ["/app/inbox", "/app/products"] } as const;
    expect(hrefs(combineInterfaces(ofCompany, doBond)).sort()).toEqual(
      [...essential(), "/app/inbox", "/app/products"].sort(),
    );
  });

  it("simplified company narrows the complete link (the limit applies to both sides)", () => {
    const onlyCompany = hrefs(combineInterfaces(simplified, complete));
    expect(onlyCompany).toEqual(hrefs(simplified));
    expect(onlyCompany).not.toContain("/app/products");
  });

  it("without intersection, the essential ones remain — never `destinations: []` (it would be an OPEN failure)", () => {
    expect(interfaceSettingsSchema.safeParse({ preset: "full", destinations: [] }).success).toBe(
      false,
    );
    const ofCompany = { preset: "full", destinations: ["/app/inbox"] } as const;
    const doBond = { preset: "full", destinations: ["/app/products"] } as const;
    const result = combineInterfaces(ofCompany, doBond);
    expect(result.destinations).not.toEqual([]);
    expect(interfaceSettingsSchema.safeParse(result).success).toBe(true);
    expect(readInterface(result).settings.destinations).toEqual(result.destinations);
    expect(hrefs(result).sort()).toEqual(essential().sort());
  });

  it("PAPEL continues to rule over both choices (negative control)", () => {
    const toAgent = hrefs(combineInterfaces(complete, complete), "agent");
    const toAdmin = hrefs(combineInterfaces(complete, complete));

    expect(toAgent).not.toContain("/app/settings/tenant");

    const withAdminMarcado = combineInterfaces(
      { preset: "full", destinations: ["/app/settings/tenant", "/app/inbox"] },
      complete,
    );
    expect(hrefs(withAdminMarcado, "agent")).not.toContain("/app/settings/tenant");

    expect(toAgent.length).toBeLessThan(toAdmin.length);
    expect(toAgent.every((href) => toAdmin.includes(href))).toBe(true);
  });
});

describe("the organization cannot lock itself out", () => {
  const SCREEN_OF_CHOICE = "/app/settings/tenant";

  it("disappears anyway? no: minimal choice, no intersection and hostile link leave the screen standing", () => {
    const hostis: unknown[] = [
      { preset: "simplified" },
      { preset: "full", destinations: ["/app/inbox"] },
      combineInterfaces({ preset: "full", destinations: ["/app/inbox"] }, { preset: "full", destinations: ["/app/kanban"] }),
      combineInterfaces({ preset: "simplified" }, { preset: "full", destinations: ["/app/tasks"] }),
    ];
    for (const choice of hostis) {
      expect(
        hrefs(choice, "admin"),
        `a escolha ${JSON.stringify(choice)} escondeu a tela que desfaz a escolha`,
      ).toContain(SCREEN_OF_CHOICE);
    }
  });

  it("and it is essential because of BELONGING to the list, not because of position on it", () => {
    for (const port of ESSENTIAL_ENTRY_POINTS) {
      const d = NAV_CATALOG.find((item) => item.href === port);
      expect(d, `${port} está em PORTAS_ESSENCIAIS e não existe no catálogo`).toBeDefined();
      expect(isEssential(d!, "admin"), `${port} está na lista e não é tratada como essencial`).toBe(true);
    }
  });

  it("Being on the list DOES NOT grant access: those who do not manage it still cannot see it", () => {
    const screen = NAV_CATALOG.find((d) => d.href === SCREEN_OF_CHOICE)!;
    expect(hrefs({ preset: "simplified" }, "agent")).not.toContain(SCREEN_OF_CHOICE);
    expect(isEssential(screen, "agent")).toBe(false);
    expect(isEssential(screen, "admin")).toBe(true);
  });

  it("control: a common door remains concealable — otherwise the guarantee would be emptiness", () => {

    expect(hrefs({ preset: "full", destinations: ["/app/inbox"] }, "admin")).not.toContain("/app/kanban");
  });
});

describe("clearance measurement (accepted question from issue #1341)", () => {
  it("today: 15 items in side menu, gap 0 (it's the fold ceiling at 1280x900)", () => {
    expect(itemsInMenuSide(FULL_INTERFACE)).toBe(15);

    expect(itemsInMenuSide(undefined)).toBe(15);
  });

  it("FULL configuration (no one chose): 15 items, 0 clearance — same as today", () => {
    expect(itemsInMenuSide(combineInterfaces(complete, complete))).toBe(15);
  });

  it("SIMPLIFIED configuration (company chooses the preset): 6 items, clearance 9", () => {
    const items = itemsInMenuSide(combineInterfaces(simplified, complete));
    expect(items).toBe(6);
    expect(15 - items).toBe(9);
  });

  it("MINIMUM configuration (company chooses 1 door): 1 item, clearance 14", () => {
    const minimal = combineInterfaces({ preset: "full", destinations: ["/app/inbox"] }, complete);
    expect(interfaceHasDestination(minimal, "admin")).toBe(true);
    const items = itemsInMenuSide(minimal);
    expect(items).toBe(1);
    expect(15 - items).toBe(14);
  });

  it("no company's choice can INCREASE the menu (it's intersection, not sum)", () => {
    const cases: unknown[] = [
      simplified,
      { preset: "full", destinations: ["/app/inbox"] },
      { preset: "full", destinations: ["/app/inbox", "/app/contacts", "/app/products"] },
      { preset: "full", destinations: essential() },
    ];
    for (const ofCompany of cases) {
      for (const doBond of [complete, simplified, undefined]) {
        expect(itemsInMenuSide(combineInterfaces(ofCompany, doBond))).toBeLessThanOrEqual(15);
      }
    }
  });
});

describe("the four personal ports survive the simplified interface (issue #3295)", () => {
  const PERSONAL = [
    "/app/settings/profile",
    "/app/settings/security",
    "/app/settings/notifications",
    "/app/settings/aplicativo",
  ] as const;

  it("in the simplified preset and as `agent`, the Settings hub lists the FOUR", () => {
    const visible = hrefs({ preset: "simplified" }, "agent");
    for (const port of PERSONAL) {
      expect(visible, `${port} sumiu para o agent na interface simplificada`).toContain(port);
    }
  });

  it("and continue to stand even against a HOSTILE bond (the guarantee applies to all bonds)", () => {
    const hostil = combineInterfaces(
      { preset: "full", destinations: ["/app/inbox"] },
      { preset: "full", destinations: ["/app/inbox"] },
    );
    const visible = hrefs(hostil, "agent");
    for (const port of PERSONAL) {
      expect(visible, `${port} sumiu sob a escolha mínima`).toContain(port);
    }
  });

  it("being personal DOES NOT make them administrative: the role continues to decide on top", () => {
    const visible = hrefs({ preset: "simplified" }, "agent");
    for (const port of PERSONAL) {
      const d = NAV_CATALOG.find((item) => item.href === port)!;
      expect(d, `${port} está nas pessoais e não existe no catálogo`).toBeDefined();
      expect(isEssential(d, "agent"), `${port} deixou de valer para todo vínculo`).toBe(true);
      expect(isEssential(d, "admin"), `${port} deixou de valer para todo vínculo`).toBe(true);
    }

    expect(visible).not.toContain("/app/settings/tenant");
    expect(visible).not.toContain("/app/team");
  });
});
