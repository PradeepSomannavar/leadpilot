import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MODULES_NOT_YET_ENABLEABLE, OPTIONAL_MODULES, OPTIONAL_MODULES_BY_FLAG, type OptionalModule } from "@/lib/installation/modulos";
import { catalogModule } from "@/lib/modulos/catalogo";
import { NAV_CATALOG, type NavMetadata } from "@/lib/navigation/catalogo";
import { ORGANIZATION_CAPABILITIES } from "@/lib/organizacao/capacidades";
import {
  COMPANY_MODULES,
  OPTIONAL_FEATURES,
  DECISION_MAKER_LABEL,
  STATE_LABEL,
  DEFAULT_LABEL,
  featureState,
  type StateSources,
} from "@/lib/recursos-opcionais/catalogo";

const PORTAS = NAV_CATALOG as readonly NavMetadata[];
const byFlag = (m: OptionalModule) => (OPTIONAL_MODULES_BY_FLAG as readonly OptionalModule[]).includes(m);
const MODULES_IN_CATALOG = new Set(OPTIONAL_FEATURES.flatMap((r) => (r.modulo ? [r.modulo] : [])));
const CAPABILITIES_IN_CATALOG = new Set(
  OPTIONAL_FEATURES.flatMap((r) => (r.capacidade ? [r.capacidade] : [])),
);

describe("the catalog of optional features leaves no feature out", () => {
  it("Every OPTIONAL_MODULUS module that is connected or installed has its own line, with a name and what it does", () => {
    const withoutRow = OPTIONAL_MODULES.filter(
      (m) =>
        (byFlag(m) || catalogModule(m)) &&
        !OPTIONAL_FEATURES.some((r) => r.nivel === "instalacao" && r.modulo === m && r.nome && r.oQueFaz),
    );
    expect(
      withoutRow,
      `Módulo sem linha em lib/recursos-opcionais/catalogo.ts (TEXTO_DO_MODULO):\n  ${withoutRow.join("\n  ")}`,
    ).toEqual([]);
  });



  it("table module outside CATALOGO_DE_MODULOS does not generate line", () => {
    const outCatalog = OPTIONAL_MODULES.filter((m) => !byFlag(m) && !catalogModule(m));
    const withRow = outCatalog.filter((m) => OPTIONAL_FEATURES.some((r) => r.modulo === m));
    expect(withRow, `Linha para módulo que /admin/modulos não oferece:\n  ${withRow.join("\n  ")}`).toEqual([]);
  });

  it("every menu port conditioned on module or capacity is in the catalog", () => {
    const out = PORTAS.filter(
      (d) =>
        (d.modulo && !MODULES_IN_CATALOG.has(d.modulo)) ||
        (d.capacidade && !CAPABILITIES_IN_CATALOG.has(d.capacidade)),
    ).map((d) => `${d.href} (${d.modulo ?? d.capacidade})`);
    expect(
      out,
      `Porta de recurso opcional que a área "Recursos opcionais" não mostra. ` +
        `Declare o recurso em lib/recursos-opcionais/catalogo.ts:\n  ${out.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every capacity that the company connects is in the catalog", () => {
    const out = ORGANIZATION_CAPABILITIES.filter((c) => !CAPABILITIES_IN_CATALOG.has(c));
    expect(out).toEqual([]);
  });

  it("the warning with the tab closed says that it depends on https and tells you to update without --force (ADR-0006)", () => {

    const push = OPTIONAL_FEATURES.find((r) => r.id === "web_push");
    expect(push?.comoLigar).toMatch(/https/);
    expect(push?.comoLigar).toContain("bash hostgator-setup-kit/update.sh");
    expect(push?.comoLigar).not.toContain("--force");
  });

  it("ids are not repeated", () => {
    const ids = OPTIONAL_FEATURES.map((r) => r.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });


  it("every 'Adjust' leads to a screen that exists", () => {
    const mortos = OPTIONAL_FEATURES.flatMap((r) => (r.href ? [r.href] : [])).filter(
      (href) => {
        const [root, ...rest] = href.replace(/^\//, "").split("/");
        const dir =
          root === "admin"
            ? path.join(process.cwd(), "app", "admin", "(protected)", ...rest)
            : path.join(process.cwd(), "app", root ?? "", ...rest);
        return !fs.existsSync(path.join(dir, "page.tsx"));
      },
    );
    expect(mortos, `Link morto no catálogo:\n  ${[...new Set(mortos)].join("\n  ")}`).toEqual([]);
  });

});

describe("the state never launches and never invents 'off'", () => {
  const empty: StateSources = { modulos: [], settings: {}, servidor: {}, telefonia: false };

  it("source that didn't respond becomes 'couldn't read', never 'off'", () => {
    const withoutReading: StateSources = { modulos: null, settings: null, servidor: {}, telefonia: null };
    const conversation = OPTIONAL_FEATURES.find((r) => r.id === "conversa_fica_com_quem_atendeu")!;
    const email = OPTIONAL_FEATURES.find((r) => r.id === "email")!;
    const mod = OPTIONAL_FEATURES.find((r) => r.id === "modulo:banco_externo")!;
    expect(featureState(conversation, withoutReading)).toBe("nao_lido");
    expect(featureState(email, withoutReading)).toBe("nao_lido");
    expect(featureState(mod, withoutReading)).toBe("nao_lido");
  });

  it("Malformed settings does not drop any lines", () => {
    const lixo: StateSources = {
      modulos: [...OPTIONAL_MODULES],
      settings: { routing: "x", security: [1], crm: null, jev: 42, base_de_conhecimento: "google" },
      servidor: { email: true },
      telefonia: null,
    };
    for (const r of OPTIONAL_FEATURES) expect(() => featureState(r, lixo)).not.toThrow();
  });

  it("reads the company keys using the same ruler as the screens", () => {
    const thinks = (id: string) => OPTIONAL_FEATURES.find((r) => r.id === id)!;
    const connected: StateSources = {
      ...empty,
      settings: {
        routing: { conversation_stays_with_attendant: true, handoff_return_after_minutes: 30 },
        security: { mfa_required: true },
        colegas_podem_mexer_na_agenda: false,
      },
    };
    expect(featureState(thinks("conversa_fica_com_quem_atendeu"), connected)).toBe("ligado");
    expect(featureState(thinks("ia_volta_sozinha"), connected)).toBe("ligado");
    expect(featureState(thinks("mfa_obrigatorio"), connected)).toBe("ligado");

    expect(featureState(thinks("colegas_mexem_na_agenda"), connected)).toBe("desligado");
    expect(featureState(thinks("colegas_mexem_na_agenda"), empty)).toBe("ligado");
    expect(featureState(thinks("capacidade_do_produto"), empty)).toBe("desligado");
    expect(
      featureState(thinks("capacidade_do_produto"), { ...empty, settings: { catalogo: { capacidade: true } } }),
    ).toBe("ligado");
    expect(featureState(thinks("conversa_fica_com_quem_atendeu"), empty)).toBe("desligado");
  });

  it("feature that requires module turned off on the server is turned off, even with the company key", () => {
    const proposals = OPTIONAL_FEATURES.find((r) => r.id === "propostas_da_empresa")!;
    const keyEnabled = { proposals: { enabled: true } };
    expect(featureState(proposals, { ...empty, settings: keyEnabled })).toBe("desligado");
    expect(featureState(proposals, { ...empty, modulos: ["propostas"], settings: keyEnabled })).toBe("ligado");
  });

  it("company telephony (#1290): the signal is the trunk, the same as the menu reads", () => {
    const telephony = OPTIONAL_FEATURES.find((r) => r.id === "telefonia_da_empresa")!;

    expect(telephony).toMatchObject({
      nivel: "organizacao",
      quemDecide: "admin",
      href: "/app/settings/voip-trunk",
      capacidade: "telefonia",
    });
    expect(featureState(telephony, { ...empty, telefonia: true })).toBe("ligado");
    expect(featureState(telephony, { ...empty, telefonia: false })).toBe("desligado");

    expect(featureState(telephony, { ...empty, telefonia: null })).toBe("nao_lido");
  });
});

describe("what belongs only to those who manage the server does not appear to the company", () => {
  it("the company does not see 'Billing from its customers'; the owner's catalog has the line", () => {
    const ofCompany = COMPANY_MODULES.map((r) => r.modulo);
    expect(ofCompany).not.toContain("cobranca");

    expect(ofCompany).toContain("banco_externo");
    expect(OPTIONAL_FEATURES.find((r) => r.modulo === "cobranca")?.href).toBe("/admin/sistema");
  });

  it("module that is not yet connected does not appear to the company (doc 305: email campaign without sending)", () => {
    expect(MODULES_NOT_YET_ENABLEABLE).toContain("campanha_por_email");
    expect(COMPANY_MODULES.map((r) => r.modulo)).not.toContain("campanha_por_email");

    expect(OPTIONAL_FEATURES.some((r) => r.modulo === "campanha_por_email")).toBe(true);
  });

  it("the company screen lists the modules by MODULES_DA_EMPRESA", () => {
    const screen = fs.readFileSync(path.join(process.cwd(), "app/app/settings/recursos/page.tsx"), "utf8");
    expect(screen).toContain("COMPANY_MODULES");
  });
});
