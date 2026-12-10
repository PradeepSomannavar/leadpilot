import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { body as buildPipelineBody } from "@/app/api/v1/pipelines/_pipelines";
import { DELETE, PATCH } from "@/app/api/v1/pipelines/[id]/route";
import { ORG_ID, PIPE, authOk, pipelineRow, makeDb } from "@/tests/helpers/stages-db-double";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ARCHIVED = "55555555-5555-4555-8555-555555555555";

const OCUPANTE = "66666666-6666-4666-8666-666666666666";

const CUSTOMERS = "77777777-7777-4777-8777-777777777777";

function patch(id: string, body: Record<string, unknown>): Promise<Response> {
  return PATCH(
    new NextRequest(`http://localhost/api/v1/pipelines/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id }) },
  );
}


function archive(id: string): Promise<Response> {
  return DELETE(
    new NextRequest(`http://localhost/api/v1/pipelines/${id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id }) },
  );
}

async function message(response: Response): Promise<string> {
  return ((await response.json()) as { error: { message: string } }).error.message;
}

beforeEach(() => {
  vi.mocked(requireRole).mockReset();
  vi.mocked(createClient).mockReset();
  authOk();
});

describe("archived funnel — the way back (#979)", () => {
  it("the answer separates the archived from the living, rather than hiding them", () => {
    const body = buildPipelineBody([
      pipelineRow({ id: PIPE, name: "Sales" }),
      pipelineRow({ id: ARCHIVED, name: "GMN antigo", is_archived: true }),
    ]);



    expect(body.pipelines.map((p) => p.id)).toEqual([PIPE]);
    expect(body.arquivados.map((p) => p.id)).toEqual([ARCHIVED]);
    expect(body.arquivados[0]?.name).toBe("GMN antigo");
  });

  it("PATCH removes the funnel from the file when the request is just this", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: ARCHIVED, name: "GMN antigo", is_archived: true }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await patch(ARCHIVED, { is_archived: false });

    expect(response.status).toBe(200);
    const write = db.escritas.find((e) => e.table === "crm_pipelines");
    expect(write?.patch).toMatchObject({ is_archived: false });
    expect(write?.filtros).toContainEqual(["organization_id", ORG_ID]);
  });

  it("the rest remain rejected: editing a funnel that disappeared from the list follows 409", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: ARCHIVED, name: "GMN antigo", is_archived: true }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await patch(ARCHIVED, { name: "GMN novo" });

    expect(response.status).toBe(409);
    expect(db.escritas.filter((e) => e.table === "crm_pipelines")).toHaveLength(0);
  });

  it("unarchiving together with another change is rejected — the mixed request becomes an edit", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: ARCHIVED, name: "GMN antigo", is_archived: true }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await patch(ARCHIVED, { is_archived: false, name: "GMN novo" });

    expect(response.status).toBe(409);
    expect(db.escritas.filter((e) => e.table === "crm_pipelines")).toHaveLength(0);
  });

  it("removing from the file with the name already occupied by an ASSET is refused with the advice (#2559)", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: OCUPANTE, name: "GMN antigo" }),


        pipelineRow({ id: ARCHIVED, name: " GMN ANTIGO ", is_archived: true }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await patch(ARCHIVED, { is_archived: false });

    expect(response.status).toBe(409);
    const text = await message(response);

    expect(text).toContain("GMN antigo");
    expect(text).toContain("Rename one of the two before you unarchive this pipeline.");
    expect(db.escritas.filter((e) => e.table === "crm_pipelines")).toHaveLength(0);
  });

  it("archiving customer funnel without another marked is declined with advice (#2559)", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: CUSTOMERS, name: "Clients", is_client_pipeline: true }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await archive(CUSTOMERS);

    expect(response.status).toBe(422);
    const text = await message(response);
    expect(text).toContain("«Clients» is the client pipeline");
    expect(text).toContain("Mark ANOTHER pipeline as the client pipeline");

    expect(db.escritas.filter((e) => e.table === "crm_pipelines")).toHaveLength(0);
  });


  it("archiving a funnel without a brand continues recording only is_archived", async () => {
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: PIPE, name: "Sales", is_default: true }),
        pipelineRow({ id: CUSTOMERS, name: "Clients" }),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.client as never);

    const response = await archive(CUSTOMERS);

    expect(response.status).toBe(200);
    const write = db.escritas.find((e) => e.table === "crm_pipelines");
    expect(write?.patch).toEqual({ is_archived: true });
  });
});
