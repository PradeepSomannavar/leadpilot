import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  MOTIVO_API_INCOMPATIVEL,
  MOTIVO_PACOTE_ILEGIVEL,
  lerManifestoAdmitido,
  montarAnterior,
  montarInstalada,
} from "./instalada";

const INSTALLATION = "00000000-0000-4000-8000-000000000031";
const ARTIFACT = "00000000-0000-4000-8000-000000000032";
const CATALOG = "00000000-0000-4000-8000-000000000033";

const manifestLocal = {
  format_version: 1,
  profile: "declarative",
  publisher: "acme",
  name: "tarefas-praticas",
  version: "1.2.3",
  license: "MIT",
  host_api: { min: 1, max: 2 },
  permissions: ["navigation.tasks"],
  dependencies: [],
  data: { mode: "none" },
  display: {
    title: { "pt-BR": "Tarefas práticas" },
    summary: { "pt-BR": "Orientações para organizar o trabalho." },
    category: "productivity",
    icon: "ListChecks",
  },
  configuration: { density: "comfortable", show_description: true },
  contributions: {
    crm_cards: [
      {
        id: "primeiros-passos",
        title: { "pt-BR": "Primeiros passos" },
        description: { "pt-BR": "Abra a lista de tarefas." },
        icon: "BookOpen",
        blocks: [{ heading: { "pt-BR": "Comece" }, body: { "pt-BR": "Revise as tarefas abertas." } }],
        action: { label: { "pt-BR": "Abrir tarefas" }, capability: "tasks.open" },
      },
    ],
  },
};

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function artifactLocal(documentLocal = JSON.stringify(manifestLocal), hashOf = documentLocal) {
  return {
    id: ARTIFACT,
    sha256: sha(hashOf),
    byte_length: Buffer.byteLength(hashOf),
    manifest: { version: "1.2.3" },
    document: documentLocal,
  };
}
const item = {
  id: INSTALLATION,
  catalog_id: CATALOG,
  artifact_id: ARTIFACT,
  publisher: "acme",
  name: "tarefas-praticas",
  version: "1.2.3",
  revision: 2,
  removed_at: null,
};
const catalogLocal = { id: CATALOG, origin: "https://catalogo.example" };
const active = {
  enabled: true,
  revision: 3,
  configuration: { density: "compact" as const, show_description: false },
  deactivated_by_removal_at: null,
};

describe("montarInstalada", () => {
  it("readable packages produce views matching manifest display", () => {
    const view = montarInstalada({ item, artifact: artifactLocal(), catalog: catalogLocal, binding: active });
    expect(view.compatible).toBe(true);
    expect(view.compatibility_reason).toBeNull();
    expect(view.display.title).toEqual({ "pt-BR": "Tarefas práticas" });
    expect(view).toMatchObject({
      enabled: true,
      revision: 3,
      installation_revision: 2,
      catalog_id: CATALOG,
      origin: "https://catalogo.example",
    });
  });

  it("removed installations never offer undo, even with a previous version", () => {
    const previousLocal = montarAnterior(artifactLocal(), item, []);
    const removed = { ...item, removed_at: "2026-09-16T10:00:00.000Z" };
    expect(montarInstalada({ item, artifact: artifactLocal(), catalog: catalogLocal, binding: active, previous: previousLocal }).previous).toEqual(previousLocal);
    expect(
      montarInstalada({ item: removed, artifact: artifactLocal(), catalog: catalogLocal, binding: active, previous: previousLocal }),
    ).toMatchObject({ previous: null, removed_at: removed.removed_at });
  });

  it("recorded-hash mismatch becomes incompatible without crashing the list", () => {
    const tampered = artifactLocal(JSON.stringify({ ...manifestLocal, version: "9.9.9" }), JSON.stringify(manifestLocal));
    const view = montarInstalada({ item, artifact: tampered, catalog: catalogLocal, binding: active });
    expect(view.compatible).toBe(false);
    expect(view.compatibility_reason).toBe(MOTIVO_PACOTE_ILEGIVEL);
    expect(view.display.title).toEqual({ "pt-BR": "acme/tarefas-praticas" });
  });

  it("intact packages unsupported by this version become incompatible without throwing", () => {
    const documentLocal2 = JSON.stringify({ ...manifestLocal, profile: "executable" });
    const view = montarInstalada({ item, artifact: artifactLocal(documentLocal2), catalog: catalogLocal, binding: active });
    expect(view.compatible).toBe(false);
    expect(view.compatibility_reason).toBe(MOTIVO_PACOTE_ILEGIVEL);
  });

  it("missing artifacts remain linked and incompatible, allowing deactivation", () => {
    const view = montarInstalada({ item, artifact: undefined, catalog: undefined, binding: active });
    expect(view).toMatchObject({ compatible: false, enabled: true, revision: 3, origin: "" });
    expect(view.configuration).toEqual(active.configuration);
  });
});

describe("lerManifestoAdmitido", () => {
  it("returns reasons instead of throwing", () => {
    expect(lerManifestoAdmitido(artifactLocal()).ok).toBe(true);
    const tamperedLocal = artifactLocal("{}", JSON.stringify(manifestLocal));
    expect(lerManifestoAdmitido(tamperedLocal)).toEqual({ ok: false, code: "extension_storage_failed" });
  });
});

describe("montarAnterior", () => {
  const input = (sha256: string, version = "1.2.3") => ({
    publisher: "acme",
    name: "tarefas-praticas",
    version,
    license: "MIT",
    host_api: { min: 1, max: 2 },
    display: manifestLocal.display,
    permissions: ["navigation.tasks"],
    sha256,
    byte_length: 1,
  }) as unknown as Parameters<typeof montarAnterior>[2][number];

  it("reports version, compatibility and whether IDENTICAL bytes remain cataloged", () => {
    const previousLocal2 = artifactLocal();
    expect(montarAnterior(previousLocal2, item, [input(previousLocal2.sha256)])).toEqual({
      version: "1.2.3",
      compatible: true,
      compatibility_reason: null,
      in_catalog: true,
    });
    expect(montarAnterior(previousLocal2, item, [input("f".repeat(64))]).in_catalog).toBe(false);
    expect(montarAnterior(previousLocal2, item, [input(previousLocal2.sha256, "1.2.4")]).in_catalog).toBe(false);
  });

  it("unreadable or cross-API previous versions retain version and reason without throwing", () => {
    const unreadable = artifactLocal(JSON.stringify({ ...manifestLocal, profile: "executable" }));
    expect(montarAnterior(unreadable, item, [])).toMatchObject({
      version: "1.2.3",
      compatible: false,
      compatibility_reason: MOTIVO_PACOTE_ILEGIVEL,
    });
    const otherApi = artifactLocal(JSON.stringify({ ...manifestLocal, host_api: { min: 3, max: 3 } }));
    expect(montarAnterior(otherApi, item, [])).toMatchObject({
      version: "1.2.3",
      compatible: false,
      compatibility_reason: MOTIVO_API_INCOMPATIVEL,
    });
    expect(montarAnterior(undefined, item, [])).toMatchObject({ version: "", compatible: false, in_catalog: false });
  });
});
