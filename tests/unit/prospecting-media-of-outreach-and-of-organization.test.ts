import { describe, expect, it, vi } from "vitest";

import { ProspectingError } from "@/lib/prospecting/provider";
import { validateConfig } from "@/lib/prospecting/store";

const ORG = "0b110000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b110000-0000-4000-8000-000000000009";

const CONFIG = {
  agent_id: "0b110000-1111-4000-8000-000000000001",
  channel_session_id: "0b110000-2222-4000-8000-000000000002",
  pipeline_id: "0b110000-3333-4000-8000-000000000003",
  stage_id: "0b110000-4444-4000-8000-000000000004",
  qualified_stage_id: "0b110000-4444-4000-8000-000000000005",
  instruction: "Oferecer uma avaliação comercial.",
  qualification: "Confirmou a necessidade e quer conversar.",
  ofertas: ["site"],
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "Avaliação de legítimo interesse nº 03/2026",
};

const withMedia = (storage_path: string) => ({
  ...CONFIG,
  midia_da_abordagem: { storage_path, media_mime: "image/jpeg", media_size_bytes: 320_000 },
});

const MESSAGE_OF_OWNERSHIP = "The outreach media must be a file from this organization";


async function refusal(config: unknown): Promise<ProspectingError> {
  const db = { query: vi.fn(async () => ({ rows: [] })) };
  try {
    await validateConfig(db as never, ORG, config as never);
  } catch (error) {
    if (error instanceof ProspectingError) return error;
    throw error;
  }
  throw new Error("validateConfig não recusou");
}

describe("approach media × file ownership", () => {
  it("ANOTHER organization's file is refused with 422, before any consultation", async () => {
    const error = await refusal(withMedia(`${OTHER_ORG}/templates/t1/foto.jpg`));
    expect(error.message).toContain(MESSAGE_OF_OWNERSHIP);
    expect(error.status).toBe(422);
  });

  it("moving up from the organization prefix is also refused", async () => {
    const error = await refusal(withMedia(`${ORG}/../${OTHER_ORG}/templates/t1/foto.jpg`));
    expect(error.message).toContain(MESSAGE_OF_OWNERSHIP);
  });

  it("control: THIS organization's file passes out of ownership and falls at the next conference", async () => {
    const error = await refusal(withMedia(`${ORG}/templates/t1/foto.jpg`));
    expect(error.message).not.toContain(MESSAGE_OF_OWNERSHIP);
  });
});
