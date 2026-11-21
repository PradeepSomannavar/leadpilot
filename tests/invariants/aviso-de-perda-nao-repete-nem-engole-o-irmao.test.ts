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
const LEAD_A = "aa910000-0000-4000-8000-0000000000a1";
const LEAD_B = "aa910000-0000-4000-8000-0000000000b1";

/** O aviso real, como o ponto de uso o monta — não um texto inventado aqui. */
function aviso(motivo: "perda_sem_motivo" | "fora_do_escopo") {
  const a = avisoDoEspelhoRecusado({
    motivo,
    detalhe: "detalhe",
    etapaDeDestino: "Lost",
  });
  if (!a) throw new Error(`esperava aviso para ${motivo}`);
  return a;
}

async function gravar(motivo: "perda_sem_motivo" | "fora_do_escopo", leadId: string) {
  const a = aviso(motivo);
  return insertInboxItem(
    pool,
    ORG,
    { kind: "other", title: a.title, body: a.body, refKind: "lead", refId: leadId },
    // O dedupe vem da DECISÃO, como no ponto de uso — não um literal repetido
    // aqui, que ficaria verde com a decisão sabotada.
    a.dedupe,
  );
}

async function abertos(leadId: string, titulo?: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from agent_inbox_items
      where organization_id = $1 and kind = 'other' and status = 'open'
        and ref_kind = 'lead' and ref_id = $2
        and ($3::text is null or title = $3)`,
    [ORG, leadId, titulo ?? null],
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

describe("o aviso da etapa de perda na Central", () => {
  it("três turnos com a mesma conclusão abrem UM aviso, não três", async () => {
    await gravar("perda_sem_motivo", LEAD_A);
    await gravar("perda_sem_motivo", LEAD_A);
    await gravar("perda_sem_motivo", LEAD_A);

    expect(await abertos(LEAD_A, aviso("perda_sem_motivo").title)).toBe(1);
  });

  it("o aviso de ESCOPO do mesmo negócio continua nascendo — não some atrás do primeiro", async () => {
    await gravar("fora_do_escopo", LEAD_A);

    // Dois avisos abertos para o MESMO lead, com o mesmo `kind`: é o que
    // `kind_e_ref` impediria, e cada um diz ao dono uma coisa diferente para fazer.
    expect(await abertos(LEAD_A)).toBe(2);
    expect(await abertos(LEAD_A, aviso("fora_do_escopo").title)).toBe(1);
  });

  it("o mesmo problema em OUTRO negócio abre o seu próprio aviso", async () => {
    // O que `kind_e_titulo` sozinho engoliria: o segundo cliente ficaria sem sinal.
    await gravar("perda_sem_motivo", LEAD_B);

    expect(await abertos(LEAD_B, aviso("perda_sem_motivo").title)).toBe(1);
  });

  it("resolvido o aviso, o próximo turno pode abrir outro", async () => {
    // O dedupe é "enquanto houver um ABERTO", não "uma vez na vida": o dono que
    // resolveu e voltou a ter o problema precisa ser avisado de novo.
    await pool.query(
      `update agent_inbox_items set status = 'resolved'
        where organization_id = $1 and ref_id = $2 and title = $3`,
      [ORG, LEAD_B, aviso("perda_sem_motivo").title],
    );

    await gravar("perda_sem_motivo", LEAD_B);

    expect(await abertos(LEAD_B, aviso("perda_sem_motivo").title)).toBe(1);
  });
});
