import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { GET } from "@/app/api/v1/lgpd/requests/[id]/preview/route";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { collectExportData } from "@/lib/lgpd/export-collector";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/lgpd/export-collector", () => ({ collectExportData: vi.fn() }));
vi.mock("@/lib/installation/config", () => ({ installationValue: vi.fn(async () => ({ valor: null })) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";

function message(id: string, body: string | null, transcription: string | null) {
  return {
    id,
    conversation_id: "conv-a",
    direction: "inbound",
    type: "audio",
    status: "delivered",
    body,
    has_media: true,
    media_derived_text: transcription,
    sent_at: "2026-09-15T10:00:00Z",
    created_at: "2026-09-15T10:00:00Z",
  };
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { idioma: "pt-BR" },
    org: { orgId: ORG },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  const order = { id: ORDER, contact_id: "contact-a", external_customer_id: null, request_type: "access" };
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: order, error: null }),
  };
  vi.mocked(createAdminClient).mockReturnValue({ from: () => chain } as unknown as ReturnType<
    typeof createAdminClient
  >);
  vi.mocked(collectExportData).mockResolvedValue({
    no_local_footprint: false,
    generated_at: "2026-09-15T10:00:00Z",
    contact: null,
    conversations: [],
    messages_count_total: 2,
    messages_recent: [
      message("msg-audio", null, "TRANSCRICAO-DO-TITULAR"),
      message("msg-sem", null, null),
    ],
    leads: [],
    orders: [],
    activities: [],
    audit_log_extract: [],
    consents: [],
  } as unknown as Awaited<ReturnType<typeof collectExportData>>);
});

it("the preview masks media_derived_text by the same ruler as the body", async () => {
  const response = await GET(new NextRequest(`http://localhost/api/v1/lgpd/requests/${ORDER}/preview`), {
    params: Promise.resolve({ id: ORDER }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain("TRANSCRICAO-DO-TITULAR");
  const { data } = JSON.parse(text) as {
    data: { sample: { messages_recent: Array<{ id: string; media_derived_text: string | null }> } };
  };
  expect(data.sample.messages_recent).toEqual([
    expect.objectContaining({ id: "msg-audio", media_derived_text: "[masked]" }),
    expect.objectContaining({ id: "msg-sem", media_derived_text: null }),
  ]);
});
