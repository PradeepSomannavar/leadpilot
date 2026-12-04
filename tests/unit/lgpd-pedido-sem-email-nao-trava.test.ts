import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as EmailDelivery from "@/lib/lgpd/email-delivery";

type Patch = Record<string, unknown>;
const state = vi.hoisted(() => ({
  updates: [] as Patch[],
  recusarPendingReview: false,
  pedido: {} as Record<string, unknown>,
  semTransporte: true,
  detalhe: null as Record<string, unknown> | null,
  assinados: [] as string[],
}));

vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: async () => ({ valor: "" }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/lgpd/repository", () => ({ findLgpdRequest: async () => state.pedido }));
vi.mock("@/lib/lgpd/export-collector", () => ({
  collectExportData: async () => ({ contact: { email: null } }),
}));
vi.mock("@/lib/lgpd/pdf-renderer", () => ({ renderLgpdPdf: async () => Buffer.from("pdf") }));
vi.mock("@/lib/lgpd/pades-signer", () => ({
  isPadesConfigured: () => false,
  signPdfPades: async (b: Buffer) => ({ signed: b, sha256: "abc", signed_pades: false, warning: "pades_key_missing" }),
}));
vi.mock("@/lib/lgpd/copia-do-titular", () => ({ partesDoArquivoDoTitular: function* () {} }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: async () => ({}) }));
vi.mock("@/lib/legal/perfil-do-pais", () => ({ perfilDaOrganizacao: async () => ({ codigo: "BR" }) }));
vi.mock("@/lib/lgpd/email-delivery", async (original) => {
  const real = await original<typeof EmailDelivery>();
  return {
    ...real,
    sendExportEmail: async () => {
      if (state.semTransporte) throw new real.EmailNotConfigured();
      return { messageId: "m1" };
    },
  };
});
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { idioma: "pt-BR" }, org: { orgId: ORG_OF_SESSION } }),
}));
const ORG_OF_SESSION = vi.hoisted(() => "11111111-1111-4111-8111-111111111111");
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({

      select: () => {
        const q: Record<string, unknown> = {
          eq: () => q,
          or: () => q,
          order: () => q,
          limit: () => q,
          maybeSingle: async () => ({ data: state.detalhe, error: null }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
        };
        return q;
      },
      update: (patch: Patch) => {
        state.updates.push(patch);
        const refusal = state.recusarPendingReview && patch.status === "pending_review";


        const answer = {
          data: [{ id: "reivindicado" }],
          error: refusal
            ? {
                code: "23514",
                message: 'new row for relation "lgpd_requests" violates check constraint',
                details: "Failing row contains (… titular@exemplo.test …)",
              }
            : null,
        };
        const q = {
          eq: () => q,
          neq: () => q,
          or: () => q,
          select: () => q,
          then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok),
        };
        return q;
      },
    }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        createSignedUrl: async (path: string) => {
          state.assinados.push(path);
          return { data: { signedUrl: "https://storage.test/x" }, error: null };
        },
      }),
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { processLgpdExport } from "@/workers/lgpd-export-worker";
import { GET as detalhe } from "@/app/api/v1/lgpd/requests/[id]/route";

const ORG = ORG_OF_SESSION;
const ORDER = "22222222-2222-4222-8222-222222222222";
const APROVADOR = "33333333-3333-4333-8333-333333333333";
const event = {
  id: 1,
  organization_id: ORG,
  entity_id: ORDER,
  payload: { request_id: ORDER, manually_approved: true, approved_by: APROVADOR },
} as unknown as EventRow;

const auditouExported = () =>
  vi.mocked(audit).mock.calls.some(([e]) => (e as { action: string }).action === "lgpd.export_generated");

beforeEach(() => {
  vi.mocked(audit).mockClear();
  vi.mocked(logger.error).mockClear();
  state.updates = [];
  state.recusarPendingReview = false;
  state.semTransporte = true;
  state.pedido = {
    id: ORDER,
    organization_id: ORG,
    status: "received",
    request_type: "data_request",
    attempts: 0,
    contact_id: null,
    external_customer_id: null,
    request_payload: { delivery: { address: "titular@exemplo.test" } },
  };
});

describe("lgpd-export-worker: pending_review outcome is checked", () => {
  it("1. without transport and the bank refuses: does not audit 'exported', returns error and returns the order to the queue", async () => {
    state.recusarPendingReview = true;

    const r = await processLgpdExport(event);

    expect(r.status).toBe("error");
    expect(auditouExported()).toBe(false);
    const last = state.updates[state.updates.length - 1]!;
    expect(last.status).toBe("received");
    expect(String(last.error_message)).toContain("23514");

    expect(last.export_claimed_at).toBeNull();

    expect(JSON.stringify(state.updates)).not.toContain("titular@exemplo.test");
    expect(logger.error).toHaveBeenCalled();
  });

  it("2. control: without transport and the bank accepts, the order is in pending_review and audit", async () => {
    const r = await processLgpdExport(event);

    expect(r).toMatchObject({ status: "ok", detail: "email_not_configured" });
    expect(state.updates.at(-1)).toMatchObject({
      status: "pending_review",
      error_message: "email_not_configured",
      result: { pdf_path: `${ORG}/${ORDER}/report.pdf`, json_path: `${ORG}/${ORDER}/data.json` },
    });
    expect(auditouExported()).toBe(true);
  });

  it("3. holder without address and the bank refuses: same failure closed", async () => {
    state.recusarPendingReview = true;
    state.pedido = { ...state.pedido, request_payload: {} };

    const r = await processLgpdExport(event);

    expect(r.status).toBe("error");
    expect(auditouExported()).toBe(false);
    expect(state.updates.at(-1)?.status).toBe("received");
  });
});

describe("GET /api/v1/lgpd/requests/[id]: pending revision package reaches operator", () => {
  const askDetail = async (status: string, result: Record<string, unknown> = {
    pdf_path: `${ORG}/${ORDER}/report.pdf`,
  }) => {
    state.assinados = [];
    state.detalhe = {
      id: ORDER,
      organization_id: ORG,
      status,
      result,
    };
    const answer = await detalhe({} as never, { params: Promise.resolve({ id: ORDER }) });
    return (await answer.json()) as {
      data: { signed_pdf_url: string | null; signed_json_url: string | null };
    };
  };

  it("4. pending_review with generated PDF returns signed link", async () => {
    const body = await askDetail("pending_review");
    expect(body.data.signed_pdf_url).toBe("https://storage.test/x");
    expect(state.assinados).toEqual([`${ORG}/${ORDER}/report.pdf`]);

    expect(body.data.signed_json_url).toBeNull();
  });

  it("5. control: processing does not gain link", async () => {
    const body = await askDetail("processing");
    expect(body.data.signed_pdf_url).toBeNull();
    expect(body.data.signed_json_url).toBeNull();
    expect(state.assinados).toEqual([]);
  });

  it("6. ⭐ pending_review returns BOTH links: the PDF and the copy it summarizes (#2341)", async () => {
    const body = await askDetail("pending_review", {
      pdf_path: `${ORG}/${ORDER}/report.pdf`,
      json_path: `${ORG}/${ORDER}/data.json`,
    });

    expect(body.data.signed_pdf_url).toBe("https://storage.test/x");
    expect(
      body.data.signed_json_url,
      "o operador é quem entrega à mão, e a tela não lhe dá o arquivo de dados",
    ).toBe("https://storage.test/x");

    expect(state.assinados).toEqual([`${ORG}/${ORDER}/report.pdf`, `${ORG}/${ORDER}/data.json`]);
  });

  it("7. completed also delivers both (the holder who opened the link later)", async () => {
    const body = await askDetail("completed", {
      pdf_path: `${ORG}/${ORDER}/report.pdf`,
      json_path: `${ORG}/${ORDER}/data.json`,
    });
    expect(body.data.signed_pdf_url).toBe("https://storage.test/x");
    expect(body.data.signed_json_url).toBe("https://storage.test/x");
  });
});
