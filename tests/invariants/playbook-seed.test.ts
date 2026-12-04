import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { loadPlaybook } from "@/lib/agent-engine/agent/playbook";
import {
  PLATFORM_PLAYBOOK_PATH,
  seedPlatformPlaybook,
} from "@/lib/agent-engine/agent/playbook-seed";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});


const ORG = "cccccccc-0000-4000-8000-000000000001";

async function platformState(): Promise<{ versions: number; pointerVersionId: string | null }> {
  const { rows } = await pool.query<{ versions: number; pointer_version_id: string | null }>(
    `select
       (select count(*)::int from playbook_versions
         where organization_id is null and layer = 'platform') as versions,
       (select version_id from playbook_pointers
         where organization_id is null and layer = 'platform') as pointer_version_id`,
  );
  return { versions: rows[0]?.versions ?? 0, pointerVersionId: rows[0]?.pointer_version_id ?? null };
}

async function deletePlatformPointer(): Promise<void> {
  await pool.query(`delete from playbook_pointers where organization_id is null and layer = 'platform'`);
}

beforeAll(async () => {


  await deletePlatformPointer();
});

afterAll(async () => {

  await seedPlatformPlaybook(pool);
  await pool.end();
});

describe("seedPlatformPlaybook (boot do worker, self-host)", () => {
  it("clean state: loadPlaybook launches; seed 2x = +1 version, 1 pointer; loadPlaybook stops launching", async () => {
    await expect(loadPlaybook(pool, ORG)).rejects.toThrow(/ponteiro da camada plataforma ausente/);

    const before = await platformState();
    expect(before.pointerVersionId).toBeNull();

    await expect(seedPlatformPlaybook(pool)).resolves.toBe("seeded");
    await expect(seedPlatformPlaybook(pool)).resolves.toBe("kept");

    const after = await platformState();
    expect(after.versions).toBe(before.versions + 1);
    expect(after.pointerVersionId).not.toBeNull();

    const loaded = await loadPlaybook(pool, ORG);
    expect(loaded.prompt).toContain("=== playbook:platform ===");
    expect(loaded.prompt).toContain("Nunca afirme ser humano");
    expect(loaded.versionIds.platform).toBe(after.pointerVersionId);
  });

  it("hard rule #10: existing pointer + divergent file → seed changes NOTHING", async () => {
    const before = await platformState();
    expect(before.pointerVersionId).not.toBeNull();

    const dir = mkdtempSync(path.join(tmpdir(), "playbook-seed-"));
    const divergent = path.join(dir, "platform.md");
    writeFileSync(divergent, "## Divergente\n\nConteúdo que NUNCA pode entrar sozinho no banco.\n");

    await expect(seedPlatformPlaybook(pool, { filePath: divergent })).resolves.toBe("kept");

    const after = await platformState();
    expect(after.versions).toBe(before.versions);
    expect(after.pointerVersionId).toBe(before.pointerVersionId);
    const { rows } = await pool.query(
      `select 1 from playbook_versions where content like '%NUNCA pode entrar sozinho%'`,
    );
    expect(rows.length).toBe(0);
  });

  it("competition: 2 workers rising at the same time = exactly 1 seed", async () => {
    await deletePlatformPointer();
    const before = await platformState();

    const results = await Promise.all([
      seedPlatformPlaybook(pool, { filePath: PLATFORM_PLAYBOOK_PATH }),
      seedPlatformPlaybook(pool, { filePath: PLATFORM_PLAYBOOK_PATH }),
    ]);

    expect(results.filter((r) => r === "seeded")).toHaveLength(1);
    expect(results.filter((r) => r === "kept")).toHaveLength(1);

    const after = await platformState();
    expect(after.versions).toBe(before.versions + 1);
    expect(after.pointerVersionId).not.toBeNull();
  });
});
