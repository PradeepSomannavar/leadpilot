import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { EXTENSION_CAPABILITIES, EXTENSION_PERMISSIONS } from "@/lib/extensions/capabilities";

const CATALOG_PY = join(__dirname, "..", "..", "experiments", "extensions", "catalog", "catalog.py");
const source = readFileSync(CATALOG_PY, "utf8");


function listPython(name: string): string[] {
  const block = new RegExp(`^${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`, "m").exec(source);
  if (!block) throw new Error(`${name} não encontrada em catalog.py`);
  return [...block[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1] as string);
}

describe("the essay catalog mirrors the host's vocabulary", () => {
  it("the permissions are the same, in the same order", () => {
    expect(listPython("PERMISSOES")).toEqual([...EXTENSION_PERMISSIONS]);
  });

  it("the capabilities are the same, in the same order", () => {
    expect(listPython("CAPACIDADES")).toEqual([...EXTENSION_CAPABILITIES]);
  });

  it("the version of the bench host is what the manifest accepts", () => {
    const declarada = /^HOST_API_ATUAL\s*=\s*(\d+)/m.exec(source)?.[1];
    expect(declarada, "HOST_API_ATUAL ausente em catalog.py").toBeDefined();

    const manifest = readFileSync(
      join(__dirname, "..", "..", "lib", "extensions", "manifest.ts"),
      "utf8",
    );
    const host = /HOST_API_VERSION\s*=\s*(\d+)/.exec(manifest)?.[1];
    expect(declarada).toBe(host);
  });

  it("the bench no longer keeps the fixed value of the contract v1", () => {

    expect(source).not.toContain('!= ["navigation.tasks"]');
    expect(source).not.toContain('!= "tasks.open"');
  });

  it("actually accepts a packet that uses the new port — proof of effect, not proof of", () => {
    const packageValue = {
      format_version: 1,
      profile: "declarative",
      publisher: "laboratorio-local",
      name: "porta-nova",
      version: "1.0.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      permissions: ["navigation.inbox"],
      dependencies: [],
      data: { mode: "none" },
      display: {
        title: { "pt-BR": "Porta nova" },
        summary: { "pt-BR": "Pacote de controle do invariante." },
        category: "service",
        icon: "ListChecks",
      },
      configuration: { density: "comfortable", show_description: true },
      contributions: {
        crm_cards: [
          {
            id: "cartao",
            title: { "pt-BR": "Cartão" },
            description: { "pt-BR": "Descrição do cartão de controle." },
            icon: "ListChecks",
            blocks: [{ heading: { "pt-BR": "Title" }, body: { "pt-BR": "Corpo." } }],
            action: { label: { "pt-BR": "Open" }, capability: "inbox.open" },
          },
        ],
      },
    };
    const file = join(tmpdir(), `pacote-porta-nova-${process.pid}.json`);
    writeFileSync(file, JSON.stringify(packageValue));
    try {


      const script = [
        "import importlib.util, json, sys, pathlib",
        `spec = importlib.util.spec_from_file_location("catalogo", ${JSON.stringify(CATALOG_PY)})`,
        "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)",
        `mod.validate_manifest(json.loads(pathlib.Path(${JSON.stringify(file)}).read_text()))`,
      ].join("\n");
      const output = spawnSync("python3", ["-c", script], { encoding: "utf8" });


      expect(output.error, "python3 indisponível: o caso não mediu nada").toBeUndefined();
      expect(
        output.status,
        `bancada recusou porta nova:\n${output.stdout}\n${output.stderr}`,
      ).toBe(0);
    } finally {
      rmSync(file, { force: true });
    }
  });
});
