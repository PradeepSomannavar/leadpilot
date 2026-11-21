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

const CATALOGO = NAV_CATALOG as readonly NavMetadata[];

/** A primeira porta do menu que declara este módulo, ou `null` se ele não tem porta. */
function portaDo(modulo: ModuloOpcional): string | null {
  return CATALOGO.find((d) => d.modulo === modulo)?.href ?? null;
}

const COM_PORTA = MODULOS_OPCIONAIS.filter((m) => portaDo(m) !== null);

describe("módulo ligado acende a porta mesmo no preset simplificada", () => {
  it("controle: há módulo com porta para medir (senão o resto é vácuo)", () => {
    expect(COM_PORTA.length).toBeGreaterThan(0);
  });

  it.each(COM_PORTA)("%s: a porta aparece com o preset simplificada", (modulo) => {
    const porta = portaDo(modulo)!;
    const vistos = destinosDaInterface({ preset: "simplificada" }, false, "admin", [modulo]).map(
      (d) => d.href,
    );
    expect(vistos).toContain(porta);
  });

  it.each(COM_PORTA)("%s: DESLIGADO a porta continua fora (controle negativo)", (modulo) => {
    const porta = portaDo(modulo)!;
    const vistos = destinosDaInterface({ preset: "simplificada" }, false, "admin", []).map(
      (d) => d.href,
    );
    expect(vistos).not.toContain(porta);
  });

  it("a escolha EXPLÍCITA de uma pessoa continua mandando: porta desmarcada fica fora", () => {
    // Um `destinos` item a item é decisão humana sobre portas que estavam na
    // tela. Respeitá-la é o oposto do preset: aqui alguém olhou e desmarcou.
    const modulo = COM_PORTA[0]!;
    const porta = portaDo(modulo)!;
    const escolhidos = permitidos(false, "admin")
      .map((d) => d.href)
      .filter((h) => h !== porta);
    const vistos = destinosDaInterface(
      { preset: "completa", destinos: escolhidos as never },
      false,
      "admin",
      [modulo],
    ).map((d) => d.href);
    expect(vistos).not.toContain(porta);
  });

  it("quem não passa o papel mínimo não ganha a porta pelo módulo (controle negativo)", () => {
    // O módulo é APRESENTAÇÃO; o papel continua decidindo. Sem este caso, a
    // exceção acima poderia estar abrindo porta de admin para `viewer`.
    const soDeAdmin = CATALOGO.find((d) => d.modulo && d.minRole === "admin");
    const modulo = soDeAdmin?.modulo;
    if (!soDeAdmin || !modulo) return; // nada a medir nesta versão do catálogo
    const vistos = destinosDaInterface({ preset: "simplificada" }, false, "viewer", [
      modulo,
    ]).map((d) => d.href);
    expect(vistos).not.toContain(soDeAdmin.href);
  });
});

describe("ondeOModuloAparece: a tela pode dizer o que ligar vai mudar", () => {
  it("módulo com porta devolve o caminho E o grupo do menu", () => {
    const onde = ondeOModuloAparece("crm_b2b");
    expect(onde.map((p) => p.href)).toEqual(["/app/companies", "/app/people", "/app/imports"]);
    expect(onde.every((p) => p.grupo === "CRM")).toBe(true);
    expect(onde[0]!.label).toBe("Companies");
  });

  it("módulo SEM porta no CRM devolve lista vazia — e não um palpite", () => {
    expect(ondeOModuloAparece("cobranca")).toEqual([]);
    expect(ondeOModuloAparece("login_codex")).toEqual([]);
  });

  it("o grupo vem do CATÁLOGO do menu, não de uma segunda lista escrita à mão", () => {
    const noMenu = NAV_GROUPS.flatMap((g) => [g.label, g.hub?.label]).filter(Boolean);
    for (const modulo of MODULOS_OPCIONAIS) {
      for (const porta of ondeOModuloAparece(modulo)) {
        expect(noMenu).toContain(porta.grupo);
      }
    }
  });

  it("⭐ TODO módulo responde a pergunta: ou tem porta no CRM, ou declara onde aparece", () => {
    const semResposta = MODULOS_NA_TELA.filter(
      (m) => ondeOModuloAparece(m.modulo).length === 0 && !m.foraDoMenu,
    ).map((m) => m.modulo);
    expect(semResposta).toEqual([]);

    // Controle: a varredura enxerga mesmo. Sem isto, uma lista que viesse vazia
    // por erro de import leria como "todo módulo respondido".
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

describe("o grupo é o que está NA TELA, não o rótulo do modelo de dados", () => {
  it("⭐ porta que mora no hub declara o passo do hub", () => {
    const onde = ondeOModuloAparece("crm_b2b");
    expect(onde[0]!.grupo).toBe("CRM");
    expect(onde[0]!.hub).toBe("See all in CRM");
    expect(onde[0]!.label).toBe("Companies");
  });

  it("⭐ grupo do RODAPÉ não ganha passo extra: o rodapé já É o hub", () => {
    const onde = ondeOModuloAparece("banco_externo");
    expect(onde[0]!.grupo).toBe("Settings");
    expect(onde[0]!.hub).toBeUndefined();
    expect(onde[0]!.label).toBe("External data");
  });

  it("toda porta de módulo é de hub hoje — se alguma subir ao menu, este caso avisa", () => {
    // Controle de vivacidade com dente: se um dia uma porta de módulo ganhar `sidebar: true`, ela
    // deixa de precisar do passo do hub e este caso fica vermelho, forçando a revisão do texto.
    const comHub = MODULOS_OPCIONAIS.flatMap((m) => ondeOModuloAparece(m)).filter((p) => p.hub);
    const semHub = MODULOS_OPCIONAIS.flatMap((m) => ondeOModuloAparece(m)).filter((p) => !p.hub);
    // As de `organizacao` (rodapé) não têm `hub`; todas as outras têm.
    expect(comHub.length).toBeGreaterThan(0);
    expect(semHub.every((p) => p.grupo === "Settings")).toBe(true);
  });

  it("⭐ grupo do rodapé: diz 'Configurações', que é o que o menu escreve", () => {
    expect(ondeOModuloAparece("banco_externo")[0]!.grupo).toBe("Settings");
    expect(ondeOModuloAparece("propostas")[0]!.grupo).toBe("Settings");
  });

  it("os outros grupos seguem pelo próprio rótulo (controle)", () => {
    expect(ondeOModuloAparece("crm_b2b")[0]!.grupo).toBe("CRM");
    expect(ondeOModuloAparece("fluxos_atendimento")[0]!.grupo).toBe("AI agent");
    expect(ondeOModuloAparece("honorarios")[0]!.grupo).toBe("Analytics");
  });
});

describe("a exceção da porta de módulo sobrevive ao caminho de produção", () => {
  const vistos = (daEmpresa: unknown, doVinculo: unknown, modulo: ModuloOpcional) =>
    destinosDaInterface(combinarInterfaces(daEmpresa, doVinculo), false, "admin", [modulo]).map(
      (d) => d.href,
    );

  it("controle: sem escolha de ninguém, a porta do módulo ligado aparece", () => {
    const porta = portaDo("crm_b2b")!;
    expect(vistos(null, null, "crm_b2b")).toContain(porta);
  });

  it("⭐ empresa no preset simplificado: a porta do módulo ligado aparece", () => {
    const porta = portaDo("crm_b2b")!;
    expect(vistos({ preset: "simplificada" }, null, "crm_b2b")).toContain(porta);
  });

  it("⭐ vínculo no preset simplificado: idem", () => {
    const porta = portaDo("crm_b2b")!;
    expect(vistos(null, { preset: "simplificada" }, "crm_b2b")).toContain(porta);
  });

  it("⭐ os DOIS no preset simplificado: idem", () => {
    const porta = portaDo("crm_b2b")!;
    expect(vistos({ preset: "simplificada" }, { preset: "simplificada" }, "crm_b2b")).toContain(
      porta,
    );
  });

  it("escolha item a item de uma PESSOA continua mandando, mesmo pela combinação", () => {
    // A distinção que o conserto tem de preservar: lista escrita à mão é decisão humana sobre
    // portas que estavam na tela; preset é lista do produto.
    const porta = portaDo("crm_b2b")!;
    const escolhidos = permitidos(false, "admin")
      .map((d) => d.href)
      .filter((h) => h !== porta);
    expect(vistos({ preset: "completa", destinos: escolhidos }, null, "crm_b2b")).not.toContain(
      porta,
    );
  });

  it("módulo DESLIGADO não aparece por esta porta (controle negativo)", () => {
    const porta = portaDo("crm_b2b")!;
    const sem = destinosDaInterface(
      combinarInterfaces({ preset: "simplificada" }, null),
      false,
      "admin",
      [],
    ).map((d) => d.href);
    expect(sem).not.toContain(porta);
  });
});

describe("a spec de e2e cita o caminho que a fonte produz", () => {
  it("⭐ o texto afirmado na spec bate com o que ondeOModuloAparece devolve", () => {
    const spec = readFileSync(
      join(__dirname, "..", "..", "tests", "e2e", "recursos-opcionais.spec.ts"),
      "utf8",
    );
    const primeira = ondeOModuloAparece("crm_b2b")[0]!;
    const traduzir = (texto: string) => entradaDoCatalogo("en", texto) ?? texto;
    const esperado = primeira.hub
      ? `${traduzir(primeira.grupo)} › ${traduzir(primeira.hub)} › ${traduzir(primeira.label)}`
      : `${traduzir(primeira.grupo)} › ${traduzir(primeira.label)}`;

    const afirmados = [...spec.matchAll(/getByText\(\/\^([^/]+)\//g)].map((m) => m[1]!);

    expect(afirmados.length).toBeGreaterThanOrEqual(2);
    for (const afirmado of afirmados) expect(afirmado).toContain(`: ${esperado}`);
  });
});

describe("nenhum caminho de menu é escrito à mão", () => {
  it("⭐ o painel do login por assinatura declara o caminho DERIVADO, com o passo do hub", () => {
    const onde = caminhoDaPorta("/app/ai/credentials");
    expect(onde).not.toBeNull();
    expect(onde!.grupo).toBe("AI agent");
    expect(onde!.hub).toBe("See all in AI");
    expect(onde!.label).toBe("Credentials");
  });

  it("⭐ nenhum texto de `foraDoMenu` contém `›` — caminho ali seria escrito à mão", () => {
    const comCaminhoNaMao = MODULOS_NA_TELA.filter((m) => m.foraDoMenu?.includes("›")).map(
      (m) => m.modulo,
    );
    expect(comCaminhoNaMao).toEqual([]);
  });

  it("controle: há texto de `foraDoMenu` para medir (senão o caso de cima é vácuo)", () => {
    expect(MODULOS_NA_TELA.filter((m) => m.foraDoMenu).length).toBeGreaterThan(0);
  });

  it("⭐ todo grupo com porta de módulo TEM hub — é o que valida reduzir o filtro a `sidebar`", () => {
    const semHub = MODULOS_OPCIONAIS.flatMap((m) =>
      NAV_CATALOG.filter((d) => (d as { modulo?: string }).modulo === m),
    ).filter((d) => !NAV_GROUPS.find((g) => g.id === d.group)?.hub);
    expect(semHub.map((d) => d.href)).toEqual([]);
  });
});

describe("as frestas das guardas de caminho e da regra do menu", () => {
  it("⭐ nenhum texto da tela de módulos tem caminho de menu escrito à mão", () => {
    // A guarda anterior lia só `foraDoMenu`, e a `descricao` de `propostas` traz
    // "Configurações › Propostas" escrito. Mesmo defeito, outro campo — é a classe que importa.
    const comCaminho = MODULOS_NA_TELA.filter(
      (m) => m.descricao.includes("›") || m.foraDoMenu?.includes("›"),
    ).map((m) => m.modulo);
    expect(comCaminho).toEqual([]);
  });

  it("controle: a varredura enxerga os dois campos (senão o caso de cima é vácuo)", () => {
    expect(MODULOS_NA_TELA.every((m) => typeof m.descricao === "string")).toBe(true);
    expect(MODULOS_NA_TELA.filter((m) => m.foraDoMenu).length).toBeGreaterThan(0);
  });

  it("⭐ grupo SEM hub: a porta sobe ao menu quando a empresa escreveu lista à mão", () => {
    const semHub = NAV_CATALOG.find(
      (d) => !NAV_GROUPS.find((g) => g.id === d.group)?.hub && !(d as { sidebar?: boolean }).sidebar,
    );
    expect(semHub).toBeDefined();
    expect(sobeAoMenuLateral(semHub!, true)).toBe(true);
    expect(sobeAoMenuLateral(semHub!, false)).toBe(false);
  });

  it("grupo COM hub ignora a escolha explícita — quem decide é só o `sidebar` (controle)", () => {
    const comHub = NAV_CATALOG.find(
      (d) => !!NAV_GROUPS.find((g) => g.id === d.group)?.hub && !(d as { sidebar?: boolean }).sidebar,
    );
    expect(comHub).toBeDefined();
    expect(sobeAoMenuLateral(comHub!, true)).toBe(false);
  });
});
