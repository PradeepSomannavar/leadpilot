import { describe, expect, it } from "vitest";

import { NAV_CATALOG } from "@/lib/navigation/catalogo";
import {
  combinarInterfaces,
  destinosDaInterface,
  essencial,
  interfaceSettingsSchema,
  interfaceTemDestino,
  PORTAS_ESSENCIAIS,
  INTERFACE_COMPLETA,
  lerInterface,
  type InterfaceSettings,
} from "@/lib/navigation/interface";
import { GRUPO_NO_RODAPE, sidebarGroups } from "@/lib/navigation/registry";

const completa = { preset: "completa" } as const;
const simplificada = { preset: "simplificada" } as const;

const hrefs = (settings: unknown, role: "agent" | "admin" = "admin") =>
  destinosDaInterface(settings, false, role).map((d) => d.href);

const itensNoMenuLateral = (settings: unknown, role: "agent" | "admin" = "admin") =>
  sidebarGroups(false, role, settings as InterfaceSettings | undefined)
    .filter((grupo) => grupo.group.id !== GRUPO_NO_RODAPE)
    .reduce((total, grupo) => total + grupo.items.length, 0);

const essenciais = (role: "agent" | "admin" = "admin") =>
  NAV_CATALOG.filter((d) => essencial(d, role)).map((d) => d.href);

describe("portas por empresa (issue #1341)", () => {
  it("sem escolha de nenhum dos lados nada muda: a empresa completa segue completa", () => {
    expect(combinarInterfaces(completa, completa)).toEqual(INTERFACE_COMPLETA);
    expect(combinarInterfaces(undefined, null).destinos).toBeUndefined();
    expect(hrefs(combinarInterfaces(completa, completa))).toEqual(NAV_CATALOG.filter((d) => !("agenciaOnly" in d && d.agenciaOnly)).map((d) => d.href));
  });

  it("o vínculo NÃO abre porta que a empresa não oferece", () => {
    // A empresa oferece um punhado; o vínculo pede tudo. Vale o que a empresa
    // ofereceu — antes desta mudança o vínculo vencia sempre.
    const daEmpresa = { preset: "completa", destinos: ["/app/inbox", "/app/contacts"] } as const;
    const resultado = hrefs(combinarInterfaces(daEmpresa, completa));
    expect(resultado).toContain("/app/inbox");
    expect(resultado).toContain("/app/contacts");
    expect(resultado).not.toContain("/app/products");
    expect(resultado).not.toContain("/app/ai/agents");
  });

  it("o vínculo estreita DENTRO da empresa, e nunca além dela", () => {
    const daEmpresa = {
      preset: "completa",
      destinos: ["/app/inbox", "/app/contacts", "/app/products", "/app/ai/agents"],
    } as const;
    const doVinculo = { preset: "completa", destinos: ["/app/inbox", "/app/products"] } as const;
    expect(hrefs(combinarInterfaces(daEmpresa, doVinculo)).sort()).toEqual(
      [...essenciais(), "/app/inbox", "/app/products"].sort(),
    );
  });

  it("empresa simplificada estreita o vínculo completo (o limite vale dos dois lados)", () => {
    const soEmpresa = hrefs(combinarInterfaces(simplificada, completa));
    expect(soEmpresa).toEqual(hrefs(simplificada));
    expect(soEmpresa).not.toContain("/app/products");
  });

  it("sem interseção sobram as essenciais — nunca `destinos: []` (seria falha ABERTA)", () => {
    expect(interfaceSettingsSchema.safeParse({ preset: "completa", destinos: [] }).success).toBe(
      false,
    );
    const daEmpresa = { preset: "completa", destinos: ["/app/inbox"] } as const;
    const doVinculo = { preset: "completa", destinos: ["/app/products"] } as const;
    const resultado = combinarInterfaces(daEmpresa, doVinculo);
    expect(resultado.destinos).not.toEqual([]);
    expect(interfaceSettingsSchema.safeParse(resultado).success).toBe(true);
    expect(lerInterface(resultado).settings.destinos).toEqual(resultado.destinos);
    expect(hrefs(resultado).sort()).toEqual(essenciais().sort());
  });

  it("o PAPEL continua mandando por cima das duas escolhas (controle negativo)", () => {
    const paraAgente = hrefs(combinarInterfaces(completa, completa), "agent");
    const paraAdmin = hrefs(combinarInterfaces(completa, completa));
    // a área administrativa da organização não entra para quem é agente...
    expect(paraAgente).not.toContain("/app/settings/tenant");
    // ...e marcar essa porta na escolha da EMPRESA não promove ninguém
    const comAdminMarcado = combinarInterfaces(
      { preset: "completa", destinos: ["/app/settings/tenant", "/app/inbox"] },
      completa,
    );
    expect(hrefs(comAdminMarcado, "agent")).not.toContain("/app/settings/tenant");
    // o papel só tira: o conjunto do agente é estritamente menor que o do admin
    expect(paraAgente.length).toBeLessThan(paraAdmin.length);
    expect(paraAgente.every((href) => paraAdmin.includes(href))).toBe(true);
  });
});

describe("a organização não consegue se trancar do lado de fora", () => {
  const TELA_DA_ESCOLHA = "/app/settings/tenant";

  it("some de todo jeito? não: escolha mínima, sem interseção e vínculo hostil deixam a tela de pé", () => {
    const hostis: unknown[] = [
      { preset: "simplificada" },
      { preset: "completa", destinos: ["/app/inbox"] },
      combinarInterfaces({ preset: "completa", destinos: ["/app/inbox"] }, { preset: "completa", destinos: ["/app/kanban"] }),
      combinarInterfaces({ preset: "simplificada" }, { preset: "completa", destinos: ["/app/tasks"] }),
    ];
    for (const escolha of hostis) {
      expect(
        hrefs(escolha, "admin"),
        `a escolha ${JSON.stringify(escolha)} escondeu a tela que desfaz a escolha`,
      ).toContain(TELA_DA_ESCOLHA);
    }
  });

  it("e ela é essencial por PERTENCIMENTO à lista, não por posição nela", () => {
    for (const porta of PORTAS_ESSENCIAIS) {
      const d = NAV_CATALOG.find((item) => item.href === porta);
      expect(d, `${porta} está em PORTAS_ESSENCIAIS e não existe no catálogo`).toBeDefined();
      expect(essencial(d!, "admin"), `${porta} está na lista e não é tratada como essencial`).toBe(true);
    }
  });

  it("estar na lista NÃO concede acesso: quem não administra continua sem ver", () => {
    const tela = NAV_CATALOG.find((d) => d.href === TELA_DA_ESCOLHA)!;
    expect(hrefs({ preset: "simplificada" }, "agent")).not.toContain(TELA_DA_ESCOLHA);
    expect(essencial(tela, "agent")).toBe(false);
    expect(essencial(tela, "admin")).toBe(true);
  });

  it("controle: uma porta comum continua ocultável — senão a garantia seria vacuidade", () => {
    // Se TUDO fosse essencial, os casos acima passariam sem medir nada.
    expect(hrefs({ preset: "completa", destinos: ["/app/inbox"] }, "admin")).not.toContain("/app/kanban");
  });
});

describe("medição da folga (pergunta de aceite da issue #1341)", () => {
  it("hoje: 15 itens no menu lateral, folga 0 (é o teto da dobra a 1280x900)", () => {
    expect(itensNoMenuLateral(INTERFACE_COMPLETA)).toBe(15);
    // `undefined` é o caminho de quem não tem escolha nenhuma gravada
    expect(itensNoMenuLateral(undefined)).toBe(15);
  });

  it("configuração COMPLETA (ninguém escolheu): 15 itens, folga 0 — igual a hoje", () => {
    expect(itensNoMenuLateral(combinarInterfaces(completa, completa))).toBe(15);
  });

  it("configuração SIMPLIFICADA (empresa escolhe o preset): 6 itens, folga 9", () => {
    const itens = itensNoMenuLateral(combinarInterfaces(simplificada, completa));
    expect(itens).toBe(6);
    expect(15 - itens).toBe(9);
  });

  it("configuração MÍNIMA (empresa escolhe 1 porta): 1 item, folga 14", () => {
    const minima = combinarInterfaces({ preset: "completa", destinos: ["/app/inbox"] }, completa);
    expect(interfaceTemDestino(minima, "admin")).toBe(true); // a guarda exige ≥1 porta
    const itens = itensNoMenuLateral(minima);
    expect(itens).toBe(1);
    expect(15 - itens).toBe(14);
  });

  it("nenhuma escolha da empresa pode AUMENTAR o menu (é interseção, não soma)", () => {
    const casos: unknown[] = [
      simplificada,
      { preset: "completa", destinos: ["/app/inbox"] },
      { preset: "completa", destinos: ["/app/inbox", "/app/contacts", "/app/products"] },
      { preset: "completa", destinos: essenciais() },
    ];
    for (const daEmpresa of casos) {
      for (const doVinculo of [completa, simplificada, undefined]) {
        expect(itensNoMenuLateral(combinarInterfaces(daEmpresa, doVinculo))).toBeLessThanOrEqual(15);
      }
    }
  });
});

describe("as quatro portas pessoais sobrevivem à interface simplificada (issue #3295)", () => {
  const PESSOAIS = [
    "/app/settings/profile",
    "/app/settings/security",
    "/app/settings/notifications",
    "/app/settings/aplicativo",
  ] as const;

  it("no preset simplificado e como `agent`, o hub de Configurações lista as QUATRO", () => {
    const visiveis = hrefs({ preset: "simplificada" }, "agent");
    for (const porta of PESSOAIS) {
      expect(visiveis, `${porta} sumiu para o agent na interface simplificada`).toContain(porta);
    }
  });

  it("e continuam de pé mesmo contra um vínculo HOSTIL (a garantia vale para todo vínculo)", () => {
    const hostil = combinarInterfaces(
      { preset: "completa", destinos: ["/app/inbox"] },
      { preset: "completa", destinos: ["/app/inbox"] },
    );
    const visiveis = hrefs(hostil, "agent");
    for (const porta of PESSOAIS) {
      expect(visiveis, `${porta} sumiu sob a escolha mínima`).toContain(porta);
    }
  });

  it("ser pessoal NÃO as torna porta de administração: o papel continua decidindo por cima", () => {
    const visiveis = hrefs({ preset: "simplificada" }, "agent");
    for (const porta of PESSOAIS) {
      const d = NAV_CATALOG.find((item) => item.href === porta)!;
      expect(d, `${porta} está nas pessoais e não existe no catálogo`).toBeDefined();
      expect(essencial(d, "agent"), `${porta} deixou de valer para todo vínculo`).toBe(true);
      expect(essencial(d, "admin"), `${porta} deixou de valer para todo vínculo`).toBe(true);
    }
    // as portas que EXIGEM o vínculo de administração seguem fora do alcance
    expect(visiveis).not.toContain("/app/settings/tenant");
    expect(visiveis).not.toContain("/app/team");
  });
});
