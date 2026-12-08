/**
 * POST /api/v1/tenants/provision — an external system creates (or finds again,
 * idempotently by integration + external ID) an organization and receives a key …
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import {
  EmailAlreadyHasAccountError,
  ProvisionConflictError,
  provisionExternalTenant,
} from "@/lib/auth/provision";
import { env } from "@/lib/env";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { extractBearer } from "@/lib/mcp/auth";
import { provisionTenantSchema, type ProvisionTenantInput } from "@/lib/schemas/tenant-provisioning";
import { validateRequest } from "@/lib/schemas/_validate";
import { rotateIntegrationApiKey } from "@/lib/tenants/api-key";

export const dynamic = "force-dynamic";

/** Below this length the secret is guessable, so the route stays disabled. */
const MIN_SECRET_LENGTH = 32;
/** FAILURES per IP per minute. Above this is secret guessing, not integration traffic. */
const FAILURES_PER_MINUTE = 10;

function installationSecret(): string | null {
  const secretValue = env.TENANT_PROVISIONING_SECRET.trim();
  return secretValue.length >= MIN_SECRET_LENGTH ? secretValue : null;
}

/** Constant-time comparison; inputs of different lengths never authenticate. */
function bearerMatches(req: NextRequest, expected: string): boolean {
  const received = extractBearer(req.headers.get("authorization")) ?? "";
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const expected = installationSecret();
  if (!expected) return fail("not_found", "Not found.", 404, { requestId });

  // The limit is for callers trying to GUESS the secret, so it counts
  // FAILURES, not calls: a legitimate integration gets it right and never hits the limit.
  const ip = clientIpFromHeaders(req.headers);
  const bucket = ip === null ? null : `tenants_provision:falha:ip:${ip}`;
  const failures = bucket === null ? 0 : await peekRateLimit(bucket, 60);
  // Intentionally typed as a string map: the ternary would return the UNION
  // `{} | {…}`, and with `exactOptionalPropertyTypes` the spread union carries the …
  const rateLimitHeaders: Record<string, string> =
    bucket === null
      ? {}
      : {
          "X-RateLimit-Limit": String(FAILURES_PER_MINUTE),
          "X-RateLimit-Remaining": String(Math.max(0, FAILURES_PER_MINUTE - failures)),
        };
  if (bucket !== null && failures >= FAILURES_PER_MINUTE) {
    return fail("rate_limited", "Too many requests.", 429, {
      requestId,
      headers: { ...rateLimitHeaders, "Retry-After": "60" },
    });
  }

  if (!bearerMatches(req, expected)) {
    if (bucket !== null) await checkRateLimit(bucket, FAILURES_PER_MINUTE, 60);
    return fail("unauthenticated", "Invalid credential.", 401, {
      requestId,
      headers: rateLimitHeaders,
    });
  }

  let input: ProvisionTenantInput;
  try {
    input = await validateRequest(provisionTenantSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  try {
    const { organizationId, ownerId, replay } = await provisionExternalTenant({
      integration: input.integration,
      externalId: input.external_id,
      organizationName: input.organization_name,
      ownerEmail: input.owner_email,
      ownerName: input.owner_name,
      requestId,
    });

    const apiKey = await rotateIntegrationApiKey({
      organizationId,
      createdBy: ownerId,
      integrationScope: `integration:${input.integration}`,
      name: `${input.integration} (integração)`,
      requestId,
    });

    return ok(
      { organization_id: organizationId, api_key: apiKey, replay },
      {
        status: replay ? 200 : 201,
        requestId,
        // The response includes the plaintext key just once; no cache keeps it.
        headers: { ...rateLimitHeaders, "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    if (err instanceof EmailAlreadyHasAccountError) {
      return fail(
        "owner_email_ja_tem_conta",
        "That email already has an account on this installation — invite the person through the company's screen.",
        409,
        { requestId },
      );
    }
    if (err instanceof ProvisionConflictError) {
      return fail(
        "provisioning_conflict",
        "There's already an organization with this identifier that wasn't created by this provisioning.",
        409,
        { requestId },
      );
    }
    // #2846 (doc 146): with billing active and plans offered without a default, the
    // trigger from 0679 prevents creating a company without a plan.
    if (err instanceof Error && err.message.includes("plano_obrigatorio")) {
      return fail(
        "plano_obrigatorio",
        "This installation charges per plan and doesn't have a default plan for new companies yet. Ask whoever administers it to set one.",
        409,
        { requestId },
      );
    }
    logger.error("[tenants.provision] falhou", {
      requestId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "Couldn't provision the organization.", 500, { requestId });
  }
}
