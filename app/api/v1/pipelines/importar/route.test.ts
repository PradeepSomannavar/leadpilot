import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
  marca: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: h.marca }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));

import { POST } from "@/app/api/v1/pipelines/importar/route";
import { FORMATO_DO_BLUEPRINT, TETO_DE_ITENS_DO_BLUEPRINT } from "@/lib/templates/blueprint";
import {
  TIPO_FUNIS,
  blueprintDeFunis,
  type EtapaExportavel,
  type FunilExportavel,
} from "@/lib/templates/blueprint-de-funis";

const ORG = "c7d40000-0000-4000-8000-000000000041";
const USER = "c7d40000-0000-4000-8000-000000000042";

type Row = Record<string, unknown>;

function buildDb(initial: { funis?: Row[]; etapas?: Row[] } = {}) {
  const pipelines: Row[] = (initial.funis ?? []).map((row) => ({ ...row }));
  const stages: Row[] = (initial.etapas ?? []).map((row) => ({ ...row }));
  const pipelineInserts: Row[] = [];
  const stageInserts: Row[][] = [];
  const deletes: string[] = [];
  let failStage = false;
  let nextId = 1;

  function query(rows: Row[]) {
    const filters: Array<[string, unknown]> = [];
    const q = {
      select() {
        return q;
      },
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return q;
      },
      order() {
        return q;
      },
      then<T>(resolve: (value: unknown) => T) {
        const matchingRows = rows
          .filter((row) => filters.every(([column, value]) => row[column] === value))
          .sort((a, b) => Number(a.position) - Number(b.position));
        return Promise.resolve({ data: matchingRows, error: null }).then(resolve);
      },
    };
    return q;
  }

  h.from.mockImplementation((table: string) => {
    if (table === "crm_pipelines") {
      return {
        select: () => query(pipelines),
        insert: (row: Row) => {
          const id = `novo-${nextId++}`;
          const newRow = { id, is_archived: false, ...row };
          pipelineInserts.push(row);
          pipelines.push(newRow);
          return {
            select: () => ({
              single: async () => ({ data: { id }, error: null }),
            }),
          };
        },
        delete: () => {
          const filters: Array<[string, unknown]> = [];
          const q = {
            eq(column: string, value: unknown) {
              filters.push([column, value]);
              return q;
            },
            then<T>(resolve: (value: unknown) => T) {
              const target = filters.find(([column]) => column === "id")?.[1];
              deletes.push(String(target));
              for (let i = pipelines.length - 1; i >= 0; i--) {
                if (pipelines[i]!.id === target) pipelines.splice(i, 1);
              }
              // `crm_stages_pipeline_id_fkey` uses ON DELETE CASCADE.
              for (let i = stages.length - 1; i >= 0; i--) {
                if (stages[i]!.pipeline_id === target) stages.splice(i, 1);
              }
              return Promise.resolve({ error: null }).then(resolve);
            },
          };
          return q;
        },
        update: () => {
          throw new Error("o import não pode dar update em funil");
        },
        upsert: () => {
          throw new Error("o import não pode dar upsert em funil");
        },
      };
    }

    if (table === "crm_stages") {
      return {
        select: () => query(stages),
        insert: async (rows: Row[]) => {
          if (failStage) return { error: { message: "falha forjada na etapa" } };
          stageInserts.push(rows);
          stages.push(...rows.map((row) => ({ ...row })));
          return { error: null };
        },
        update: () => {
          throw new Error("o import não pode dar update em etapa");
        },
      };
    }

    throw new Error(`tabela inesperada: ${table}`);
  });

  return {
    funis: pipelines,
    etapas: stages,
    insertsDeFunil: pipelineInserts,
    insertsDeEtapa: stageInserts,
    deletes,
    falharEtapa: () => {
      failStage = true;
    },
  };
}

const EXPORTED_PIPELINE: FunilExportavel[] = [
  { id: "origem-1", name: "Clínica", description: "Fluxo da recepção" },
];
const EXPORTED_STAGES: EtapaExportavel[] = [
  { pipeline_id: "origem-1", name: "New", color: "#22c55e", is_won: false, is_lost: false },
  {
    pipeline_id: "origem-1",
    name: "In progress",
    color: null,
    is_won: false,
    is_lost: false,
  },
  { pipeline_id: "origem-1", name: "Won", color: "#16a34a", is_won: true, is_lost: false },
  { pipeline_id: "origem-1", name: "Lost", color: null, is_won: false, is_lost: true },
];

/** The body comes from EXPORT: a round-trip rather than a hand-built object. */
function exportedFile(): unknown {
  return JSON.parse(
    JSON.stringify(blueprintDeFunis(EXPORTED_PIPELINE, EXPORTED_STAGES, new Date("2026-11-08T12:00:00Z"))),
  );
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/pipelines/importar", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  h.apoio.mockResolvedValue(null);
  h.audit.mockResolvedValue(undefined);
  h.marca.mockResolvedValue({ nome: "Acme CRM" });
});

describe("POST /pipelines/importar", () => {
  it("round-trip: creates a new pipeline with the same stages in the same order", async () => {
    const db = buildDb();

    const res = await POST(request(exportedFile()));

    expect(res.status).toBe(201);
    expect((await res.json()).data).toEqual({ importados: 1, etapas: 4, renomeados: 0, ja_existiam: 0 });

    expect(db.insertsDeFunil).toEqual([
      {
        organization_id: ORG,
        name: "Clínica",
        description: "Fluxo da recepção",
        slug: "clinica",
        position: 1000,
        // Organization without pipelines: the first becomes the default, as in pipeline POST.
        is_default: true,
        // Explicit, not the column default: the file has no archive field.
        is_archived: false,
      },
    ]);

    const stages = db.insertsDeEtapa[0]!;
    expect(stages.map((stage) => stage.name)).toEqual([
      "New",
      "In progress",
      "Won",
      "Lost",
    ]);
    expect(stages.map((stage) => stage.position)).toEqual([1000, 2000, 3000, 4000]);
    expect(stages.map((stage) => stage.slug)).toEqual([
      "novo",
      "em-andamento",
      "ganho",
      "perdido",
    ]);
    expect(stages.map((stage) => stage.color)).toEqual(["#22c55e", null, "#16a34a", null]);
    expect(stages.map((stage) => [stage.is_won, stage.is_lost])).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [false, true],
    ]);
    expect(stages.every((stage) => stage.pipeline_id === "novo-1")).toBe(true);
    expect(stages.every((stage) => stage.organization_id === ORG)).toBe(true);

    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.imported",
        organizationId: ORG,
        resourceType: "crm_pipeline",
        metadata: expect.objectContaining({ total: 1, etapas: 4, renomeados: 0 }),
      }),
    );
  });

  it("an existing name becomes a suffixed COPY without changing the original", async () => {
    const db = buildDb({
      funis: [
        {
          id: "original",
          organization_id: ORG,
          name: "Clínica",
          slug: "clinica",
          description: "Do destino",
          position: 1000,
          is_default: true,
          is_client_pipeline: false,
          is_archived: false,
        },
      ],
      etapas: [
        {
          id: "e1",
          organization_id: ORG,
          pipeline_id: "original",
          name: "Recepção",
          slug: "recepcao",
          position: 1000,
        },
        {
          id: "e2",
          organization_id: ORG,
          pipeline_id: "original",
          name: "Fechamento",
          slug: "fechamento",
          position: 2000,
        },
      ],
    });

    const res = await POST(request(exportedFile()));
    expect(res.status).toBe(201);
    expect((await res.json()).data).toMatchObject({ importados: 1, renomeados: 1 });

    // The ORIGINAL keeps its name, slug, default flag, and two stages.
    const original = db.funis.find((pipeline) => pipeline.id === "original");
    expect(original).toMatchObject({
      name: "Clínica",
      slug: "clinica",
      is_default: true,
      description: "Do destino",
    });
    expect(db.etapas.filter((stage) => stage.pipeline_id === "original")).toHaveLength(2);

    // The COPY is created alongside it with a suffix and its own slug.
    expect(db.insertsDeFunil[0]).toMatchObject({
      name: "Clínica (importado)",
      // Derive the slug from the final NAME rather than taking the original's slug.
      slug: "clinica-importado",
      position: 2000,
      is_default: false,
    });
    expect(db.insertsDeEtapa[0]!.every((stage) => stage.pipeline_id === "novo-1")).toBe(true);
  });

  it("rejects a QUICK REPLIES file by type without writing anything", async () => {
    const db = buildDb();

    const res = await POST(
      request({
        formato: FORMATO_DO_BLUEPRINT,
        versao: 1,
        tipo: "respostas_rapidas",
        gerado_em: "2026-11-08T12:00:00.000Z",
        itens: [{ titulo: "Boas-vindas", corpo: "Olá", atalho: null, mostrar_na_barra: true }],
      }),
    );

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toMatch(/This blueprint isn't for pipelines\./);
    expect(db.insertsDeFunil).toHaveLength(0);
    expect(db.insertsDeEtapa).toHaveLength(0);
    expect(h.audit).not.toHaveBeenCalled();
    // Only a format rejection incurs the branding read.
    expect(h.marca).not.toHaveBeenCalled();
  });

  it("rejects 201 pipelines for item count and states the limit in the message", async () => {
    const db = buildDb();
    const items = Array.from({ length: TETO_DE_ITENS_DO_BLUEPRINT + 1 }, (_, i) => ({
      nome: `Funil ${i}`,
      etapas: [{ nome: "New", cor: null, is_won: false, is_lost: false }],
    }));

    const res = await POST(
      request({
        formato: FORMATO_DO_BLUEPRINT,
        versao: 1,
        tipo: TIPO_FUNIS,
        gerado_em: "2026-11-08T12:00:00.000Z",
        itens: items,
      }),
    );

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.message).toContain(`de 1 a ${TETO_DE_ITENS_DO_BLUEPRINT}`);
    expect(db.insertsDeFunil).toHaveLength(0);
  });

  it("stage creation failure rolls back the new pipeline so no partial import remains", async () => {
    const db = buildDb();
    db.falharEtapa();

    const res = await POST(request(exportedFile()));

    expect(res.status).toBe(500);
    // Users see this message; the database message stays in the log.
    const body = await res.json();
    expect(body.error.message).toBe("I couldn't import the pipelines blueprint. Nothing was applied.");
    expect(JSON.stringify(body)).not.toContain("falha forjada");
    expect(db.deletes).toEqual(["novo-1"]);
    expect(db.funis).toHaveLength(0);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("applying the SAME file twice does not duplicate pipelines or stages", async () => {
    const db = buildDb();

    const first = await POST(request(exportedFile()));
    expect(first.status).toBe(201);

    const second = await POST(request(exportedFile()));
    expect(second.status).toBe(200);
    expect((await second.json()).data).toEqual({
      importados: 0,
      etapas: 0,
      renomeados: 0,
      ja_existiam: 1,
    });
    expect(db.insertsDeFunil).toHaveLength(1);
    expect(db.insertsDeEtapa).toHaveLength(1);
    expect(db.funis.map((pipeline) => pipeline.name)).toEqual(["Clínica"]);
    // Only the first import mutated data; reapplying does not add an audit row.
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("the second import recognizes the `(importado)` copy created by the first", async () => {
    const db = buildDb({
      funis: [
        {
          id: "original",
          organization_id: ORG,
          name: "Clínica",
          slug: "clinica",
          position: 1000,
          is_default: true,
          is_client_pipeline: false,
          is_archived: false,
        },
      ],
      etapas: [
        {
          organization_id: ORG,
          pipeline_id: "original",
          name: "Recepção",
          is_won: false,
          is_lost: false,
          color: null,
          is_archived: false,
          position: 1000,
        },
      ],
    });

    expect((await (await POST(request(exportedFile()))).json()).data).toMatchObject({
      importados: 1,
      renomeados: 1,
    });
    expect((await (await POST(request(exportedFile()))).json()).data).toMatchObject({
      importados: 0,
      ja_existiam: 1,
    });
    expect(db.funis.map((pipeline) => pipeline.name)).toEqual(["Clínica", "Clínica (importado)"]);
  });

  it("external IDs and organization information in the envelope do not reach the write", async () => {
    const db = buildDb();
    const OTHER_ORG = "c7d40000-0000-4000-8000-0000000000ff";
    const file = exportedFile() as { itens: Array<Record<string, unknown>> };
    file.itens = file.itens.map((item) => ({
      ...item,
      id: "funil-da-outra-org",
      organization_id: OTHER_ORG,
      slug: "forjado",
      is_default: true,
      etapas: (item.etapas as Array<Record<string, unknown>>).map((stage) => ({
        ...stage,
        id: "etapa-da-outra-org",
        organization_id: OTHER_ORG,
        pipeline_id: "funil-da-outra-org",
        position: 0.5,
      })),
    }));

    const res = await POST(request(file));

    expect(res.status).toBe(201);
    const pipeline = db.insertsDeFunil[0]!;
    expect(pipeline.organization_id).toBe(ORG);
    expect(pipeline).not.toHaveProperty("id");
    expect(pipeline.slug).toBe("clinica");
    for (const stage of db.insertsDeEtapa[0]!) {
      expect(stage.organization_id).toBe(ORG);
      expect(stage.pipeline_id).toBe("novo-1");
      expect(stage).not.toHaveProperty("id");
    }
    expect(JSON.stringify(db.insertsDeFunil.concat(db.insertsDeEtapa.flat()))).not.toContain(
      OTHER_ORG,
    );
  });

  it("non-JSON body returns 400", async () => {
    const db = buildDb();

    const res = await POST(request("isto não é json"));

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_request");
    expect(db.insertsDeFunil).toHaveLength(0);
  });
});
