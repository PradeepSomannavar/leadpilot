import { describe, expect, it } from "vitest";

import { checkCompatibility, parseManifest } from "@/lib/extensions/manifest";
import { readablePorts } from "@/lib/extensions/entry-points-readable";


function packageOfData() {
  return {
    format_version: 1,
    profile: "data",
    publisher: "clinica",
    name: "odontograma",
    version: "1.0.0",
    license: "MIT",
    host_api: { min: 2, max: 2 },
    permissions: ["dados.proprios"],
    dependencies: [],
    data: {
      mode: "declarado",
      objetos: [
        {
          slug: "marcacao",
          rotulo: { "pt-BR": "Marcação" },
          campos: [
            { slug: "dente", tipo: "inteiro", obrigatorio: true },
            { slug: "condicao", tipo: "texto", obrigatorio: true },
          ],
          refs: [{ slug: "paciente", entidade: "contato", obrigatorio: true, ao_apagar: "cascata" }],
        },
      ],
    },
    display: {
      title: { "pt-BR": "Odontograma" },
      summary: { "pt-BR": "Dente a dente" },
      category: "productivity",
      icon: "ListChecks",
    },
    configuration: {},
    contributions: {},
  };
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe("the HTTP path accepts the data packet that the bank accepts", () => {
  it("the service's parser parses a `data` packet instead of refusing it", () => {
    const packageValue = packageOfData();
    expect(() => parseManifest(bytes(packageValue))).not.toThrow();
    expect(parseManifest(bytes(packageValue)).profile).toBe("data");
  });

  it("the compatibility check does not reject the `data` profile nor the granting of its own data", () => {
    const result = checkCompatibility({
      format_version: 1,
      profile: "data",
      host_api: { min: 2, max: 2 },
      dependencies: [],
      permissions: ["dados.proprios"],
    } as Parameters<typeof checkCompatibility>[0]);
    expect(result).toMatchObject({ compatible: true });
  });

  it("unknown profile remains rejected: the list is closed, not a free pass", () => {
    const result = checkCompatibility({
      format_version: 1,
      profile: "codigo",
      host_api: { min: 2, max: 2 },
      dependencies: [],
      permissions: ["dados.proprios"],
    } as unknown as Parameters<typeof checkCompatibility>[0]);
    expect(result).toMatchObject({ compatible: false });
  });

  it("the declarative profile does not get any slack: `data` outside of `{mode:none}` is rejected", () => {
    const declarative = {
      ...packageOfData(),
      profile: "declarative",
      permissions: ["navigation.tasks"],
      contributions: {
        crm_cards: [
          {
            id: "primeiro",
            title: { "pt-BR": "Começar" },
            description: { "pt-BR": "Passo inicial" },
            icon: "ListChecks",
            blocks: [{ heading: { "pt-BR": "Action" }, body: { "pt-BR": "Crie sua tarefa" } }],
            action: { label: { "pt-BR": "Abrir tarefas" }, capability: "tasks.open" },
          },
        ],
      },
    };
    expect(() => parseManifest(bytes(declarative))).toThrow();
  });
});

describe("the consent screen says that the module SAVES information", () => {
  it("granting own data appears as saving, not as opening", () => {
    const phrase = readablePorts(["dados.proprios"]);
    expect(phrase).toMatch(/Stores its own records in this installation; doesn't read your data\./i);
    expect(phrase).not.toMatch(/^Abre/);
  });

  it("with navigation port AND data, the phrase says both", () => {
    const phrase = readablePorts(["navigation.inbox", "dados.proprios"]);
    expect(phrase).toMatch(/Conversations/);
    expect(phrase).toMatch(/Opens Conversations and stores its own records in this installation; doesn't read your data\./i);
  });

  it("navigation only continues with the usual phrase, without mentioning saving", () => {
    const phrase = readablePorts(["navigation.inbox"]);
    expect(phrase).toBe("Opens Conversations; doesn't read your data.");
  });
});
