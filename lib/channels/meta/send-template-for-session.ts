import type { SupabaseClient } from "@supabase/supabase-js";

import { graphVersion } from "@/lib/graph-version";
import { createAdminClient } from "@/lib/supabase/admin";

import { linhaDoEspelho } from "../linha-do-espelho";

import { resolveMetaCreds } from "./credentials";
import { sendTemplate } from "./send-template";

export interface SendTemplateForSessionInput {
  beforeSend?: () => Promise<void>;
  organizationId: string;
  sessionRef: string;
  to: string;
  name: string;
  language: string;
  values: Record<string, string>;
  transport?: {
    phoneNumberId: string;
    token: string;
    graphBase?: string;
    graphVersion?: string;
    errorPrefix?: string;
  };
  channelSessionId?: string | null;
}

export async function sendTemplateForSession(
  db: SupabaseClient,
  input: SendTemplateForSessionInput,
): Promise<string | null> {
  if (!input.name || !input.language) {
    throw new Error("template_incompleto: name and language are required in type=template");
  }

  const creds = input.transport
    ? {
        phoneNumberId: input.transport.phoneNumberId,
        token: input.transport.token,
        graphVersion: input.transport.graphVersion ?? graphVersion(),
      }
    : await resolveMetaCreds(createAdminClient(), {
        organizationId: input.organizationId,
        phoneNumberId: input.sessionRef,
      });
  if (!creds) {
    throw new Error(
      "meta_not_configured: no credential for this session (neither in the session nor in the environment).",
    );
  }

  const { data: row, error } = await linhaDoEspelho<{
    name: string;
    language: string;
    status: string;
    contract_hash: string;
    components: unknown;
    parameter_format: string;
  }>(db, "name, language, status, contract_hash, components, parameter_format", {
    organizationId: input.organizationId,
    name: input.name,
    language: input.language,
    channelSessionId: input.channelSessionId,
  });

  if (error) throw new Error(`template_lookup_failed: ${error.message}`);

  await input.beforeSend?.();
  const result = await sendTemplate({
    phoneNumberId: creds.phoneNumberId,
    token: creds.token,
    graphVersion: creds.graphVersion,
    ...(input.transport?.graphBase ? { graphBase: input.transport.graphBase } : {}),
    to: input.to,
    binding: {
      name: input.name,
      language: input.language,
      contractHash: row?.contract_hash ?? "",
      values: input.values,
    },
    current: row
      ? {
          name: row.name,
          language: row.language,
          contractHash: row.contract_hash,
          status: row.status,
          components: row.components,
          parameter_format: row.parameter_format,
        }
      : null,
  });

  if (result.sent) return result.externalId;

  const prefix = input.transport?.errorPrefix ?? "meta";
  switch (result.reason) {
    case "missing":
      throw new Error(`template_missing: ${input.name} (${input.language}) isn't in the mirror`);
    case "not_approved":
      throw new Error(`template_not_approved: ${input.name} (${input.language})`);
    case "stale":
      throw new Error(`template_stale: ${input.name} changed at Meta since it was configured`);
    case "missing_values":
      throw new Error(`template_missing_values: ${result.missing.join(", ")}`);
    case "api_error":
      throw new Error(`${prefix}_${result.code ?? "erro"}: ${result.message}`);
  }
}
