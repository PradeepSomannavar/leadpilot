import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { insertInboxItem } from "@/lib/agent-engine/db/repository";
import { avisoDoEspelhoRecusado } from "@/lib/agent-engine/edge/crm/move-lead-stage";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "aa910000-0000-4000-8000-00000000091a";
const LEAD = "aa910000-0000-4000-8000-0000000000a1";
const LEAD_B = "aa910000-0000-4000-8000-0000000000b1";


function notice(reason: "perda_sem_motivo" | "fora_do_escopo") {
  const a = avisoDoEspelhoRecusado({
    motivo: reason,
    detalhe: "detalhe",
    etapaDeDestino: "Lost",
  });
  if (!a) throw new Error(`esperava aviso para ${reason}`);
  return a;
}

async function store(reason: "perda_sem_motivo" | "fora_do_escopo", leadId: string) {
  const a = notice(reason);
  return insertInboxItem(
    pool,
    ORG,
    { kind: "other", title: a.title, body: a.body, refKind: "lead", refId: leadId },


    a.dedupe,
  );
}

async function open(leadId: string, title?: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from agent_inbox_items
      where organization_id = $1 and kind = 'other' and status = 'open'
        and ref_kind = 'lead' and ref_id = $2
        and ($3::text is null or title = $3)`,
    [ORG, leadId, title ?? null],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'aviso-perda', 'Aviso perda', 'Aviso perda')`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("the notice of the loss stage in the Central", () => {
  it("three turns with the same conclusion opens ONE warning, not three", async () => {
    await store("perda_sem_motivo", LEAD);
    await store("perda_sem_motivo", LEAD);
    await store("perda_sem_motivo", LEAD);

    expect(await open(LEAD, notice("perda_sem_motivo").title)).toBe(1);
  });

  it("the SCOPE warning for the same business keeps coming up — it doesn’t disappear behind the first one", async () => {
    await store("fora_do_escopo", LEAD);



    expect(await open(LEAD)).toBe(2);
    expect(await open(LEAD, notice("fora_do_escopo").title)).toBe(1);
  });

  it("the same problem in ANOTHER business opens its own notice", async () => {

    await store("perda_sem_motivo", LEAD_B);

    expect(await open(LEAD_B, notice("perda_sem_motivo").title)).toBe(1);
  });

  it("resolved the warning, the next turn may open another", async () => {


    await pool.query(
      `update agent_inbox_items set status = 'resolved'
        where organization_id = $1 and ref_id = $2 and title = $3`,
      [ORG, LEAD_B, notice("perda_sem_motivo").title],
    );

    await store("perda_sem_motivo", LEAD_B);

    expect(await open(LEAD_B, notice("perda_sem_motivo").title)).toBe(1);
  });
});
