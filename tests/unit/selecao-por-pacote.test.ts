import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { PACOTES, type ToolBundle } from "@/lib/mcp/tools/pacotes";
import {
  TETO_TOOLS_POR_AGENTE,
  capacidadesAutomaticasDoPacote,
  capacidadesCriticasDoPacote,
  desligarPacote,
  estadoDoPacote,
  excedeuTeto,
  ligarPacote,
  vagasRestantes,
  type CapacidadeSelecionavel,
  textoDaContagem,
} from "@/lib/mcp/tools/selecao-por-pacote";

const ALL: ReadonlyArray<ToolBundle> = PACOTES.map((p) => p.id);


const FIXTURE: ReadonlyArray<CapacidadeSelecionavel> = [
  { name: "ler_a", risco: "seguro", pacotes: ["atender"] },
  { name: "ler_b", risco: "seguro", pacotes: ["atender", "vender"] },
  { name: "escrever_a", risco: "atencao", pacotes: ["atender"] },
  { name: "enviar", risco: "critico", pacotes: ["atender"] },
  { name: "vender_a", risco: "atencao", pacotes: ["vender"] },
  { name: "so_critica", risco: "critico", pacotes: ["escalar"] },
];

describe("what does a package bind", () => {
  it("the automatic package leaves out criticism", () => {
    expect(capacidadesAutomaticasDoPacote(FIXTURE, "atender")).toEqual([
      "ler_a",
      "ler_b",
      "escrever_a",
    ]);
  });

  it("the review is listed separately, so the screen asks for individual marking", () => {
    expect(capacidadesCriticasDoPacote(FIXTURE, "atender")).toEqual(["enviar"]);
  });

  it("turning on the package DOES NOT turn on the critical capacity", () => {
    const after = ligarPacote([], FIXTURE, "atender");
    expect(after).toContain("ler_a");
    expect(after).toContain("escrever_a");
    expect(after).not.toContain("enviar");
  });

  it("calling preserves what was already marked, including from another package", () => {
    const after = ligarPacote(["vender_a", "enviar"], FIXTURE, "atender");
    expect(after).toContain("vender_a");
    expect(after).toContain("enviar");
    expect(after).toContain("ler_a");
  });

  it("the list appears in catalog order, not in click order", () => {
    const a = ligarPacote([], FIXTURE, "vender");
    const b = ligarPacote([], FIXTURE, "atender");
    const orderCatalog = FIXTURE.map((c) => c.name);
    for (const list of [a, b]) {
      const indexes = list.map((n) => orderCatalog.indexOf(n));
      expect(indexes).toEqual([...indexes].sort((x, y) => x - y));
    }
  });

  it("does not duplicate when the package is turned on twice", () => {
    const one = ligarPacote([], FIXTURE, "atender");
    const two = ligarPacote(one, FIXTURE, "atender");
    expect(two).toEqual(one);
  });
});

describe("the state that the package shows on the screen", () => {
  it("off when none of it is marked", () => {
    expect(estadoDoPacote([], FIXTURE, "atender")).toBe("desligado");
  });

  it("partial when some automatic is missing", () => {
    expect(estadoDoPacote(["ler_a"], FIXTURE, "atender")).toBe("parcial");
  });

  it("on when all automatics are checked — criticism does not count", () => {
    const marked = ligarPacote([], FIXTURE, "atender");
    expect(estadoDoPacote(marked, FIXTURE, "atender")).toBe("ligado");
  });

  it("package only with critical capacity never appears connected", () => {

    expect(estadoDoPacote(["so_critica"], FIXTURE, "escalar")).toBe("desligado");
  });
});

describe("what is left when disconnecting a package", () => {
  it("turning off takes the criticism of that package along with it", () => {
    const marked = [...ligarPacote([], FIXTURE, "atender"), "enviar"];
    const after = desligarPacote(marked, FIXTURE, "atender", ALL);
    expect(after).not.toContain("enviar");
    expect(after).not.toContain("ler_a");
  });

  it("preserves what also belongs to another package that remains connected", () => {


    const marked = ligarPacote(ligarPacote([], FIXTURE, "atender"), FIXTURE, "vender");
    expect(estadoDoPacote(marked, FIXTURE, "vender")).toBe("ligado");

    const after = desligarPacote(marked, FIXTURE, "atender", ALL);
    expect(after).toContain("ler_b");
    expect(after).toContain("vender_a");
    expect(after).not.toContain("ler_a");
    expect(estadoDoPacote(after, FIXTURE, "vender")).toBe("ligado");
  });

  it("does not preserve because of neighboring package only PARTIAL", () => {

    const marked = [...ligarPacote([], FIXTURE, "atender")];
    const after = desligarPacote(marked, FIXTURE, "atender", ALL);
    expect(after).not.toContain("ler_b");
  });
});

describe("the capacity ceiling", () => {
  it("Count the remaining vacancies", () => {
    expect(vagasRestantes(["a", "b"])).toBe(TETO_TOOLS_POR_AGENTE - 2);
  });

  it("complains when it passes the ceiling", () => {
    const full = Array.from({ length: TETO_TOOLS_POR_AGENTE }, (_, i) => `t${i}`);
    expect(excedeuTeto(full)).toBe(false);
    expect(excedeuTeto([...full, "estourou"])).toBe(true);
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
      const connected = ligarPacote([], TOOL_CATALOG, packageValue);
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

    expect(ligarPacote([], TOOL_CATALOG, "atender")).not.toContain(target);
  });

  it("no real package breaks the ceiling alone", () => {


    for (const packageValue of ALL) {
      const connected = ligarPacote([], TOOL_CATALOG, packageValue);
      expect(
        connected.length,
        `pacote "${packageValue}" liga ${connected.length} capacidades e o teto é ${TETO_TOOLS_POR_AGENTE}`,
      ).toBeLessThanOrEqual(TETO_TOOLS_POR_AGENTE);
    }
  });
});

describe("count text — the path that left E2E range", () => {
  it("package with no capabilities at all says this, instead of pretending to be a useful switch", () => {
    expect(textoDaContagem(0, 0)).toBe("No capability available yet for this journey.");
  });

  it("with capabilities, counts how many are connected", () => {
    expect(textoDaContagem(6, 0)).toBe("0 of 6 capabilities enabled");
    expect(textoDaContagem(6, 3)).toBe("3 of 6 capabilities enabled");
  });

  it("with just one, noun and participle are in the singular", () => {
    expect(textoDaContagem(1, 1)).toBe("1 of 1 capability enabled");
    expect(textoDaContagem(1, 0)).toBe("0 of 1 capability enabled");
  });
});
