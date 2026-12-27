// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROLE_RANK, type Role } from "@/lib/auth/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "66666666-6666-4666-8666-666666666666";
const LEAD = "22222222-2222-4222-8222-222222222222";
const ATTACHMENT = "88888888-8888-4888-8888-888888888888";
const PATH = `${ORG}/leads/${LEAD}/comprovante/${ATTACHMENT}.pdf`;

interface Result {
  data: unknown;
  error: { message: string } | null;
}

const h = vi.hoisted(() => {
  const db: Record<string, Record<string, unknown>[]> = {};
  const upload = vi.fn();
  const remove = vi.fn();
  const sign = vi.fn();
  const audit = vi.fn();

  function query(table: string) {
    const filters: ((l: Record<string, unknown>) => boolean)[] = [];
    const execute = (): Result => ({
      data: (db[table] ?? []).filter((l) => filters.every((f) => f(l))),
      error: null,
    });
    const first = async (): Promise<Result> => {
      const r = execute();
      const rows = r.data as Record<string, unknown>[];
      return { data: rows[0] ?? null, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (column: string, value: unknown) => {
        filters.push((l) => l[column] === value);
        return b;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((l) => values.includes(l[column]));
        return b;
      },
      maybeSingle: first,
      single: first,
      then: (ok: (r: Result) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve(execute()).then(ok, failure),
    };
    return b;
  }

  return { db, consulta: query, upload, remove, assinar: sign, audit };
});

let sessionRole: Role = "viewer";

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async (minimum: Role) => {
    if (ROLE_RANK[sessionRole] < ROLE_RANK[minimum]) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      };
    }
    return {
      ok: true,
      user: { id: "55555555-5555-4555-8555-555555555555", idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: sessionRole },
    };
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.consulta }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: h.consulta,
    storage: { from: () => ({ upload: h.upload, remove: h.remove, createSignedUrl: h.assinar }) },
  }),
}));

import { DELETE, GET, POST } from "@/app/api/v1/leads/[id]/attachments/route";
import { GET as GET_MIDIA } from "@/app/api/v1/leads/[id]/attachments/[attachmentId]/media/route";

const ctx = { params: Promise.resolve({ id: LEAD }) };
const mediaContext = { params: Promise.resolve({ id: LEAD, attachmentId: ATTACHMENT }) };

const request = (metodo: string) =>
  new NextRequest(`http://localhost/api/v1/leads/${LEAD}/attachments`, { method: metodo });

beforeEach(() => {
  sessionRole = "viewer";
  for (const k of Object.keys(h.db)) delete h.db[k];
  h.db.crm_leads = [{ id: LEAD, organization_id: ORG, pipeline_id: PIPELINE }];
  h.db.crm_pipelines = [
    {
      id: PIPELINE,
      organization_id: ORG,
      settings: {
        fields: [
          { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [STAGE] } },
        ],
      },
    },
  ];
  h.db.crm_lead_attachments = [
    {
      id: ATTACHMENT,
      organization_id: ORG,
      lead_id: LEAD,
      field_key: "comprovante",
      file_name: "contrato.pdf",
      file_size: 1024,
      mime_type: "application/pdf",
      storage_path: PATH,
      created_at: "2026-10-24T10:00:00Z",
    },
  ];
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.assinar
    .mockReset()
    .mockResolvedValue({ data: { signedUrl: "https://storage.local/assinado" }, error: null });
  h.audit.mockReset().mockResolvedValue(undefined);
});

describe("deal attachments — whoever only reads (viewer) reads (#3431)", () => {
  it("viewer receives the attachment LIST — the attachment that exists shows up, not '0 files'", async () => {
    const res = await GET(request("GET"), ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { files?: { id: string; name: string }[] } };
    expect(body.data?.files).toHaveLength(1);
    expect(body.data?.files?.[0]).toMatchObject({ id: ATTACHMENT, name: "contrato.pdf" });
  });

  it("viewer OPENS the attachment media — 302 to the signed link", async () => {
    const res = await GET_MIDIA(request("GET"), mediaContext);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://storage.local/assinado");
    expect(h.assinar).toHaveBeenCalledTimes(1);
  });

  it("CONTROL: viewer does NOT upload a file — the POST still requires agent", async () => {
    const res = await POST(request("POST"), ctx);

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("forbidden_role");
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("CONTROL: viewer does NOT delete — the DELETE still requires agent", async () => {
    const res = await DELETE(request("DELETE"), ctx);

    expect(res.status).toBe(403);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.db.crm_lead_attachments).toHaveLength(1);
  });

  it("CONTROL: agent keeps reading the list", async () => {
    sessionRole = "agent";

    const res = await GET(request("GET"), ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { files?: unknown[] } };
    expect(body.data?.files).toHaveLength(1);
  });
});
