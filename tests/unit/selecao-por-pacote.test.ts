import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { PACKAGES, type ToolBundle } from "@/lib/mcp/tools/packages";
import {
  TOOLS_PER_AGENT_CAP,
  automaticPackageCapabilities,
  criticalPackageCapabilities,
  disablePackage,
  packageState,
  exceedsCap,
  enablePackage,
  remainingSlots,
  type SelectableCapability,
  countText,
} from "@/lib/mcp/tools/selection-by-package";

const ALL: ReadonlyArray<ToolBundle> = PACKAGES.map((p) => p.id);


const FIXTURE: ReadonlyArray<SelectableCapability> = [
  { name: "ler_a", risco: "seguro", pacotes: ["atender"] },
  { name: "ler_b", risco: "seguro", pacotes: ["atender", "vender"] },
  { name: "escrever_a", risco: "atencao", pacotes: ["atender"] },
  { name: "enviar", risco: "critico", pacotes: ["atender"] },
  { name: "vender_a", risco: "atencao", pacotes: ["vender"] },
  { name: "so_critica", risco: "critico", pacotes: ["escalar"] },
];

describe("what does a package bind", () => {
  it("the automatic package leaves out criticism", () => {
    expect(automaticPackageCapabilities(FIXTURE, "atender")).toEqual([
      "ler_a",
      "ler_b",
      "escrever_a",
    ]);
  });

  it("the review is listed separately, so the screen asks for individual marking", () => {
    expect(criticalPackageCapabilities(FIXTURE, "atender")).toEqual(["enviar"]);
  });

  it("turning on the package DOES NOT turn on the critical capacity", () => {
    const after = enablePackage([], FIXTURE, "atender");
    expect(after).toContain("ler_a");
    expect(after).toContain("escrever_a");
    expect(after).not.toContain("enviar");
  });

  it("calling preserves what was already marked, including from another package", () => {
    const after = enablePackage(["vender_a", "enviar"], FIXTURE, "atender");
    expect(after).toContain("vender_a");
    expect(after).toContain("enviar");
    expect(after).toContain("ler_a");
  });

  it("the list appears in catalog order, not in click order", () => {
    const a = enablePackage([], FIXTURE, "vender");
    const b = enablePackage([], FIXTURE, "atender");
    const orderCatalog = FIXTURE.map((c) => c.name);
    for (const list of [a, b]) {
      const indexes = list.map((n) => orderCatalog.indexOf(n));
      expect(indexes).toEqual([...indexes].sort((x, y) => x - y));
    }
  });

  it("does not duplicate when the package is turned on twice", () => {
    const one = enablePackage([], FIXTURE, "atender");
    const two = enablePackage(one, FIXTURE, "atender");
    expect(two).toEqual(one);
  });
});

describe("the state that the package shows on the screen", () => {
  it("off when none of it is marked", () => {
    expect(packageState([], FIXTURE, "atender")).toBe("desligado");
  });

  it("partial when some automatic is missing", () => {
    expect(packageState(["ler_a"], FIXTURE, "atender")).toBe("parcial");
  });

  it("on when all automatics are checked — criticism does not count", () => {
    const marked = enablePackage([], FIXTURE, "atender");
    expect(packageState(marked, FIXTURE, "atender")).toBe("ligado");
  });

  it("package only with critical capacity never appears connected", () => {

    expect(packageState(["so_critica"], FIXTURE, "escalar")).toBe("desligado");
  });
});

describe("what is left when disconnecting a package", () => {
  it("turning off takes the criticism of that package along with it", () => {
    const marked = [...enablePackage([], FIXTURE, "atender"), "enviar"];
    const after = disablePackage(marked, FIXTURE, "atender", ALL);
    expect(after).not.toContain("enviar");
    expect(after).not.toContain("ler_a");
  });

  it("preserves what also belongs to another package that remains connected", () => {


    const marked = enablePackage(enablePackage([], FIXTURE, "atender"), FIXTURE, "vender");
    expect(packageState(marked, FIXTURE, "vender")).toBe("ligado");

    const after = disablePackage(marked, FIXTURE, "atender", ALL);
    expect(after).toContain("ler_b");
    expect(after).toContain("vender_a");
    expect(after).not.toContain("ler_a");
    expect(packageState(after, FIXTURE, "vender")).toBe("ligado");
  });

  it("does not preserve because of neighboring package only PARTIAL", () => {

    const marked = [...enablePackage([], FIXTURE, "atender")];
    const after = disablePackage(marked, FIXTURE, "atender", ALL);
    expect(after).not.toContain("ler_b");
  });
});

describe("the capacity ceiling", () => {
  it("Count the remaining vacancies", () => {
    expect(remainingSlots(["a", "b"])).toBe(TOOLS_PER_AGENT_CAP - 2);
  });

  it("complains when it passes the ceiling", () => {
    const full = Array.from({ length: TOOLS_PER_AGENT_CAP }, (_, i) => `t${i}`);
    expect(exceedsCap(full)).toBe(false);
    expect(exceedsCap([...full, "estourou"])).toBe(true);
  });
});

describe("the actual catalog — the fixture proves the function, it proves the product", () => {
  it("has enough capacity for the test not to pass empty", () => {
    expect(TOOL_CATALOG.length).toBeGreaterThan(0);
    expect(TOOL_CATALOG.some((t) => t.risco === "critico")).toBe(true);
  });

  it("no real package turns on a critical capability", () => {
    const critical = new Set(
      TOOL_CATALOG.filter((t) => t.risco === "critico").map((t) => t.name),
    );
    for (const packageValue of ALL) {
      const connected = enablePackage([], TOOL_CATALOG, packageValue);
      const vazadas = connected.filter((n) => critical.has(n));
      expect(vazadas, `pacote "${packageValue}" ligou capacidade crítica`).toEqual([]);
    }
  });

  it("Calling 'Answer and reply' does not give the right to send WhatsApp to the customer", () => {
    const target = "crm_send_whatsapp_message";
    const entry = TOOL_CATALOG.find((t) => t.name === target);
    expect(entry, `${target} sumiu do catálogo — o caso perdeu o objeto`).toBeDefined();
    expect(entry!.risco).toBe("critico");
    expect(entry!.pacotes).toContain("atender");

    expect(enablePackage([], TOOL_CATALOG, "atender")).not.toContain(target);
  });

  it("no real package breaks the ceiling alone", () => {


    for (const packageValue of ALL) {
      const connected = enablePackage([], TOOL_CATALOG, packageValue);
      expect(
        connected.length,
        `pacote "${packageValue}" liga ${connected.length} capacidades e o teto é ${TOOLS_PER_AGENT_CAP}`,
      ).toBeLessThanOrEqual(TOOLS_PER_AGENT_CAP);
    }
  });
});

describe("count text — the path that left E2E range", () => {
  it("package with no capabilities at all says this, instead of pretending to be a useful switch", () => {
    expect(countText(0, 0)).toBe("No capability available yet for this journey.");
  });

  it("with capabilities, counts how many are connected", () => {
    expect(countText(6, 0)).toBe("0 of 6 capabilities enabled");
    expect(countText(6, 3)).toBe("3 of 6 capabilities enabled");
  });

  it("with just one, noun and participle are in the singular", () => {
    expect(countText(1, 1)).toBe("1 of 1 capability enabled");
    expect(countText(1, 0)).toBe("0 of 1 capability enabled");
  });
});
