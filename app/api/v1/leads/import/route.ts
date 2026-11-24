import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/leads/import ? builds a pipeline from the spreadsheet the company already has.
 * GET  /api/v1/leads/import ? the template spreadsheet, for anyone unsure where to start.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { comIdDaRequisicao, fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { contatosDonosDosExtras } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { CSV_MAX_BYTES, CSV_MAX_DATA_ROWS, decodificarCsv } from "@/lib/contacts/csv";
import { traduzir } from "@/lib/i18n/dicionario";
import { lerPlanilhaDeLeads, type ErroDaLinha } from "@/lib/leads/planilha";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface ImportSummary {
  total_linhas: number;
  criados: number;
  contatos_criados: number;
  erros: ErroDaLinha[];
  colunas_ignoradas: string[];
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Same rule as single-lead POST: writing requires `agent` or higher.
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  // 64 KB of slack for the multipart envelope; CSV size is checked below.
  const body = await lerCorpoComTeto(req, CSV_MAX_BYTES + 64 * 1024, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
  });
  if (!body.ok) return body.response;

  let form: FormData;
  try {
    form = await body.corpo.formData();
  } catch {
    return fail("validation_failed", t("Send the file as multipart/form-data."), 422, {
      requestId,
    });
  }

  const file = form.get("file");
  // ⚠️ BY FORM, not `instanceof File`, which the two older import
  // routes use.
  const looksLikeFile =
    typeof file === "object" &&
    file !== null &&
    typeof (file as { arrayBuffer?: unknown }).arrayBuffer === "function" &&
    typeof (file as { size?: unknown }).size === "number";
  if (!looksLikeFile) {
    return fail("validation_failed", t("Send the file in the 'file' field."), 422, { requestId });
  }
  const uploadedFile = file as unknown as File;
  // ⚠️ The pipeline comes from the FORM and is checked against the active organization
  // below by `createLeadHandler` — which already returns 404 for a stage in another …
  const pipelineId = String(form.get("pipeline_id") ?? "");
  // `stage_id` is OPTIONAL by design: `ImportarLeads.tsx` never sends this
  // field (comment in the component itself — the spreadsheet brings NEW people, and …
  let stageId = String(form.get("stage_id") ?? "");
  if (!pipelineId) {
    return fail("validation_failed", t("Choose the destination pipeline."), 422, { requestId });
  }

  if (uploadedFile.size > CSV_MAX_BYTES) {
    return fail(
      "validation_failed",
      t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
      413,
      { requestId },
    );
  }

  const decodificado = decodificarCsv(await uploadedFile.arrayBuffer());
  if ("erro" in decodificado) {
    return fail("validation_failed", t(decodificado.erro), 422, { requestId });
  }

  const parsed = lerPlanilhaDeLeads(decodificado.texto, t);
  if ("erro" in parsed) {
    return fail("validation_failed", parsed.erro, 422, { requestId });
  }
  if (parsed.leads.length > CSV_MAX_DATA_ROWS) {
    return fail(
      "validation_failed",
      `${t("The spreadsheet has")} ${parsed.leads.length} ${t("rows; the limit is")} ${CSV_MAX_DATA_ROWS} ${t("per import.")}`,
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  if (!stageId) {
    // First OPEN stage in the pipeline, ordered by position within the active organization —
    // never trust `pipeline_id` alone (it could belong to another tenant).
    const { data: firstStage, error: stageError } = await supabase
      .from("crm_stages")
      .select("id")
      .eq("pipeline_id", pipelineId)
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .eq("is_won", false)
      .eq("is_lost", false)
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (stageError) {
      return fail("internal_error", stageError.message, 500, { requestId });
    }
    if (!firstStage) {
      return fail("validation_failed", t("This pipeline has no open stages."), 422, { requestId });
    }
    stageId = (firstStage as { id: string }).id;
  }

  const summary: ImportSummary = {
    total_linhas: parsed.leads.length + parsed.erros.length,
    criados: 0,
    contatos_criados: 0,
    erros: [...parsed.erros],
    colunas_ignoradas: parsed.colunasIgnoradas,
  };

  // The same phone repeated in the spreadsheet becomes ONE contact, not N. Without this, a
  // list with three deals for the same customer would create three identical contacts …
  const contactByPhone = new Map<string, string>();

  // Only contacts THIS request created, in creation order — this is the list
  // `desfazContatosCriados` returns to the database if the import fails …
  const createdContacts: string[] = [];

  for (const row of parsed.leads) {
    try {
      let contactId: string | null = null;
      if (row.telefone) {
        contactId = contactByPhone.get(row.telefone) ?? null;
        if (!contactId) {
          const { data: existente } = await supabase
            .from("contacts")
            .select("id")
            .eq("organization_id", orgId)
            .in("phone_number", phoneLookupVariants(row.telefone))
            .limit(1)
            .maybeSingle();

          // Without a primary contact for this number, the record that has it as EXTRA is the contact:
          // the deal is linked to it, rather than attempting an insert the database would reject.
          const ownerOfExtra = existente
            ? null
            : ((await contatosDonosDosExtras(supabase, orgId, [row.telefone])).get(
                canonicalPhoneBR(row.telefone),
              ) ?? null);

          if (existente) {
            contactId = (existente as { id: string }).id;
          } else if (ownerOfExtra) {
            contactId = ownerOfExtra;
          } else {
            const { data: created, error: contactError } = await supabase
              .from("contacts")
              .insert({
                organization_id: orgId,
                display_name: row.nome_do_contato ?? row.title,
                phone_number: row.telefone,
                email: row.email,
                source: row.source,
              })
              .select("id")
              .single();
            if (contactError) {
              // A contact that can't be linked DOESN'T fail the deal: the card is created without
              // a contact and the person can link the phone later, fixing the card in …
              summary.erros.push({
                linha: row.linha,
                motivo: t("the contact couldn't be created — the deal was created without it"),
              });
            } else {
              contactId = (created as { id: string }).id;
              summary.contatos_criados += 1;
              createdContacts.push(contactId);
            }
          }
          if (contactId) contactByPhone.set(row.telefone, contactId);
        }
      }

      await createLeadHandler(
        supabase,
        { organization_id: orgId, actor: { type: "user", id: authz.user.id }, requestId },
        {
          pipeline_id: pipelineId,
          stage_id: stageId,
          title: row.title,
          description: row.description,
          contact_id: contactId,
          value_cents: row.value_cents,
          tags: row.tags,
          source: row.source,
          via_planilha: true,
        },
      );
      summary.criados += 1;
    } catch (err) {
      // A WRONG STAGE FAILS THE ENTIRE IMPORT by design: if the stage isn't in this organization,
      // it won't be valid for row 2 or row 300 either.
      if (err instanceof ApiError && (err.status === 404 || err.status === 422)) {
        // COMPLETED WORK MUST NOT BE LEFT BEHIND (#2297, path 3):
        await rollbackCreatedContacts(supabase, orgId, createdContacts);
        return fail(err.code, err.message, err.status, { requestId });
      }
      summary.erros.push({
        linha: row.linha,
        motivo: err instanceof Error ? err.message : t("row rejected by the database"),
      });
    }
  }

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "lead.imported",
    resourceType: "crm_leads",
    requestId,
    metadata: {
      pipeline_id: pipelineId,
      stage_id: stageId,
      total_linhas: summary.total_linhas,
      criados: summary.criados,
      recusadas: summary.erros.length,
    },
  });

  return ok(summary, { requestId });
}

/**
 * Returns to the database contacts THIS import created that were left without
 * a deal (#2297, path 3).
 */
async function rollbackCreatedContacts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  try {
    const { data: usados, error: readError } = await supabase
      .from("crm_leads")
      .select("contact_id")
      .eq("organization_id", orgId)
      .in("contact_id", ids);
    if (readError) throw new Error(readError.message);

    const withDeal = new Set(
      (usados ?? []).map((row) => (row as { contact_id: string | null }).contact_id),
    );
    const orfaos = ids.filter((id) => !withDeal.has(id));
    if (orfaos.length === 0) return;

    const { error: deleteError } = await supabase
      .from("contacts")
      .delete()
      .eq("organization_id", orgId)
      .in("id", orfaos);
    if (deleteError) throw new Error(deleteError.message);
  } catch (err) {
    logger.warn("[leads.import] não devolvi os contatos criados após a recusa", {
      organizationId: orgId,
      contatos: ids,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
    });
  }
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;

  // ⚠️ VALUES AND TAGS IN QUOTES — not a style choice: "12.500,00" contains a comma
  // and this spreadsheet's delimiter IS a comma.
  const template = [
    "nome,nome do contato,telefone,email,valor,origem,tags,observacao",
    'Reforma do apartamento 402,Ana Souza,11988887777,ana@exemplo.com,"12.500,00",indicacao,"quente;retorno",Pediu orcamento para junho',
    'Plano anual,Bruno Lima,(21) 97777-6666,,"1.200,00",site,,Veio pelo formulario',
  ].join("\n");

  return comIdDaRequisicao(new Response(`﻿${template}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="modelo-leads.csv"',
      "x-request-id": requestId,
    },
  }), requestId);
}
