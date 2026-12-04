import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MODULOS_AINDA_NAO_LIGAVEIS, MODULOS_OPCIONAIS, MODULOS_OPCIONAIS_POR_FLAG, type ModuloOpcional } from "@/lib/instalacao/modulos";
import { moduloDoCatalogo } from "@/lib/modulos/catalogo";
import { NAV_CATALOG, type NavMetadata } from "@/lib/navigation/catalogo";
import { CAPACIDADES_DA_ORGANIZACAO } from "@/lib/organizacao/capacidades";
import {
  MODULOS_DA_EMPRESA,
  RECURSOS_OPCIONAIS,
  ROTULO_DE_QUEM_DECIDE,
  ROTULO_DO_ESTADO,
  ROTULO_DO_PADRAO,
  estadoDoRecurso,
  type FontesDeEstado,
} from "@/lib/recursos-opcionais/catalogo";

const PORTAS = NAV_CATALOG as readonly NavMetadata[];
const byFlag = (m: ModuloOpcional) => (MODULOS_OPCIONAIS_POR_FLAG as readonly ModuloOpcional[]).includes(m);
const MODULES_IN_CATALOG = new Set(RECURSOS_OPCIONAIS.flatMap((r) => (r.modulo ? [r.modulo] : [])));
const CAPABILITIES_IN_CATALOG = new Set(
  RECURSOS_OPCIONAIS.flatMap((r) => (r.capacidade ? [r.capacidade] : [])),
);

describe("the catalog of optional features leaves no feature out", () => {
  it("Every OPTIONAL_MODULUS module that is connected or installed has its own line, with a name and what it does", () => {
    const withoutRow = MODULOS_OPCIONAIS.filter(
      (m) =>
        (byFlag(m) || moduloDoCatalogo(m)) &&
        !RECURSOS_OPCIONAIS.some((r) => r.nivel === "instalacao" && r.modulo === m && r.nome && r.oQueFaz),
    );
    expect(
      withoutRow,
      `Módulo sem linha em lib/recursos-opcionais/catalogo.ts (TEXTO_DO_MODULO):\n  ${withoutRow.join("\n  ")}`,
    ).toEqual([]);
  });



  it("table module outside CATALOGO_DE_MODULOS does not generate line", () => {
    const outCatalog = MODULOS_OPCIONAIS.filter((m) => !byFlag(m) && !moduloDoCatalogo(m));
    const withRow = outCatalog.filter((m) => RECURSOS_OPCIONAIS.some((r) => r.modulo === m));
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
    const out = CAPACIDADES_DA_ORGANIZACAO.filter((c) => !CAPABILITIES_IN_CATALOG.has(c));
    expect(out).toEqual([]);
  });

  it("the warning with the tab closed says that it depends on https and tells you to update without --force (ADR-0006)", () => {

    const push = RECURSOS_OPCIONAIS.find((r) => r.id === "web_push");
    expect(push?.comoLigar).toMatch(/https/);
    expect(push?.comoLigar).toContain("bash hostgator-setup-kit/update.sh");
    expect(push?.comoLigar).not.toContain("--force");
  });

  it("ids are not repeated", () => {
    const ids = RECURSOS_OPCIONAIS.map((r) => r.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });


  it("every 'Adjust' leads to a screen that exists", () => {
    const mortos = RECURSOS_OPCIONAIS.flatMap((r) => (r.href ? [r.href] : [])).filter(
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
  const empty: FontesDeEstado = { modulos: [], settings: {}, servidor: {}, telefonia: false };

  it("source that didn't respond becomes 'couldn't read', never 'off'", () => {
    const withoutReading: FontesDeEstado = { modulos: null, settings: null, servidor: {}, telefonia: null };
    const conversation = RECURSOS_OPCIONAIS.find((r) => r.id === "conversa_fica_com_quem_atendeu")!;
    const email = RECURSOS_OPCIONAIS.find((r) => r.id === "email")!;
    const mod = RECURSOS_OPCIONAIS.find((r) => r.id === "modulo:banco_externo")!;
    expect(estadoDoRecurso(conversation, withoutReading)).toBe("nao_lido");
    expect(estadoDoRecurso(email, withoutReading)).toBe("nao_lido");
    expect(estadoDoRecurso(mod, withoutReading)).toBe("nao_lido");
  });

  it("Malformed settings does not drop any lines", () => {
    const lixo: FontesDeEstado = {
      modulos: [...MODULOS_OPCIONAIS],
      settings: { routing: "x", security: [1], crm: null, jev: 42, base_de_conhecimento: "google" },
      servidor: { email: true },
      telefonia: null,
    };
    for (const r of RECURSOS_OPCIONAIS) expect(() => estadoDoRecurso(r, lixo)).not.toThrow();
  });

  it("reads the company keys using the same ruler as the screens", () => {
    const thinks = (id: string) => RECURSOS_OPCIONAIS.find((r) => r.id === id)!;
    const connected: FontesDeEstado = {
      ...empty,
      settings: {
        routing: { conversation_stays_with_attendant: true, handoff_return_after_minutes: 30 },
        security: { mfa_required: true },
        colegas_podem_mexer_na_agenda: false,
      },
    };
    expect(estadoDoRecurso(thinks("conversa_fica_com_quem_atendeu"), connected)).toBe("ligado");
    expect(estadoDoRecurso(thinks("ia_volta_sozinha"), connected)).toBe("ligado");
    expect(estadoDoRecurso(thinks("mfa_obrigatorio"), connected)).toBe("ligado");

    expect(estadoDoRecurso(thinks("colegas_mexem_na_agenda"), connected)).toBe("desligado");
    expect(estadoDoRecurso(thinks("colegas_mexem_na_agenda"), empty)).toBe("ligado");
    expect(estadoDoRecurso(thinks("capacidade_do_produto"), empty)).toBe("desligado");
    expect(
      estadoDoRecurso(thinks("capacidade_do_produto"), { ...empty, settings: { catalogo: { capacidade: true } } }),
    ).toBe("ligado");
    expect(estadoDoRecurso(thinks("conversa_fica_com_quem_atendeu"), empty)).toBe("desligado");
  });

  it("feature that requires module turned off on the server is turned off, even with the company key", () => {
    const proposals = RECURSOS_OPCIONAIS.find((r) => r.id === "propostas_da_empresa")!;
    const keyEnabled = { proposals: { enabled: true } };
    expect(estadoDoRecurso(proposals, { ...empty, settings: keyEnabled })).toBe("desligado");
    expect(estadoDoRecurso(proposals, { ...empty, modulos: ["propostas"], settings: keyEnabled })).toBe("ligado");
  });

  it("company telephony (#1290): the signal is the trunk, the same as the menu reads", () => {
    const telephony = RECURSOS_OPCIONAIS.find((r) => r.id === "telefonia_da_empresa")!;

    expect(telephony).toMatchObject({
      nivel: "organizacao",
      quemDecide: "admin",
      href: "/app/settings/voip-trunk",
      capacidade: "telefonia",
    });
    expect(estadoDoRecurso(telephony, { ...empty, telefonia: true })).toBe("ligado");
    expect(estadoDoRecurso(telephony, { ...empty, telefonia: false })).toBe("desligado");

    expect(estadoDoRecurso(telephony, { ...empty, telefonia: null })).toBe("nao_lido");
  });
});

describe("what belongs only to those who manage the server does not appear to the company", () => {
  it("the company does not see 'Billing from its customers'; the owner's catalog has the line", () => {
    const ofCompany = MODULOS_DA_EMPRESA.map((r) => r.modulo);
    expect(ofCompany).not.toContain("cobranca");

    expect(ofCompany).toContain("banco_externo");
    expect(RECURSOS_OPCIONAIS.find((r) => r.modulo === "cobranca")?.href).toBe("/admin/sistema");
  });

  it("module that is not yet connected does not appear to the company (doc 305: email campaign without sending)", () => {
    expect(MODULOS_AINDA_NAO_LIGAVEIS).toContain("campanha_por_email");
    expect(MODULOS_DA_EMPRESA.map((r) => r.modulo)).not.toContain("campanha_por_email");

    expect(RECURSOS_OPCIONAIS.some((r) => r.modulo === "campanha_por_email")).toBe(true);
  });

  it("the company screen lists the modules by MODULES_DA_EMPRESA", () => {
    const screen = fs.readFileSync(path.join(process.cwd(), "app/app/settings/recursos/page.tsx"), "utf8");
    expect(screen).toContain("MODULOS_DA_EMPRESA");
  });
});
