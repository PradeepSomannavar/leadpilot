import { describe, expect, it } from "vitest";
import { contarUsoQueBloqueia, versoesQueBloqueiam, type VersaoVinculada } from "./uso";

const row = (
  over: Partial<VersaoVinculada> & {
    publicada?: string | null;
    arquivado?: boolean;
    nome?: string | null;
  },
): VersaoVinculada => ({
  id: over.id ?? "v1",
  credential_id: over.credential_id ?? "c1",
  version_number: over.version_number ?? 1,
  status: over.status ?? "draft",
  ai_agents:
    over.ai_agents === undefined
      ? {
          id: "a1",
          name: over.nome === undefined ? "Support" : over.nome ?? "",
          archived_at: over.arquivado ? "2026-01-01T00:00:00Z" : null,
          published_version_id: over.publicada === undefined ? null : over.publicada,
        }
      : over.ai_agents,
});

describe("contarUsoQueBloqueia", () => {
  it("counts the DRAFT version: it blocks the FK while the old calculation returned 0", () => {
    expect(contarUsoQueBloqueia([row({ id: "v1", status: "draft" })])).toEqual({ c1: 1 });
  });

  it("counts SUPERSEDED versions: they still exist and block deletion", () => {
    expect(contarUsoQueBloqueia([row({ id: "v1", status: "superseded" })])).toEqual({
      c1: 1,
    });
  });

  it("counts the published version", () => {
    expect(
      contarUsoQueBloqueia([row({ id: "v1", status: "published", publicada: "v1" })]),
    ).toEqual({ c1: 1 });
  });

  it("counts ARCHIVED-agent versions: archiving keeps the version and blocking FK", () => {
    expect(contarUsoQueBloqueia([row({ id: "v1", arquivado: true })])).toEqual({ c1: 1 });
  });

  it("sums per credential without inventing keys for unversioned agents", () => {
    const r = contarUsoQueBloqueia([
      row({ id: "v1", credential_id: "c1" }),
      row({ id: "v2", credential_id: "c1" }),
      row({ id: "v3", credential_id: "c2" }),
    ]);
    expect(r).toEqual({ c1: 2, c2: 1 });
    expect(r.c3).toBeUndefined();
  });
});

describe("versoesQueBloqueiam", () => {
  it("names agent and version so the message explains WHERE to go", () => {
    const r = versoesQueBloqueiam([
      row({
        id: "v9",
        credential_id: "c1",
        version_number: 4,
        status: "draft",
        nome: "Triagem",
      }),
    ]);
    expect(r.c1).toEqual([
      { versionId: "v9", versionNumber: 4, status: "draft", agentName: "Triagem" },
    ]);
  });

  it("accepts the join as an array (PostgREST cardinality varies)", () => {
    const r = versoesQueBloqueiam([
      {
        id: "v9",
        credential_id: "c1",
        version_number: 2,
        status: "superseded",
        ai_agents: [{ id: "a1", name: "SDR", archived_at: null, published_version_id: "v1" }],
      },
    ]);
    expect(r.c1?.[0]).toMatchObject({ agentName: "SDR", versionNumber: 2 });
  });

  it("a credential without versions is absent from the map: nothing to list", () => {
    expect(versoesQueBloqueiam([])).toEqual({});
  });
});
