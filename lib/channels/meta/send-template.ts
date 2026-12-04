import { buildComponents, missingSlots, type MetaSendComponent } from "./build-components";
import {
  bindingState,
  type BindingState,
  type CurrentTemplate,
  type TemplateBinding,
} from "./template-binding";
import { deriveTemplateContract } from "./template-contract";
import { graphBaseUrl } from "./graph-base";

export interface SendTemplateInput {
  phoneNumberId: string;
  token: string;
  graphVersion: string;
  graphBase?: string;
  to: string;
  binding: TemplateBinding;
  current: (CurrentTemplate & { components: unknown; parameter_format?: string | null }) | null;
}

export type SendTemplateResult =
  | { sent: true; externalId: string | null }
  | { sent: false; reason: Exclude<BindingState, "ok"> }
  | { sent: false; reason: "missing_values"; missing: string[] }
  | { sent: false; reason: "api_error"; code: number | null; message: string };

interface GraphResponse {
  messages?: { id?: string }[];
  error?: { code?: number; message?: string; error_data?: { details?: string } };
}

export async function sendTemplate(input: SendTemplateInput): Promise<SendTemplateResult> {
  const state = bindingState(input.binding, input.current);
  if (state !== "ok") return { sent: false, reason: state };

  const contract = deriveTemplateContract({
    name: input.binding.name,
    language: input.binding.language,
    ...(input.current!.parameter_format
      ? { parameter_format: input.current!.parameter_format }
      : {}),
    components: input.current!.components as never,
  });

  const missingLocal = missingSlots(contract, input.binding.values);
  if (missingLocal.length > 0) {
    return {
      sent: false,
      reason: "missing_values",
      missing: missingLocal.map((s) => s.key),
    };
  }

  let components: MetaSendComponent[];
  try {
    components = buildComponents(contract, input.binding.values);
  } catch (err) {
    return {
      sent: false,
      reason: "api_error",
      code: null,
      message: err instanceof Error ? err.message : "build_failed",
    };
  }

  const base = input.graphBase ?? graphBaseUrl(input.graphVersion);
  const url = `${base}/${input.phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: input.to,
      type: "template",
      template: {
        name: input.binding.name,
        language: { code: input.binding.language },
        ...(components.length > 0 ? { components } : {}),
      },
    }),
  });

  const body = (await res.json().catch(() => ({}))) as GraphResponse;
  if (!res.ok || body.error) {
    return {
      sent: false,
      reason: "api_error",
      code: body.error?.code ?? res.status,
      message: body.error?.error_data?.details ?? body.error?.message ?? `http_${res.status}`,
    };
  }

  return { sent: true, externalId: body.messages?.[0]?.id ?? null };
}
