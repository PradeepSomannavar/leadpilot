// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
interface Result {
  data: unknown;
  error: { message: string } | null;
}
interface Query {
  select: (columns?: string) => Query;
  order: (...args: unknown[]) => Query;
  limit: (n: number) => Query;
  not: (...args: unknown[]) => Query;
  eq: (column: string, value: unknown) => Query;
  in: (column: string, values: unknown[]) => Query;
  insert: (row: Row) => Query;
  upsert: (row: Row, options?: unknown) => Query;
  delete: () => Query;
  maybeSingle: () => Promise<Result>;
  single: () => Promise<Result>;
  then: (ok: (r: Result) => unknown, failure?: (e: unknown) => unknown) => Promise<unknown>;
}

const h = vi.hoisted(() => {
  const db: Record<string, Row[]> = {};
  const deletes: { tabela: string; filtros: string[] }[] = [];

  function query(table: string): Query {
    const filters: ((l: Row) => boolean)[] = [];
    const names: string[] = [];
    let op: "select" | "insert" | "upsert" | "delete" = "select";
    let newValue: Row | null = null;
    const rows = () => (db[table] ?? []).filter((l) => filters.every((f) => f(l)));
    const executes = (): Result => {
      if ((op === "insert" || op === "upsert") && newValue) {
        const l = { created_at: "2026-10-22T00:00:00Z", ...newValue };
        (db[table] ??= []).push(l);
        return { data: l, error: null };
      }
      if (op === "delete") {
        deletes.push({ tabela: table, filtros: [...names] });
        const out = new Set(rows());
        db[table] = (db[table] ?? []).filter((l) => !out.has(l));
        return { data: null, error: null };
      }
      return { data: rows(), error: null };
    };
    const first = async (): Promise<Result> => {
      const r = executes();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
    };
    const b: Query = {
      select: () => b,
      order: () => b,
      limit: () => b,
      not: () => b,
      eq: (column, value) => {
        names.push(column);
        filters.push((l) => l[column] === value);
        return b;
      },
      in: (column, values) => {
        names.push(column);
        filters.push((l) => values.includes(l[column]));
        return b;
      },
      insert: (row) => {
        op = "insert";
        newValue = row;
        return b;
      },
      upsert: (row) => {
        op = "upsert";
        newValue = row;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      maybeSingle: first,
      single: first,
      then: (ok, failure) => Promise.resolve(executes()).then(ok, failure),
    };
    return b;
  }

  return {
    db,
    deletes,
    consulta: query,
    upload: vi.fn(),
    remove: vi.fn(),
    assinar: vi.fn(),
    audit: vi.fn(),
    rpc: vi.fn(),
    org: "11111111-1111-4111-8111-111111111111",
  };
});

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    org: { orgId: h.org },
    user: { id: "55555555-5555-4555-8555-555555555555", idioma: "pt-BR" },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.consulta }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: h.consulta,
    rpc: h.rpc,
    storage: { from: () => ({ upload: h.upload, remove: h.remove, createSignedUrl: h.assinar }) },
  }),
}));

import { DELETE, POST } from "@/app/api/v1/leads/[id]/attachments/route";
import { GET as GET_MIDIA } from "@/app/api/v1/leads/[id]/attachments/[attachmentId]/media/route";
import { cascadeRedactContact } from "@/lib/lgpd/redact-cascade";
import { fieldsWithAttachment, validateRequiredFields } from "@/lib/leads/campos-exigidos";

const ORG = h.org;
const OTHER = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const PIPELINE_OTHER = "44444444-4444-4444-8444-000000000002";
const STAGE = "66666666-6666-4666-8666-666666666666";
const CONTACT = "77777777-7777-4777-8777-777777777777";
const LEAD = "22222222-2222-4222-8222-222222222222";
const LEAD_OTHER = "22222222-2222-4222-8222-000000000002";
const ATTACHMENT = "88888888-8888-4888-8888-888888888888";
const ATTACHMENT_OTHER = "88888888-8888-4888-8888-000000000002";
const PATH = `${ORG}/leads/${LEAD}/comprovante/${ATTACHMENT}.pdf`;
const PATH_OTHER = `${OTHER}/leads/${LEAD_OTHER}/comprovante/${ATTACHMENT_OTHER}.pdf`;

const ATTACHMENT_OUT = "88888888-8888-4888-8888-000000000003";

const LEAD_INVISIBLE = "22222222-2222-4222-8222-000000000003";
const ATTACHMENT_INVISIBLE = "88888888-8888-4888-8888-000000000004";

const FIELDS = [
  { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [STAGE] } },
  { key: "obs", label: "Note", type: "text" },
];

function attachment(id: string, org: string, lead: string, path: string): Row {
  return {
    id,
    organization_id: org,
    lead_id: lead,
    field_key: "comprovante",
    file_name: "comprovante.pdf",
    file_size: 4,
    mime_type: "application/pdf",
    storage_path: path,
    created_at: "2026-10-21T00:00:00Z",
  };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function postFile(lead: string, fieldKey: string): Promise<NextRequest> {
  const form = new FormData();
  form.append("field_key", fieldKey);
  form.append("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "voucher.pdf", { type: "application/pdf" }));
  return pedidoComTamanho(`http://localhost/api/v1/leads/${lead}/attachments`, { method: "POST", body: form });
}

function deleteAttachment(lead: string, attachmentId: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${lead}/attachments`, {
    method: "DELETE",
    body: JSON.stringify({ field_key: "comprovante", attachment_id: attachmentId }),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  for (const k of Object.keys(h.db)) delete h.db[k];
  h.deletes.length = 0;
  h.db.crm_pipelines = [
    { id: PIPELINE, organization_id: ORG, settings: { fields: FIELDS } },
    { id: PIPELINE_OTHER, organization_id: OTHER, settings: { fields: FIELDS } },
  ];
  h.db.crm_leads = [
    { id: LEAD, organization_id: ORG, pipeline_id: PIPELINE, contact_id: CONTACT },
    { id: LEAD_OTHER, organization_id: OTHER, pipeline_id: PIPELINE_OTHER, contact_id: CONTACT },
  ];
  h.db.crm_lead_attachments = [
    attachment(ATTACHMENT, ORG, LEAD, PATH),
    attachment(ATTACHMENT_OTHER, OTHER, LEAD_OTHER, PATH_OTHER),
  ];
  h.db.contacts = [{ id: CONTACT, organization_id: ORG, avatar_storage_path: null }];
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.assinar.mockReset().mockResolvedValue({ data: { signedUrl: "https://storage.local/assinado" }, error: null });
  h.audit.mockReset().mockResolvedValue(undefined);
  h.rpc.mockReset().mockResolvedValue({ data: { already_anonymized: false, counts: {}, media_paths: [] }, error: null });
});

describe("GET from attachment media", () => {
  it("attachment from ANOTHER organization: 404 and no link is signed", async () => {
    const response = await GET_MIDIA(new NextRequest("http://localhost/x"), {
      params: Promise.resolve({ id: LEAD_OTHER, attachmentId: ATTACHMENT_OTHER }),
    });
    expect(response.status).toBe(404);
    expect(h.assinar).not.toHaveBeenCalled();
  });

  it("path outside business prefix: 404 and no links are signed", async () => {
    h.db.crm_lead_attachments?.push(attachment(ATTACHMENT_OUT, ORG, LEAD, PATH_OTHER));
    const response = await GET_MIDIA(new NextRequest("http://localhost/x"), {
      params: Promise.resolve({ id: LEAD, attachmentId: ATTACHMENT_OUT }),
    });
    expect(response.status).toBe(404);
    expect(h.assinar).not.toHaveBeenCalled();
  });

  it("organization's own attachment: 302 for short link, no cache", async () => {
    const response = await GET_MIDIA(new NextRequest("http://localhost/x"), {
      params: Promise.resolve({ id: LEAD, attachmentId: ATTACHMENT }),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://storage.local/assinado");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(h.assinar).toHaveBeenCalledWith(PATH, 60);
  });
});

describe("POST the attachment", () => {
  it("key outside the funnel ruler (`../`) is refused before touching the Storage", async () => {
    const response = await POST(await postFile(LEAD, "../../outra"), ctx(LEAD));
    expect(response.status).toBe(422);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("field that is not `file` in the deal funnel is declined", async () => {
    const response = await POST(await postFile(LEAD, "obs"), ctx(LEAD));
    expect(response.status).toBe(422);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("business from ANOTHER organization: 404 and nothing goes up", async () => {
    const response = await POST(await postFile(LEAD_OTHER, "comprovante"), ctx(LEAD_OTHER));
    expect(response.status).toBe(404);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("Valid upload goes up to the organization's prefix and records its line", async () => {
    const response = await POST(await postFile(LEAD, "comprovante"), ctx(LEAD));
    expect(response.status).toBe(201);
    const path = h.upload.mock.calls[0]?.[0] as string;
    expect(path.startsWith(`${ORG}/leads/${LEAD}/comprovante/`)).toBe(true);
    const newValue = h.db.crm_lead_attachments?.find((l) => l.storage_path === path);
    expect(newValue).toMatchObject({ organization_id: ORG, lead_id: LEAD, field_key: "comprovante" });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "lead.attachment_uploaded" }));
  });
});

describe("DELETE the attachment", () => {
  it("attachment from ANOTHER organization: 404, the line remains and nothing leaves Storage", async () => {
    const response = await DELETE(deleteAttachment(LEAD_OTHER, ATTACHMENT_OTHER), ctx(LEAD_OTHER));
    expect(response.status).toBe(404);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.db.crm_lead_attachments?.some((l) => l.id === ATTACHMENT_OTHER)).toBe(true);
  });

  it("path outside the business prefix: 404, nothing leaves Storage and the line remains", async () => {
    h.db.crm_lead_attachments?.push(attachment(ATTACHMENT_OUT, ORG, LEAD, PATH_OTHER));
    const response = await DELETE(deleteAttachment(LEAD, ATTACHMENT_OUT), ctx(LEAD));
    expect(response.status).toBe(404);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.db.crm_lead_attachments?.some((l) => l.id === ATTACHMENT_OUT)).toBe(true);
  });

  it("thing that the user doesn't see: 404, nothing leaves Storage and the line remains", async () => {
    const path = `${ORG}/leads/${LEAD_INVISIBLE}/comprovante/${ATTACHMENT_INVISIBLE}.pdf`;
    h.db.crm_lead_attachments?.push(attachment(ATTACHMENT_INVISIBLE, ORG, LEAD_INVISIBLE, path));
    const response = await DELETE(deleteAttachment(LEAD_INVISIBLE, ATTACHMENT_INVISIBLE), ctx(LEAD_INVISIBLE));
    expect(response.status).toBe(404);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.db.crm_lead_attachments?.some((l) => l.id === ATTACHMENT_INVISIBLE)).toBe(true);
  });

  it("attachment of the organization itself: leaves Storage and the table", async () => {
    const response = await DELETE(deleteAttachment(LEAD, ATTACHMENT), ctx(LEAD));
    expect(response.status).toBe(200);
    expect(h.remove).toHaveBeenCalledWith([PATH]);
    expect(h.db.crm_lead_attachments?.some((l) => l.id === ATTACHMENT)).toBe(false);
  });
});

describe("anonymization cascade (LGPD)", () => {
  it("queues the holder's business file and deletes the line — and only his", async () => {


    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: "pedido-1" });

    expect(h.db.storage_redaction_queue).toEqual([
      expect.objectContaining({ organization_id: ORG, bucket: "internal-media", object_path: PATH }),
    ]);
    expect(h.db.crm_lead_attachments?.map((l) => l.id)).toEqual([ATTACHMENT_OTHER]);
    expect(h.deletes).toContainEqual({ tabela: "crm_lead_attachments", filtros: ["organization_id", "lead_id"] });
  });

  it("path outside business prefix does not go to removal queue", async () => {
    h.db.crm_lead_attachments?.push(attachment(ATTACHMENT_OUT, ORG, LEAD, PATH_OTHER));
    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: "pedido-2" });


    expect(h.db.storage_redaction_queue).toEqual([
      expect.objectContaining({ organization_id: ORG, bucket: "internal-media", object_path: PATH }),
    ]);
    expect(h.db.crm_lead_attachments?.map((l) => l.id)).toEqual([ATTACHMENT_OTHER]);
  });
});

describe("step ruler — file field counts table, not `custom_fields`", () => {
  const settings = { fields: FIELDS };
  const destination = { stageId: STAGE, desfecho: null };

  it("a forged list in `custom_fields` does not pass the ruler", () => {
    const verdict = validateRequiredFields({
      lead: { custom_fields: { comprovante: [{ id: "x", name: "falso.pdf" }] } },
      settingsDoFunil: settings,
      destino: destination,
    });
    expect(verdict.faltando.map((f) => f.chave)).toEqual(["comprovante"]);
  });

  it("the attachment in the table passes the ruler", async () => {
    const supabase = { from: h.consulta } as unknown as Parameters<typeof fieldsWithAttachment>[0];
    const withAttachment = await fieldsWithAttachment(supabase, settings, ORG, LEAD);
    expect([...withAttachment]).toEqual(["comprovante"]);
    expect(
      validateRequiredFields({ lead: { custom_fields: {} }, settingsDoFunil: settings, destino: destination, camposComAnexo: withAttachment })
        .faltando,
    ).toEqual([]);
  });

  it("business attachment from ANOTHER organization does not count", async () => {
    const supabase = { from: h.consulta } as unknown as Parameters<typeof fieldsWithAttachment>[0];
    expect([...(await fieldsWithAttachment(supabase, settings, ORG, LEAD_OTHER))]).toEqual([]);
  });
});
