import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "f11a7e00-0000-4000-8000-000000000001";

async function createContact(name: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source) values ($1, $2, 'whatsapp') returning id`,
    [ORG, name],
  );
  return rows[0]!.id;
}

async function propor(
  contactId: string,
  field: string,
  value: string,
  extras: Record<string, unknown> = {},
): Promise<string> {
  const base: Record<string, unknown> = {
    organization_id: ORG,
    contact_id: contactId,
    campo: field,
    valor_proposto: value,
    expires_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
    ...extras,
  };
  const k = Object.keys(base);
  const { rows } = await pool.query<{ id: string }>(
    `insert into contact_field_proposals (${k.map((x) => `"${x}"`).join(",")})
     values (${k.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    k.map((x) => base[x]),
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-fila-dado', 'Fila LTDA', 'Fila') on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("a live proposal through contact and field — idempotence belongs to the BANK", () => {
  it("the second proposal from the SAME field is rejected by the index", async () => {
    const c = await createContact("Repetidor Silva");
    await propor(c, "email", "primeiro@exemplo.com");
    await expect(propor(c, "email", "segundo@exemplo.com")).rejects.toThrow(
      /duplicate key|uq_contact_field_proposals_uma_viva/i,
    );
  });

  it("DIFFERENT fields from the same contact coexist", async () => {


    const c = await createContact("Dois Dados Souza");
    await propor(c, "email", "dois@exemplo.com");
    await expect(propor(c, "phone_number", "+5531988887777")).resolves.toBeTruthy();
  });

  it("Once DECIDED, a new proposal from the same field is allowed", async () => {


    const c = await createContact("Corrigiu Depois");
    const id = await propor(c, "email", "errado@exemplo.com");
    await pool.query(
      "update contact_field_proposals set status = 'dismissed', decided_at = now() where id = $1",
      [id],
    );
    await expect(propor(c, "email", "certo@exemplo.com")).resolves.toBeTruthy();
  });

  it("the index is by ORGANIZATION — contact from another tenant does not interfere", async () => {
    const { rows } = await pool.query<{ n: string }>(
      `select count(*) as n from pg_indexes
        where indexname = 'uq_contact_field_proposals_uma_viva'
          and indexdef ilike '%organization_id%'`,
    );
    expect(rows[0]!.n, "o índice precisa incluir organization_id").toBe("1");
  });
});

describe("the proposal ALWAYS has a deadline, and the decision always has a date", () => {
  it("deadline in the past is refused — proposal cannot be expired", async () => {
    const c = await createContact("Nasceu Vencida");
    await expect(
      propor(c, "email", "vencida@exemplo.com", {
        expires_at: new Date(Date.now() - 3600_000).toISOString(),
      }),
    ).rejects.toThrow(/prazo_no_futuro|violates check/i);
  });

  it("decide without stamping the date is refused", async () => {
    const c = await createContact("Sem Data");
    const id = await propor(c, "email", "semdata@exemplo.com");
    await expect(
      pool.query("update contact_field_proposals set status = 'accepted' where id = $1", [id]),
    ).rejects.toThrow(/decisao_datada|violates check/i);
  });

  it("returning to pending requires CLEARING the date — the pair cannot become incoherent", async () => {
    const c = await createContact("Voltou Pendente");
    const id = await propor(c, "email", "voltou@exemplo.com");
    await pool.query(
      "update contact_field_proposals set status = 'accepted', decided_at = now() where id = $1",
      [id],
    );
    await expect(
      pool.query("update contact_field_proposals set status = 'pending' where id = $1", [id]),
    ).rejects.toThrow(/decisao_datada|violates check/i);
  });
});

describe("closed vocabulary", () => {
  it("field outside the list is rejected — what enters here becomes written in contacts", async () => {
    const c = await createContact("Campo Livre");
    await expect(propor(c, "cpf", "12345678900")).rejects.toThrow(/campo_check|violates check/i);
    await expect(propor(c, "is_platform_admin", "true")).rejects.toThrow(/campo_check|violates check/i);
  });

  it("off-list status is declined", async () => {
    const c = await createContact("Status Livre");
    const id = await propor(c, "email", "status@exemplo.com");
    await expect(
      pool.query(
        "update contact_field_proposals set status = 'talvez', decided_at = now() where id = $1",
        [id],
      ),
    ).rejects.toThrow(/status_check|violates check/i);
  });
});

describe("LGPD — anonymizing the contact deletes their proposals", () => {
  it("by ANY path that anonymizes, because the lock is in the state", async () => {
    const c = await createContact("Vai Esquecer");
    await propor(c, "email", "esquecer@exemplo.com");

    const { rows: before } = await pool.query<{ n: string }>(
      "select count(*) as n from contact_field_proposals where contact_id = $1",
      [c],
    );
    expect(before[0]!.n, "controle: a proposta existe antes").toBe("1");

    await pool.query("update contacts set is_anonymized = true, anonymized_at = now() where id = $1", [c]);

    const { rows: after } = await pool.query<{ n: string }>(
      "select count(*) as n from contact_field_proposals where contact_id = $1",
      [c],
    );
    expect(after[0]!.n, "nenhuma PII pode sobreviver na fila").toBe("0");
  });

  it("Deleting the contact takes the proposals with it (FK cascade)", async () => {
    const c = await createContact("Vai Sumir");
    await propor(c, "email", "sumir@exemplo.com");
    await pool.query("delete from contacts where id = $1", [c]);
    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from contact_field_proposals where contact_id = $1",
      [c],
    );
    expect(rows[0]!.n).toBe("0");
  });
});

describe("isolation between organizations", () => {
  it("the table has RLS linked and tenant policy", async () => {
    const { rows } = await pool.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where relname = 'contact_field_proposals'",
    );
    expect(rows[0]!.relrowsecurity, "RLS precisa estar LIGADA").toBe(true);

    const { rows: pol } = await pool.query<{ n: string }>(
      `select count(*) as n from pg_policy p join pg_class c on c.oid = p.polrelid
        where c.relname = 'contact_field_proposals'
          and pg_get_expr(p.polqual, p.polrelid) ilike '%fn_user_org_ids%'`,
    );
    expect(pol[0]!.n, "a policy precisa filtrar por fn_user_org_ids()").not.toBe("0");
  });

  it("`anon` does not reach the table", async () => {
    const { rows } = await pool.query<{ n: string }>(
      `select count(*) as n from information_schema.role_table_grants
        where table_name = 'contact_field_proposals' and grantee = 'anon'`,
    );
    expect(rows[0]!.n, "a anon key vai para o browser — nenhum grant aqui").toBe("0");
  });
});
