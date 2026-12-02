import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  NAV_CATALOG,
  NAV_GROUPS,
  sobeAoMenuLateral,
  type NavMetadata,
} from "@/lib/navigation/catalogo";
import { caminhoDaPorta, ondeOModuloAparece } from "@/lib/navigation/onde-o-modulo-aparece";
import { MODULOS_NA_TELA } from "@/app/admin/(protected)/sistema/_form";
import { combinarInterfaces, destinosDaInterface, permitidos } from "@/lib/navigation/interface";
import { MODULOS_OPCIONAIS, type ModuloOpcional } from "@/lib/instalacao/modulos";
import { entradaDoCatalogo } from "@/lib/i18n/catalogos";

const CATALOG = NAV_CATALOG as readonly NavMetadata[];


function portLocal(mod: ModuloOpcional): string | null {
  return CATALOG.find((d) => d.modulo === mod)?.href ?? null;
}

const WITH_PORT = MODULOS_OPCIONAIS.filter((m) => portLocal(m) !== null);

describe("connected module lights up the door even in the simplified preset", () => {
  it("control: there is a module with a port to measure (otherwise the rest is vacuum)", () => {
    expect(WITH_PORT.length).toBeGreaterThan(0);
  });

  it.each(WITH_PORT)("%s: the door appears with the simplified preset", (mod) => {
    const port = portLocal(mod)!;
    const seen = destinosDaInterface({ preset: "simplificada" }, false, "admin", [mod]).map(
      (d) => d.href,
    );
    expect(seen).toContain(port);
  });

  it.each(WITH_PORT)("%s: OFF the door remains off (negative control)", (mod) => {
    const port = portLocal(mod)!;
    const seen = destinosDaInterface({ preset: "simplificada" }, false, "admin", []).map(
      (d) => d.href,
    );
    expect(seen).not.toContain(port);
  });

  it("a person's EXPLICIT choice continues to rule: unmarked door stays out", () => {


    const mod = WITH_PORT[0]!;
    const port = portLocal(mod)!;
    const chosen = permitidos(false, "admin")
      .map((d) => d.href)
      .filter((h) => h !== port);
    const seen = destinosDaInterface(
      { preset: "completa", destinos: chosen as never },
      false,
      "admin",
      [mod],
    ).map((d) => d.href);
    expect(seen).not.toContain(port);
  });

  it("whoever does not pass the minimum paper does not win the door through the module (negative control)", () => {


    const onlyOfAdmin = CATALOG.find((d) => d.modulo && d.minRole === "admin");
    const mod = onlyOfAdmin?.modulo;
    if (!onlyOfAdmin || !mod) return;
    const seen = destinosDaInterface({ preset: "simplificada" }, false, "viewer", [
      mod,
    ]).map((d) => d.href);
    expect(seen).not.toContain(onlyOfAdmin.href);
  });
});

describe("where the module appears: the screen can tell you what turning on will change", () => {
  it("module with port returns the path AND the menu group", () => {
    const where = ondeOModuloAparece("crm_b2b");
    expect(where.map((p) => p.href)).toEqual(["/app/companies", "/app/people", "/app/imports"]);
    expect(where.every((p) => p.grupo === "CRM")).toBe(true);
    expect(where[0]!.label).toBe("Companies");
  });

  it("SEM port module in CRM returns empty list — not a guess", () => {
    expect(ondeOModuloAparece("cobranca")).toEqual([]);
    expect(ondeOModuloAparece("login_codex")).toEqual([]);
  });

  it("the group comes from the menu CATALOG, not from a second handwritten list", () => {
    const inMenu = NAV_GROUPS.flatMap((g) => [g.label, g.hub?.label]).filter(Boolean);
    for (const mod of MODULOS_OPCIONAIS) {
      for (const port of ondeOModuloAparece(mod)) {
        expect(inMenu).toContain(port.grupo);
      }
    }
  });

  it("⭐ EVERY module answers the question: either it has a port in the CRM, or it declares where it appears", () => {
    const withoutAnswer = MODULOS_NA_TELA.filter(
      (m) => ondeOModuloAparece(m.modulo).length === 0 && !m.foraDoMenu,
    ).map((m) => m.modulo);
    expect(withoutAnswer).toEqual([]);



    expect(MODULOS_NA_TELA.length).toBeGreaterThan(0);
    expect(MODULOS_NA_TELA.filter((m) => m.foraDoMenu).map((m) => m.modulo)).toEqual([
      "cobranca",
      "login_codex",
      "setores",
      "avisos",
      "conferir_whatsapp",
      "mcp_por_agente",
      "status_whatsapp",
      "reservas_de_lugar",
      "link_de_pagamento",
      "canal_bot",
      "campanha_por_email",
      "revisao_por_km",
      "agencias",
      "catalogo_por_feed",
    ]);
  });
});

describe("the group is what is ON THE SCREEN, not the data model label", () => {
  it("⭐ port that lives in the hub declares the hub step", () => {
    const where = ondeOModuloAparece("crm_b2b");
    expect(where[0]!.grupo).toBe("CRM");
    expect(where[0]!.hub).toBe("See all in CRM");
    expect(where[0]!.label).toBe("Companies");
  });

  it("⭐ FOOTER group does not get an extra step: the footer is already the hub", () => {
    const where = ondeOModuloAparece("banco_externo");
    expect(where[0]!.grupo).toBe("Settings");
    expect(where[0]!.hub).toBeUndefined();
    expect(where[0]!.label).toBe("External data");
  });

  it("every module port is a hub port today — if one goes up to the menu, this case will notify you", () => {


    const withHub = MODULOS_OPCIONAIS.flatMap((m) => ondeOModuloAparece(m)).filter((p) => p.hub);
    const withoutHub = MODULOS_OPCIONAIS.flatMap((m) => ondeOModuloAparece(m)).filter((p) => !p.hub);

    expect(withHub.length).toBeGreaterThan(0);
    expect(withoutHub.every((p) => p.grupo === "Settings")).toBe(true);
  });

  it("⭐ footer group: says 'Settings' which is what the menu writes", () => {
    expect(ondeOModuloAparece("banco_externo")[0]!.grupo).toBe("Settings");
    expect(ondeOModuloAparece("propostas")[0]!.grupo).toBe("Settings");
  });

  it("the other groups follow their own label (control)", () => {
    expect(ondeOModuloAparece("crm_b2b")[0]!.grupo).toBe("CRM");
    expect(ondeOModuloAparece("fluxos_atendimento")[0]!.grupo).toBe("AI agent");
    expect(ondeOModuloAparece("honorarios")[0]!.grupo).toBe("Analytics");
  });
});

describe("module port exception survives production path", () => {
  const seen = (ofCompany: unknown, doBond: unknown, mod: ModuloOpcional) =>
    destinosDaInterface(combinarInterfaces(ofCompany, doBond), false, "admin", [mod]).map(
      (d) => d.href,
    );

  it("control: without anyone's choice, the port of the connected module appears", () => {
    const port = portLocal("crm_b2b")!;
    expect(seen(null, null, "crm_b2b")).toContain(port);
  });

  it("⭐ company in simplified preset: the port of the connected module appears", () => {
    const port = portLocal("crm_b2b")!;
    expect(seen({ preset: "simplificada" }, null, "crm_b2b")).toContain(port);
  });

  it("⭐ link in simplified preset: ditto", () => {
    const port = portLocal("crm_b2b")!;
    expect(seen(null, { preset: "simplificada" }, "crm_b2b")).toContain(port);
  });

  it("⭐ BOTH in the simplified preset: ditto", () => {
    const port = portLocal("crm_b2b")!;
    expect(seen({ preset: "simplificada" }, { preset: "simplificada" }, "crm_b2b")).toContain(
      port,
    );
  });

  it("choose item by item from a PERSON continues to send, even through combination", () => {


    const port = portLocal("crm_b2b")!;
    const chosen = permitidos(false, "admin")
      .map((d) => d.href)
      .filter((h) => h !== port);
    expect(seen({ preset: "completa", destinos: chosen }, null, "crm_b2b")).not.toContain(
      port,
    );
  });

  it("module OFF does not appear through this port (negative control)", () => {
    const port = portLocal("crm_b2b")!;
    const without = destinosDaInterface(
      combinarInterfaces({ preset: "simplificada" }, null),
      false,
      "admin",
      [],
    ).map((d) => d.href);
    expect(without).not.toContain(port);
  });
});

describe("the e2e spec cites the path that the source produces", () => {
  it("⭐ the text stated in the spec matches what OndeOModuloAappear returns", () => {
    const spec = readFileSync(
      join(__dirname, "..", "..", "tests", "e2e", "recursos-opcionais.spec.ts"),
      "utf8",
    );
    const first = ondeOModuloAparece("crm_b2b")[0]!;
    const translate = (text: string) => entradaDoCatalogo("en", text) ?? text;
    const expected = first.hub
      ? `${translate(first.grupo)} › ${translate(first.hub)} › ${translate(first.label)}`
      : `${translate(first.grupo)} › ${translate(first.label)}`;

    const afirmados = [...spec.matchAll(/getByText\(\/\^([^/]+)\//g)].map((m) => m[1]!);

    expect(afirmados.length).toBeGreaterThanOrEqual(2);
    for (const afirmado of afirmados) expect(afirmado).toContain(`: ${expected}`);
  });
});

describe("no menu paths are handwritten", () => {
  it("⭐ subscription login panel declares DERIVED path, with hub step", () => {
    const where = caminhoDaPorta("/app/ai/credentials");
    expect(where).not.toBeNull();
    expect(where!.grupo).toBe("AI agent");
    expect(where!.hub).toBe("See all in AI");
    expect(where!.label).toBe("Credentials");
  });

  it("⭐ no text from `foraDoMenu` contains `›` — path there would be handwritten", () => {
    const withPathInHand = MODULOS_NA_TELA.filter((m) => m.foraDoMenu?.includes("›")).map(
      (m) => m.modulo,
    );
    expect(withPathInHand).toEqual([]);
  });

  it("control: there is `foraDoMenu` text to measure (otherwise the case above is vacuum)", () => {
    expect(MODULOS_NA_TELA.filter((m) => m.foraDoMenu).length).toBeGreaterThan(0);
  });

  it("⭐ every group with TEM hub module port — this is what validates reducing the filter to `sidebar`", () => {
    const withoutHub = MODULOS_OPCIONAIS.flatMap((m) =>
      NAV_CATALOG.filter((d) => (d as { modulo?: string }).modulo === m),
    ).filter((d) => !NAV_GROUPS.find((g) => g.id === d.group)?.hub);
    expect(withoutHub.map((d) => d.href)).toEqual([]);
  });
});

describe("the gaps in the path guards and the menu rule", () => {
  it("⭐ no modules screen text has handwritten menu path", () => {


    const withPath = MODULOS_NA_TELA.filter(
      (m) => m.descricao.includes("›") || m.foraDoMenu?.includes("›"),
    ).map((m) => m.modulo);
    expect(withPath).toEqual([]);
  });

  it("control: the scan sees both fields (otherwise the case above is vacuum)", () => {
    expect(MODULOS_NA_TELA.every((m) => typeof m.descricao === "string")).toBe(true);
    expect(MODULOS_NA_TELA.filter((m) => m.foraDoMenu).length).toBeGreaterThan(0);
  });

  it("⭐ group WITHOUT hub: the door goes up to the menu when the company wrote the list by hand", () => {
    const withoutHub = NAV_CATALOG.find(
      (d) => !NAV_GROUPS.find((g) => g.id === d.group)?.hub && !(d as { sidebar?: boolean }).sidebar,
    );
    expect(withoutHub).toBeDefined();
    expect(sobeAoMenuLateral(withoutHub!, true)).toBe(true);
    expect(sobeAoMenuLateral(withoutHub!, false)).toBe(false);
  });

  it("COM hub group ignores the explicit choice — only `sidebar` (control) decides", () => {
    const withHub = NAV_CATALOG.find(
      (d) => !!NAV_GROUPS.find((g) => g.id === d.group)?.hub && !(d as { sidebar?: boolean }).sidebar,
    );
    expect(withHub).toBeDefined();
    expect(sobeAoMenuLateral(withHub!, true)).toBe(false);
  });
});
