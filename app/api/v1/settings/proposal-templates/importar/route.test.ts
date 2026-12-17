// app/api/v1/settings/proposal-templates/importar/route.test.ts
// @vitest-environment node
// (Project pragma for multipart routes: all upload tests, including
// contacts/import, products/import, and skills/import, run in node, where
// `formData().get() instanceof File` works. jsdom has two File realms,
// and the route would return 400 "Nenhum arquivo foi enviado".)
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/request-with-size";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
  gerarModeloDoTexto: vi.fn(),
  extractPdfText: vi.fn(),
  getSkillsPool: vi.fn(() => ({})),
  llmEdgeConfigFromEnv: vi.fn(() => ({})),
}));

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));
vi.mock("@/lib/proposals/templates/import", () => ({ generateTemplateFromText: mocks.gerarModeloDoTexto }));
vi.mock("@/lib/ai/rag/extractors/pdf", () => ({
  PdfExtractError: class PdfExtractError extends Error {},
  extractPdfText: mocks.extractPdfText,
}));
vi.mock("@/lib/ai/skills/db", () => ({ getSkillsPool: mocks.getSkillsPool }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  llmEdgeConfigFromEnv: mocks.llmEdgeConfigFromEnv,
}));
const llmErrors = vi.hoisted(() => {
  class LlmBudgetExceededError extends Error {}
  class LlmProviderUnknownError extends Error {}
  class LlmModelNotEnabledError extends Error {}
  return { LlmBudgetExceededError, LlmProviderUnknownError, LlmModelNotEnabledError };
});
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => llmErrors);
vi.mock("@/lib/env", () => ({ env: {} }));

import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";

import { POST } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

function setUpTestWorld(role: keyof typeof ROLE_RANK = "manager") {
  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });
  mocks.requireSupportWrite.mockResolvedValue(null);
}

function uploadedFile(displayName: string, soundType: string, content: string) {
  const file = new File([content], displayName, { type: soundType });
  const form = new FormData();
  form.append("file", file);
  return requestWithSize("http://x", { method: "POST", body: form });
}

const LONG_TEXT = "texto ".repeat(20);

const VALID_TEMPLATE = {
  nome: "Portal imobiliário",
  sections: [{ id: "resumo", title: "Summary", titleEs: null, body: "Texto.", bodyEs: null, required: true, conditional: false }],
  sectionOrder: ["resumo"],
};

describe("POST /api/v1/settings/proposal-templates/importar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpTestWorld();
    mocks.gerarModeloDoTexto.mockResolvedValue(VALID_TEMPLATE);
    mocks.extractPdfText.mockResolvedValue(LONG_TEXT);
  });

  it(".docx → 415 with \"Salvar como\"", async () => {
    const res = await POST(await uploadedFile("proposta.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x") as never);
    expect(res.status).toBe(415);
    const body = JSON.parse(await res.text()) as { error: { message: string } };
    expect(body.error.message).toContain("I can't read Word files directly — in Word use \"Save as\" → PDF and send the PDF.");
    expect(mocks.gerarModeloDoTexto).not.toHaveBeenCalled();
  });

  it(".csv → 415", async () => {
    const res = await POST(await uploadedFile("planilha.csv", "text/csv", "a,b,c") as never);
    expect(res.status).toBe(415);
    expect(mocks.gerarModeloDoTexto).not.toHaveBeenCalled();
  });

  it("6 MB file → 413", async () => {
    const res = await POST(await uploadedFile("proposta.txt", "text/plain", "x".repeat(6 * 1024 * 1024)) as never);
    expect(res.status).toBe(413);
    expect(mocks.gerarModeloDoTexto).not.toHaveBeenCalled();
  });

  it("a PDF for which extractPdfText throws PdfExtractError → 422 with the scanned-PDF message", async () => {
    const { PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    mocks.extractPdfText.mockRejectedValueOnce(new PdfExtractError("sem texto"));
    const res = await POST(await uploadedFile("proposta.pdf", "application/pdf", "%PDF sem texto") as never);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("If it's a scanned PDF, export the original proposal as a PDF with text.");
  });

  it("valid .txt → 200 with modelo and erros: [], and no input text in audit metadata", async () => {
    const res = await POST(await uploadedFile("proposta.txt", "text/plain", LONG_TEXT) as never);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { modelo: unknown; erros: unknown[] } };
    expect(json.data.modelo).toBeTruthy();
    expect(json.data.erros).toEqual([]);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "proposal_template.imported" }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls[0][0])).not.toContain("texto ");
  });

  it("gerarModeloDoTexto throws LlmBudgetExceededError → 200 with disponivel: false", async () => {
    mocks.gerarModeloDoTexto.mockRejectedValueOnce(new LlmBudgetExceededError());
    const res = await POST(await uploadedFile("proposta.txt", "text/plain", LONG_TEXT) as never);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { disponivel: boolean } };
    expect(json.data.disponivel).toBe(false);
  });

  it("agent → 403 and no call to gerarModeloDoTexto", async () => {
    setUpTestWorld("agent");
    const res = await POST(await uploadedFile("proposta.txt", "text/plain", LONG_TEXT) as never);
    expect(res.status).toBe(403);
    expect(mocks.gerarModeloDoTexto).not.toHaveBeenCalled();
  });
});
