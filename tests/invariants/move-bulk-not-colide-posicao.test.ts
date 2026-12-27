import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

import { midpoint } from "@/lib/kanban/fractional-indexing";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName,
      "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "0209aaaa-0000-4000-8000-000000000001";
const USER = "0209aaaa-1111-4000-8000-000000000001";
const PIPELINE = "0209aaaa-3333-4000-8000-000000000001";
const ORIGIN = "0209aaaa-4444-4000-8000-00000000000a";
const ORIGIN_B = "0209aaaa-4444-4000-8000-00000000000b";
const DESTINATION = "0209aaaa-4444-4000-8000-00000000000d";

const BATCH = [
  { id: "0209aaaa-5555-4000-8000-000000000001", stage: ORIGIN, pos: 3000 },
  { id: "0209aaaa-5555-4000-8000-000000000002", stage: ORIGIN, pos: 1000 },
  { id: "0209aaaa-5555-4000-8000-000000000003", stage: ORIGIN_B, pos: 2000 },

  { id: "0209aaaa-5555-4000-8000-000000000004", stage: DESTINATION, pos: 500 },
  { id: "0209aaaa-5555-4000-8000-000000000005", stage: ORIGIN, pos: 2000 },
  { id: "0209aaaa-5555-4000-8000-000000000006", stage: ORIGIN_B, pos: 1000 },
];

const RESIDENT = { id: "0209aaaa-5555-4000-8000-0000000000ff", stage: DESTINATION, pos: 7000 };

beforeAll(() => {
  sql(`
    insert into auth.users (id) values ('${USER}') on conflict do nothing;

    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'org-0209', 'Org 0209', 'Org 0209') on conflict (id) do nothing;

    insert into user_organizations (user_id, organization_id, role)
    values ('${USER}', '${ORG}', 'admin') on conflict do nothing;

    insert into crm_pipelines (id, organization_id, name, slug)
    values ('${PIPELINE}', '${ORG}', 'Pipeline 0209', 'pipeline-0209') on conflict (id) do nothing;

    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${ORIGIN}', '${ORG}', '${PIPELINE}', 'Origem A', 'origem-a-0209', 1000),
      ('${ORIGIN_B}', '${ORG}', '${PIPELINE}', 'Origem B', 'origem-b-0209', 2000),
      ('${DESTINATION}',  '${ORG}', '${PIPELINE}', 'Destino',  'destino-0209',  3000)
    on conflict (id) do nothing;

    insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, position_in_stage) values
      ${[...BATCH, RESIDENT]
        .map(
          (c, i) =>
            `('${c.id}', '${ORG}', '${PIPELINE}', '${c.stage}', 'Card ${i + 1}', ${c.pos})`,
        )
        .join(",\n      ")}
    on conflict (id) do nothing;
  `);
});

function resetarFixture(): void {
  sql(
    [...BATCH, RESIDENT]
      .map(
        (c) =>
          `update crm_leads set stage_id='${c.stage}', position_in_stage=${c.pos} where id='${c.id}';`,
      )
      .join("\n"),
  );
}


function moveBatchERead(): Array<{ id: string; pos: number }> {
  sql(`
    select 1 from public.fn_mover_leads_em_lote(
      '${ORG}'::uuid,
      array[${BATCH.map((c) => `'${c.id}'`).join(",")}]::uuid[],
      '${DESTINATION}'::uuid
    );
  `);
  const rows = sql(`
    select id || '|' || position_in_stage
      from crm_leads
     where organization_id = '${ORG}' and stage_id = '${DESTINATION}'
     order by position_in_stage, id;
  `);
  return rows
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [id, post] = l.split("|");
      return { id: id!, pos: Number(post) };
    });
}

describe("0209 — batch move does not stack cards in the same position", () => {
  it("gives a DISTINCT position to each card in the lot", () => {
    resetarFixture();
    const inDestination = moveBatchERead();

    expect(inDestination).toHaveLength(BATCH.length + 1);

    const distinct = new Set(inDestination.map((c) => c.pos));
    expect(distinct.size).toBe(inDestination.length);
  });

  it("preserves the relative order in which cards were on the board", () => {
    resetarFixture();
    const inDestination = moveBatchERead();
    const ofBatch = inDestination.filter((c) => BATCH.some((l) => l.id === c.id));
    const expected = [...BATCH]
      .sort((a, b) => a.stage.localeCompare(b.stage) || a.pos - b.pos || a.id.localeCompare(b.id))
      .map((c) => c.id);
    expect(ofBatch.map((c) => c.id)).toEqual(expected);
  });

  it("lands ABOVE whoever was already on the stage, and not on top of them", () => {
    resetarFixture();
    const inDestination = moveBatchERead();
    const resident = inDestination.find((c) => c.id === RESIDENT.id);

    expect(resident?.pos).toBe(RESIDENT.pos);
    for (const card of inDestination.filter((c) => c.id !== RESIDENT.id)) {

      expect(card.pos).toBeLessThan(RESIDENT.pos);
    }
  });

  it("the first card in the column is from the LOT — the newcomer is at the top (#3461)", () => {
    resetarFixture();
    const inDestination = moveBatchERead();


    expect(inDestination[0]!.id).not.toBe(RESIDENT.id);
    expect(BATCH.some((l) => l.id === inDestination[0]!.id)).toBe(true);
  });

  it("the next drag between two cards in the lot calculates position, not NaN", () => {
    resetarFixture();
    const inDestination = moveBatchERead();


    for (let i = 0; i + 1 < inDestination.length; i++) {
      const mid = midpoint(inDestination[i]!.pos, inDestination[i + 1]!.pos);
      expect(Number.isFinite(mid)).toBe(true);
    }
  });

  it("is idempotent: re-executing the same batch does not reorder or collide", () => {
    resetarFixture();
    const first = moveBatchERead();
    const second = moveBatchERead();
    expect(second.map((c) => c.id)).toEqual(first.map((c) => c.id));
    expect(new Set(second.map((c) => c.pos)).size).toBe(second.length);
  });

  it("does not touch leads from ANOTHER organization even with the id in the array", () => {
    const otherOrg = "0209bbbb-0000-4000-8000-000000000001";
    const otherLead = "0209bbbb-5555-4000-8000-000000000001";
    sql(`
      insert into organizations (id, slug, legal_name, display_name)
      values ('${otherOrg}', 'org-0209-b', 'Org 0209 B', 'Org 0209 B') on conflict (id) do nothing;
      insert into crm_pipelines (id, organization_id, name, slug)
      values ('0209bbbb-3333-4000-8000-000000000001', '${otherOrg}', 'P', 'p-0209b') on conflict (id) do nothing;
      insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('0209bbbb-4444-4000-8000-000000000001', '${otherOrg}', '0209bbbb-3333-4000-8000-000000000001', 'E', 'e-0209b', 1000)
      on conflict (id) do nothing;
      insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, position_in_stage)
      values ('${otherLead}', '${otherOrg}', '0209bbbb-3333-4000-8000-000000000001', '0209bbbb-4444-4000-8000-000000000001', 'Alheio', 4242)
      on conflict (id) do nothing;
    `);
    sql(`
      select 1 from public.fn_mover_leads_em_lote(
        '${ORG}'::uuid, array['${otherLead}']::uuid[], '${DESTINATION}'::uuid
      );
    `);
    expect(
      sql(`select stage_id || '|' || position_in_stage from crm_leads where id = '${otherLead}';`),
    ).toBe("0209bbbb-4444-4000-8000-000000000001|4242");
  });
});
