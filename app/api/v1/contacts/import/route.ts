import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/contacts/import — imports contacts from a CSV spreadsheet. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { camposCpfParaGravar } from "@/lib/contacts/cpf";
import { abrirConversaDoContatoNovo } from "@/lib/contacts/conversa-ao-criar";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  CSV_MAX_BYTES,
  CSV_MAX_DATA_ROWS,
  decodificarCsv,
  mapHeader,
  mapLinha,
  parseCsv,
} from "@/lib/contacts/csv";
import { contactCreateSchemaDoPais } from "@/lib/schemas";
import { perfilDaOrganizacao } from "@/lib/legal/perfil-do-pais";
import { contatosDonosDosExtras } from "@/lib/channels/contato-por-telefone";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SOURCE_IMPORT_CSV = "import_csv";

interface RowError {
  linha: number;
  motivo: string;
}

interface ImportSummary {
  total_linhas: number;
  imported: number;
  skipped_duplicates: number;
  errors: RowError[];
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const supabase = await createClient();
  // Spec 13 §4: writes require agent+ (viewer is read-only), just like single-contact POST.
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const orgId = authz.org.orgId;
  const t = (message: string) => traduzir(message, user.idioma);

  // The data subject's document follows the organization's COUNTRY rules (issue #1033).
  // These determine the allowed header, normalization, and validation.
  const profile = await perfilDaOrganizacao(supabase, orgId);
  const doc = profile.documento;
  const countrySchema = contactCreateSchemaDoPais(profile);

  // Allow 64 KB for the multipart envelope; file.size below checks the CSV itself.
  const cappedBody = await readSizeLimitedBody(req, CSV_MAX_BYTES + 64 * 1024, {
    requestId,
    idioma: user.idioma,
    acimaDoTeto: t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
  });
  if (!cappedBody.ok) return cappedBody.response;

  let file: File;
  try {
    const form = await cappedBody.corpo.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw new Error("no file");
    file = f;
  } catch {
    return fail(
      "validation_failed",
      t("Send the file as multipart/form-data in the 'file' field."),
      422,
      { requestId },
    );
  }

  const filename = file.name ?? "";
  const validType =
    filename.toLowerCase().endsWith(".csv") ||
    file.type === "text/csv" ||
    file.type === "application/vnd.ms-excel";
  if (!validType) {
    return fail(
      "validation_failed",
      t("Unsupported format — send a .csv file. In Excel, use 'Save As' → 'CSV UTF-8'."),
      422,
      { requestId },
    );
  }
  if (file.size > CSV_MAX_BYTES) {
    return fail(
      "validation_failed",
      t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
      413,
      { requestId },
    );
  }

  // ─── Parse + validate rows (pure; no database writes yet) ───────
  // Read the BYTES, not `file.text()` — see `decodificarCsv` (#483).
  const decoded = decodificarCsv(await file.arrayBuffer());
  if ("erro" in decoded) {
    return fail("validation_failed", t(decoded.erro), 422, { requestId });
  }
  const text = decoded.texto;
  const rows = parseCsv(text);
  if (rows.length < 2) {
    return fail("validation_failed", t("CSV is empty or has no data rows."), 422, { requestId });
  }
  const header = rows[0]!;
  const mappedHeader = mapHeader(header, t, doc);
  if (mappedHeader.motivo !== null) {
    return fail("validation_failed", `${t("Invalid header:")} ${mappedHeader.motivo}.`, 422, {
      details: { header: header.join(", ") },
      requestId,
    });
  }
  const columnIndexes = mappedHeader.indices;

  const dataRows = rows.slice(1);
  if (dataRows.length > CSV_MAX_DATA_ROWS) {
    return fail(
      "validation_failed",
      `${t("Maximum of")} ${CSV_MAX_DATA_ROWS} ${t("rows per import — split the spreadsheet.")}`,
      422,
      { requestId },
    );
  }

  const candidates: Array<{ linha: number; contato: Record<string, unknown> }> = [];
  const errors: RowError[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const rowNumber = i + 2; // 1-based, counting the header to match spreadsheet editors.
    const { contato: contact, motivo: reason } = mapLinha(dataRows[i]!, columnIndexes, t, doc, profile.telefoneExemplo);
    if (reason !== null) {
      errors.push({ linha: rowNumber, motivo: reason });
      continue;
    }
    if (contact.cpf && !doc.valida(contact.cpf)) {
      // The PROFILE supplies the message. Brazil still uses "Invalid CPF: …" (the same
      // dictionary key), and a country with no public checksum says in the message that …
      errors.push({ linha: rowNumber, motivo: t(doc.mensagemInvalido + ": ") + `"${contact.cpf}"` });
      continue;
    }
    const parsed = countrySchema.safeParse({ ...contact, source: SOURCE_IMPORT_CSV });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push({ linha: rowNumber, motivo: firstIssue?.message ?? t("invalid data") });
      continue;
    }
    candidates.push({ linha: rowNumber, contato: parsed.data as Record<string, unknown> });
  }

  if (candidates.length === 0) {
    const summary: ImportSummary = {
      total_linhas: dataRows.length,
      imported: 0,
      skipped_duplicates: 0,
      errors,
    };
    return ok(summary, { requestId });
  }

  // The unique indexes are partial (they exclude merged records), so lookups
  // mirror the index WHERE clause — filtering by what the index doesn't cover …
  const phones = candidates
    .map((c) => c.contato.phone_number as string | undefined)
    .filter((p): p is string => typeof p === "string");
  const emails = candidates
    .map((c) => c.contato.email as string | undefined)
    .filter((e): e is string => typeof e === "string");

  const existingIdentifiers = new Set<string>();
  if (phones.length > 0) {
    const lookup = [...new Set(phones.flatMap((p) => phoneLookupVariants(p)))];
    const { data } = await supabase
      .from("contacts")
      .select("phone_number")
      .eq("organization_id", orgId)
      .is("is_merged_into", null)
      .not("phone_number", "is", null)
      .in("phone_number", lookup);
    for (const r of data ?? []) {
      for (const v of phoneLookupVariants((r as { phone_number: string }).phone_number)) {
        existingIdentifiers.add(`tel:${v}`);
      }
    }
    // An ADDITIONAL number on an active record already belongs to a contact in the org.
    // Count it as a duplicate here rather than trying the insert and getting 23505.
    const additionalPhoneOwners = await contatosDonosDosExtras(supabase, orgId, lookup);
    for (const phoneNumber of additionalPhoneOwners.keys()) {
      for (const v of phoneLookupVariants(phoneNumber)) existingIdentifiers.add(`tel:${v}`);
    }
  }
  if (emails.length > 0) {
    const { data } = await supabase
      .from("contacts")
      .select("email_normalized")
      .eq("organization_id", orgId)
      .is("is_merged_into", null)
      .in("email_normalized", emails.map((e) => e.toLowerCase()));
    for (const r of data ?? []) existingIdentifiers.add(`email:${(r as { email_normalized: string }).email_normalized}`);
  }

  // ─── Insert one row at a time and record each outcome ─────────────────────────
  let imported = 0;
  let skippedDuplicates = 0;

  for (const { linha: rowNumber, contato: contact } of candidates) {
    const phone = contact.phone_number as string | undefined;
    const email = contact.email as string | undefined;
    // Only existing contacts or successful writes reserve identifiers.
    // Each repeated row reaches this point to get an outcome;
    if (
      (phone && phoneLookupVariants(phone).some((v) => existingIdentifiers.has(`tel:${v}`))) ||
      (email && existingIdentifiers.has(`email:${email.toLowerCase()}`))
    ) {
      skippedDuplicates += 1;
      continue;
    }

    const insertRow: Record<string, unknown> = {
      organization_id: orgId,
      created_by_user_id: user.id,
      name: contact.name ?? null,
      display_name: contact.display_name ?? null,
      email: contact.email ?? null,
      phone_number: contact.phone_number ?? null,
      birthdate: contact.birthdate ?? null,
      tags: contact.tags ?? [],
      source: SOURCE_IMPORT_CSV,
      source_metadata: {},
      consent: {},
    };
    if (contact.cpf) {
      // LGPD: create the hash (dedupe) and encrypted value TOGETHER. The
      // `contacts_cpf_consistency` CHECK rejects the row if only one exists …
      Object.assign(insertRow, await camposCpfParaGravar(supabase, contact.cpf as string));
    }

    const { data: created, error: insErr } = await supabase
      .from("contacts")
      .insert(insertRow)
      .select("id, display_name, phone_number")
      .single();

    if (insErr) {
      // A unique-index conflict from a concurrent write means duplicate, not error.
      if (insErr.code === "23505") {
        skippedDuplicates += 1;
        continue;
      }
      errors.push({ linha: rowNumber, motivo: insErr.message });
      continue;
    }

    imported += 1;
    if (phone) existingIdentifiers.add(`tel:${phone}`);
    if (email) existingIdentifiers.add(`email:${email.toLowerCase()}`);

    // Single-contact creation opens a conversation for the new contact. This route
    // does not, by DESIGN rather than omission.
    await abrirConversaDoContatoNovo(supabase, {
      porta: "importacao_csv",
      organizationId: orgId,
      contactId: (created as { id: string }).id,
      phoneNumber: phone ?? null,
      requestId,
    });

    // Emit the same event as single-contact creation. `contact.created` consumers
    // (workers, metrics) treat imported and manually created contacts alike.
    await supabase
      .rpc("emit_event", {
        p_event_type: "contact.created",
        p_entity_kind: "contact",
        p_entity_id: (created as { id: string }).id,
        p_payload: {
          source: SOURCE_IMPORT_CSV,
          has_email: !!contact.email,
          has_phone: !!contact.phone_number,
          has_cpf: !!contact.cpf,
        },
        p_metadata: { request_id: requestId, actor_type: "user" },
        p_organization_id: orgId,
      })
      .then(({ error }) => {
        if (error) console.error("[contacts.import] emit_event failed", error.message);
      });
  }

  await audit({
    action: "contacts.imported",
    actorUserId: user.id,
    organizationId: orgId,
    resourceType: "contact",
    resourceId: null,
    requestId,
    metadata: {
      actor_type: "user",
      total_linhas: dataRows.length,
      imported,
      skipped_duplicates: skippedDuplicates,
      erros: errors.length,
    },
  });

  const summary: ImportSummary = {
    total_linhas: dataRows.length,
    imported,
    skipped_duplicates: skippedDuplicates,
    errors,
  };
  return ok(summary, { requestId });
}
