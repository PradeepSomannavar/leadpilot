import { describe, expect, it } from "vitest";

import { chooseDisplayVersions } from "@/lib/ai/agents/screen-versions";

const v = (version_number: number, status: string) => ({
  id: `v${version_number}`,
  version_number,
  status,
});

describe("which version does the agent editor open", () => {
  it("opens the current draft when it is newer than published", () => {
    const r = chooseDisplayVersions([v(7, "published"), v(8, "draft"), v(6, "superseded")]);
    expect(r.draft?.id).toBe("v8");
    expect(r.base?.id).toBe("v8");
    expect(r.draftObsoleto).toBeNull();
  });

  it("IGNORE the draft before the one published — it was surpassed by it", () => {

    const r = chooseDisplayVersions([v(6, "draft"), v(7, "published"), v(5, "superseded")]);
    expect(r.base?.id, "a tela abriu o rascunho velho por cima da publicada").toBe("v7");
    expect(r.draft, "o rascunho obsoleto não pode ser oferecido para publicar").toBeNull();
    expect(r.draftObsoleto?.id, "e não pode sumir sem explicação").toBe("v6");
  });

  it("opens the published one when there is no draft", () => {
    const r = chooseDisplayVersions([v(3, "published"), v(2, "superseded")]);
    expect(r.base?.id).toBe("v3");
    expect(r.draft).toBeNull();
  });

  it("PAUSED agent opens the latest version, not the default text", () => {
    const r = chooseDisplayVersions([v(5, "superseded"), v(4, "superseded")]);
    expect(r.base?.id, "o prompt sumiria num agente pausado").toBe("v5");
    expect(r.draft).toBeNull();
    expect(r.published).toBeNull();
  });

  it("agent without any version has nowhere to start — then the default is the truth", () => {
    const r = chooseDisplayVersions([]);
    expect(r.base).toBeNull();
    expect(r.draft).toBeNull();
    expect(r.published).toBeNull();
  });

  it("between two drafts, the newest", () => {
    const r = chooseDisplayVersions([v(9, "draft"), v(10, "draft"), v(8, "published")]);
    expect(r.draft?.id).toBe("v10");
  });
});

describe("who is the published version: the POINTER, not the label", () => {
  it("ignore label when pointer is empty", () => {
    const r = chooseDisplayVersions([v(1, "published")], null);
    expect(r.published, "a tela diria 'no ar' um agente que o runtime não atende").toBeNull();
    expect(r.base?.id, "mesmo assim o editor abre a última versão").toBe("v1");
  });

  it("follows the pointer even if the label points to another", () => {
    const r = chooseDisplayVersions([v(2, "superseded"), v(3, "published")], "v2");
    expect(r.published?.id).toBe("v2");
  });

  it("without the pointer informed, it maintains the old behavior", () => {

    const r = chooseDisplayVersions([v(4, "published")]);
    expect(r.published?.id).toBe("v4");
  });
});
