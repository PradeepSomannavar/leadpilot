// app/api/v1/settings/proposal-templates/importar/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/body-with-cap";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { env } from "@/lib/env";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { LlmBudgetExceededError, LlmModelNotEnabledError, LlmProviderUnknownError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { PdfExtractError, extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { extractMarkdownText } from "@/lib/ai/rag/extractors/markdown";
import { resolveExtension } from "@/lib/ai/rag/ingest/document";
import { translate } from "@/lib/i18n/dicionario";
import { generateTemplateFromText } from "@/lib/proposals/templates/import";
import { validateTemplate } from "@/lib/proposals/templates/validate-template";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
const MAX_SIZE = 5 * 1024 * 1024;

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);

  // Allow an extra 64 KB for the multipart envelope; the file size is checked below.
  const body = await readSizeLimitedBody(req, MAX_SIZE + 64 * 1024, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file is over 5 MB."),
  });
  if (!body.ok) return body.response;

  let form: FormData;
  try {
    form = await body.corpo.formData();
  } catch {
    return fail("invalid_request", t("Failed to process the file upload."), 400, { requestId });
  }
  const uploadedFile = form.get("file");
  if (!(uploadedFile instanceof File)) return fail("invalid_request", t("No file was sent."), 400, { requestId });
  if (uploadedFile.size > MAX_SIZE) return fail("payload_too_large", t("The file is over 5 MB."), 413, { requestId });

  const rawExtension = uploadedFile.name.split(".").pop()?.toLowerCase() ?? "";
  if (rawExtension === "docx" || rawExtension === "doc") {
    return fail("unsupported_media_type", t("I can't read Word files directly — in Word use \"Save as\" → PDF and send the PDF."), 415, { requestId });
  }
  const extension = resolveExtension(uploadedFile.name, uploadedFile.type);
  if (extension !== "pdf" && extension !== "md" && extension !== "txt") {
    return fail("unsupported_media_type", t("Send the proposal as PDF, Markdown (.md) or text (.txt)."), 415, { requestId });
  }

  const buffer = Buffer.from(await uploadedFile.arrayBuffer());
  let sourceText: string;
  try {
    sourceText = extension === "pdf" ? await extractPdfText(buffer) : extractMarkdownText(buffer);
  } catch (caughtError) {
    if (caughtError instanceof PdfExtractError) {
      return fail("validation_failed", t("I couldn't find any text in this file. If it's a scanned PDF, export the original proposal as a PDF with text."), 422, { requestId });
    }
    return fail("validation_failed", t("I couldn't read this file."), 422, { requestId });
  }
  if (sourceText.trim().length < 50) {
    return fail("validation_failed", t("I couldn't find any text in this file. If it's a scanned PDF, export the original proposal as a PDF with text."), 422, { requestId });
  }

  try {
    const template = await generateTemplateFromText({
      texto: sourceText,
      pool: getSkillsPool(),
      cfg: llmEdgeConfigFromEnv(env),
      tenantId: authz.org.orgId,
    });
    if (!template) return ok({ disponivel: true, modelo: null, erros: [] }, { requestId });
    const validationErrors = validateTemplate({ nome: template.nome, descricao: null, sections: template.sections, sectionOrder: template.sectionOrder });
    void audit({
      action: "proposal_template.imported",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "proposal_templates",
      resourceId: null,
      requestId,
      metadata: { extensao: extension, bytes: uploadedFile.size, secoes: template.sections.length },
    });
    return ok({ disponivel: true, modelo: template, erros: validationErrors }, { requestId });
  } catch (err) {
    if (err instanceof LlmBudgetExceededError || err instanceof LlmProviderUnknownError || err instanceof LlmModelNotEnabledError) {
      return ok({ disponivel: false, motivo: err.message }, { requestId });
    }
    throw err;
  }
}
