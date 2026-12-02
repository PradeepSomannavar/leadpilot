import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  proporDadoDoContato,
  valorAceitavel,
  vencePropostasDeDado,
} from "@/lib/contacts/proposta-de-dado";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const db = pgComoSupabase(pool);

const ORG = "9a0b7e00-0000-4000-8000-000000000001";

async function createContact(fields: Record<string, unknown> = {}): Promise<string> {
  const base: Record<string, unknown> = {
    organization_id: ORG,
    display_name: "Alvo da Proposta",
    source: "whatsapp",
    ...fields,
  };
  const k = Object.keys(base);
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (${k.map((x) => `"${x}"`).join(",")})
     values (${k.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    k.map((x) => base[x]),
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-proposta', 'Proposta LTDA', 'Proposta') on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("the proposal is born, and does not affect the registration", () => {
  it("creates the line in the queue and leaves `contacts` INTACT — it is the decision point", async () => {
    const c = await createContact({ email: null });
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "cliente@exemplo.com.br",
      trecho: "meu email é cliente@exemplo.com.br",
    });

    expect(r.criada, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criada) return;

    const { rows: contact } = await pool.query<{ email: string | null }>(
      "select email from contacts where id = $1",
      [c],
    );
    expect(contact[0]!.email, "a IA NÃO grava — quem grava é a confirmação").toBeNull();

    const { rows: prop } = await pool.query<{
      campo: string;
      valor_proposto: string;
      valor_anterior: string | null;
      trecho: string | null;
      status: string;
    }>("select campo, valor_proposto, valor_anterior, trecho, status from contact_field_proposals where id = $1", [
      r.id,
    ]);
    expect(prop[0]!.status).toBe("pending");
    expect(prop[0]!.valor_proposto).toBe("cliente@exemplo.com.br");

    expect(prop[0]!.trecho).toContain("cliente@exemplo.com.br");
  });

  it("keeps the PREVIOUS value since birth — it is the `from` of L-06", async () => {
    const c = await createContact({ email: "antigo@exemplo.com" });
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "novo@exemplo.com",
    });
    expect(r.criada).toBe(true);
    if (!r.criada) return;
    expect(r.valorAnterior).toBe("antigo@exemplo.com");
  });

  it("normalizes the email before saving", async () => {
    const c = await createContact();
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "  MAIUSCULO@Exemplo.COM  ",
    });
    expect(r.criada).toBe(true);
    if (!r.criada) return;
    const { rows } = await pool.query<{ valor_proposto: string }>(
      "select valor_proposto from contact_field_proposals where id = $1",
      [r.id],
    );
    expect(rows[0]!.valor_proposto).toBe("maiusculo@exemplo.com");
  });
});

describe("what AI CANNOT propose", () => {
  it("ANONYMIZED contact — L-04, exception 'None'", async () => {
    const c = await createContact({ is_anonymized: true, anonymized_at: new Date().toISOString() });
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "volta@exemplo.com",
    });
    expect(r.criada).toBe(false);
    if (r.criada) return;
    expect(r.motivo).toBe("contato_anonimizado");
  });

  it("value EQUAL to what is already recorded — there is no decision to make", async () => {
    const c = await createContact({ email: "mesmo@exemplo.com" });
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "MESMO@exemplo.com",
    });
    expect(r.criada).toBe(false);
    if (r.criada) return;
    expect(r.motivo).toBe("valor_igual_ao_atual");
  });

  it("second proposal from the same field — idempotence comes from the BANK", async () => {
    const c = await createContact();
    await proporDadoDoContato(db, { organizationId: ORG, contactId: c, campo: "email", valor: "um@exemplo.com" });
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "dois@exemplo.com",
    });
    expect(r.criada).toBe(false);
    if (r.criada) return;


    expect(r.motivo).toBe("ja_existe_proposta");
  });

  it("contact from ANOTHER organization is not reachable", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into organizations (id, slug, legal_name, display_name)
       values (gen_random_uuid(), 'org-vizinha-proposta', 'Vizinha', 'Vizinha') returning id`,
    );
    const otherOrg = rows[0]!.id;
    const { rows: c } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source) values ($1, 'Do Vizinho', 'manual') returning id`,
      [otherOrg],
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c[0]!.id,
      campo: "email",
      valor: "vizinho@exemplo.com",
    });
    expect(r.criada, "não pode propor dado no contato de outro tenant").toBe(false);
    if (r.criada) return;
    expect(r.motivo).toBe("contato_nao_encontrado");

    await pool.query("delete from organizations where id = $1", [otherOrg]);
  });

  it("non-existent contact", async () => {
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: "9a0b7e00-0000-4000-8000-0000000000ff",
      campo: "email",
      valor: "fantasma@exemplo.com",
    });
    expect(r.criada).toBe(false);
    if (r.criada) return;
    expect(r.motivo).toBe("contato_nao_encontrado");
  });
});

describe("validation of form — modest on purpose", () => {
  it("refuses what is clearly not the field", () => {
    expect(valorAceitavel("email", "isso não é email")).toBe(false);
    expect(valorAceitavel("email", "sem@ponto")).toBe(false);
    expect(valorAceitavel("phone_number", "123")).toBe(false);
    expect(valorAceitavel("name", "99999")).toBe(false);
    expect(valorAceitavel("email", "")).toBe(false);
  });

  it("accepts what has a valid form", () => {
    expect(valorAceitavel("email", "a@b.co")).toBe(true);
    expect(valorAceitavel("phone_number", "+55 31 98888-7777")).toBe(true);
    expect(valorAceitavel("name", "Ana Maria")).toBe(true);
  });

  it("validates FORM, not veracity — and this is declared, not forgotten", () => {
    expect(valorAceitavel("email", "presidente@planalto.gov.br")).toBe(true);
  });

  it("the email criteria is the SAME as the bank's CHECK", async () => {


    const candidates = ["a@b.co", "sem-arroba.com", "sem@ponto", "ok@dominio.com.br"];
    for (const v of candidates) {
      const { rows } = await pool.query<{ ok: boolean }>(
        `select ($1 ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$') as ok`,
        [v],
      );
      expect(valorAceitavel("email", v), `divergência em "${v}"`).toBe(rows[0]!.ok);
    }
  });
});

describe("o EXPIRY — because a deadline that no one covers is worse than no deadline", () => {

  async function proposalExpired(contactId: string, field = "email"): Promise<string> {
    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId,
      campo: field as "email",
      valor: field === "email" ? `venceu.${Date.now()}@exemplo.com` : "Nome Vencido",
    });
    if (!r.criada) throw new Error(`setup falhou: ${JSON.stringify(r)}`);


    await pool.query(
      `update contact_field_proposals
          set proposed_at = now() - interval '10 days', expires_at = now() - interval '3 days'
        where id = $1`,
      [r.id],
    );
    return r.id;
  }

  it("closes the proposal that has passed the deadline, and the decision is DATED", async () => {
    const c = await createContact();
    const id = await proposalExpired(c);

    const r = await vencePropostasDeDado(db, ORG, new Date());
    expect(r.vencidas).toBe(1);

    const { rows } = await pool.query<{ status: string; decided_at: string | null }>(
      "select status, decided_at from contact_field_proposals where id = $1",
      [id],
    );
    expect(rows[0]!.status).toBe("expired");
    expect(rows[0]!.decided_at, "vencer sem data seria registro que não sabe quando").not.toBeNull();
  });

  it("DO NOT submit a proposal within the deadline", async () => {


    const c = await createContact();
    const r0 = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "no.prazo@exemplo.com",
    });
    expect(r0.criada).toBe(true);
    if (!r0.criada) return;

    await vencePropostasDeDado(db, ORG, new Date());
    const { rows } = await pool.query<{ status: string }>(
      "select status from contact_field_proposals where id = $1",
      [r0.id],
    );
    expect(rows[0]!.status).toBe("pending");
  });

  it("expiration RELEASES the field for a new proposal", async () => {
    const c = await createContact();
    await proposalExpired(c);
    await vencePropostasDeDado(db, ORG, new Date());

    const newValue = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: c,
      campo: "email",
      valor: "segunda.vez@exemplo.com",
    });
    expect(newValue.criada, "depois de vencer, o campo volta a aceitar proposta").toBe(true);
  });

  it("open ONE notice in the Center for the lot, not one per proposal", async () => {
    await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
    const c1 = await createContact();
    const c2 = await createContact();
    await proposalExpired(c1);
    await proposalExpired(c2);

    const r = await vencePropostasDeDado(db, ORG, new Date());
    expect(r.vencidas).toBe(2);
    expect(r.itensDeCaixa, "um item para o lote").toBe(1);

    const { rows } = await pool.query<{ n: string; kind: string; severity: string }>(
      `select count(*) as n, min(kind) as kind, min(severity) as severity
         from agent_inbox_items where organization_id = $1 and kind = 'contact_proposal_expired'`,
      [ORG],
    );
    expect(rows[0]!.n).toBe("1");


    expect(rows[0]!.severity).toBe("info");
  });

  it("a second batch does NOT duplicate the open notice", async () => {
    const c3 = await createContact();
    await proposalExpired(c3);
    await vencePropostasDeDado(db, ORG, new Date());

    const { rows } = await pool.query<{ n: string }>(
      `select count(*) as n from agent_inbox_items
        where organization_id = $1 and kind = 'contact_proposal_expired' and status = 'open'`,
      [ORG],
    );
    expect(rows[0]!.n, "o aviso aberto é reusado").toBe("1");
  });

  it("without anything due, no notice is issued", async () => {

    await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
    const r = await vencePropostasDeDado(db, ORG, new Date());
    expect(r.vencidas).toBe(0);
    expect(r.itensDeCaixa).toBe(0);
  });

  it("proposal from ANOTHER organization does not win", async () => {
    const { rows: o } = await pool.query<{ id: string }>(
      `insert into organizations (id, slug, legal_name, display_name)
       values (gen_random_uuid(), 'org-vizinha-vencimento', 'Vizinha', 'Vizinha') returning id`,
    );
    const other = o[0]!.id;
    const { rows: c } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source) values ($1, 'Do Vizinho', 'manual') returning id`,
      [other],
    );
    const { rows: p } = await pool.query<{ id: string }>(
      `insert into contact_field_proposals
         (organization_id, contact_id, campo, valor_proposto, expires_at)
       values ($1, $2, 'email', 'vizinho@exemplo.com', now() + interval '7 days')
       returning id`,
      [other, c[0]!.id],
    );
    await pool.query(
      `update contact_field_proposals
          set proposed_at = now() - interval '10 days', expires_at = now() - interval '3 days'
        where id = $1`,
      [p[0]!.id],
    );

    await vencePropostasDeDado(db, ORG, new Date());

    const { rows: after } = await pool.query<{ status: string }>(
      "select status from contact_field_proposals where id = $1",
      [p[0]!.id],
    );
    expect(after[0]!.status, "o vencimento é por organização").toBe("pending");

    await pool.query("delete from organizations where id = $1", [other]);
  });
});
