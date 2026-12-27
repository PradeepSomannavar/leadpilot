import type { ChannelConversionInput, ChannelConversionResult } from "../types";

import { resolveZernioCreds } from "./credentials";
import { createAdminClient } from "@/lib/supabase/admin";

const WAIT_DEFAULT_MS = 5 * 60 * 1000;

interface ResponseOfConversion {
  eventsReceived?: number;
  eventsFailed?: number;
  failures?: unknown[];
  traceId?: string;
  error?: string;
  code?: string;
}

function summary(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

function reasonOfFailure(failuresLocal: unknown[] | undefined): string {
  const first = failuresLocal?.[0];
  if (first && typeof first === "object") {
    const f = first as Record<string, unknown>;
    const msg = f.message ?? f.error ?? f.reason;
    if (typeof msg === "string" && msg) return msg;
  }
  return "event refused by the platform";
}

function waitOf(res: Response): number {
  const s = Number(res.headers.get("retry-after"));
  return Number.isFinite(s) && s > 0 ? s * 1000 : WAIT_DEFAULT_MS;
}

export async function zernioReportConversion(
  input: ChannelConversionInput,
): Promise<ChannelConversionResult> {
  let creds;
  try {
    creds = await resolveZernioCreds(createAdminClient(), {
      organizationId: input.organizationId,
      accountId: input.sessionRef,
    });
  } catch (err) {
    return { outcome: "retry", detail: summary(`unreadable credential: ${String(err)}`) };
  }
  if (!creds) return { outcome: "rejected", detail: "zernio_not_configured" };

  const bodyLocal: Record<string, unknown> = {
    accountId: creds.accountId,
    eventName: input.event,
    eventId: input.eventId,
    eventTime: Math.floor(input.occurredAt.getTime() / 1000),
  };
  if (input.valueCents !== null) {
    bodyLocal.value = input.valueCents / 100;
    bodyLocal.currency = input.currency;
  }
  if (input.providerConversationId) bodyLocal.conversationId = input.providerConversationId;
  if (input.phone) bodyLocal.phoneE164 = input.phone;

  let res: Response;
  try {
    res = await fetch(`${creds.baseUrl}/v1/whatsapp/conversions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(bodyLocal),
    });
  } catch (err) {
    return { outcome: "retry", detail: summary(`rede: ${err instanceof Error ? err.message : String(err)}`) };
  }

  const json = (await res.json().catch(() => null)) as ResponseOfConversion | null;

  if (res.status === 429 || res.status >= 500) {
    return { outcome: "retry", detail: `zernio_${res.status}`, retryInMs: waitOf(res) };
  }
  if (!res.ok) {
    const detailLocal = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
    return { outcome: "rejected", detail: summary(`zernio_${res.status} ${detailLocal}`) };
  }

  const trace = json?.traceId ? ` (trace ${json.traceId})` : "";
  if ((json?.eventsFailed ?? 0) > 0 || (json?.eventsReceived ?? 0) < 1) {
    return { outcome: "rejected", detail: summary(`${reasonOfFailure(json?.failures)}${trace}`) };
  }
  return { outcome: "ok", detail: `via canal${trace}` };
}
