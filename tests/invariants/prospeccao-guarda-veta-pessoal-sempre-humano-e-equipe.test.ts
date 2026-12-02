import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { assertProspectingDelivery, vetoDoContatoAntesDaVaga } from "@/lib/prospecting/guard";
import { ProspectingError } from "@/lib/prospecting/provider";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 2,
});
afterAll(() => pool.end());


function customerAboutPostgres(): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let columns = "*";
      const query = {
        select(c: string) {
          columns = c;
          return query;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return query;
        },
        async maybeSingle() {
          const where = filters.map(([c], i) => `${c} = $${i + 1}`).join(" and ");
          try {
            const { rows } = await pool.query(
              `select ${columns} from public.${table}${where ? ` where ${where}` : ""} limit 2`,
              filters.map(([, v]) => v),
            );
            if (rows.length > 1) return { data: null, error: { message: "mais de uma linha" } };
            return { data: rows[0] ?? null, error: null };
          } catch (e) {
            return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
          }
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}


async function scenario(options: {
  contato?: Partial<{ is_personal: boolean; ai_opt_out: boolean; tags: string[] }>;
  settings?: Record<string, unknown>;
}) {
  const org = randomUUID();
  const contact = randomUUID();
  const session = randomUUID();
  const conversation = randomUUID();
  const campaign = randomUUID();
  const candidate = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name,settings) values($1,$2,'Guarda','Guarda',$3)",
    [org, `guarda-${org.slice(0, 8)}`, JSON.stringify(options.settings ?? {})],
  );
  await pool.query(
    `insert into contacts(id,organization_id,name,phone_number,source,consent,is_personal,ai_opt_out,tags)
     values($1,$2,'Empresa',$3,'prospecting',$4,$5,$6,$7)`,
    [
      contact,
      org,
      `+55119${Math.floor(10000000 + Math.random() * 89999999)}`,
      JSON.stringify({ legitimate_interest: { ref: "LIA-teste" } }),
      options.contato?.is_personal ?? false,
      options.contato?.ai_opt_out ?? false,
      options.contato?.tags ?? [],
    ],
  );
  await pool.query(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted) values($1,$2,$3,'\\x00'::bytea)",
    [session, org, `guarda-${session.slice(0, 8)}`],
  );
  await pool.query(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
    [conversation, org, contact, session],
  );
  await pool.query(
    "insert into prospecting_campaigns(id,organization_id,request_id,name,search,config,status,channel_session_id) values($1,$2,$3,'c','{}','{}','running',$4)",
    [campaign, org, randomUUID(), session],
  );
  await pool.query(
    `insert into prospecting_candidates(id,organization_id,campaign_id,conversation_id,contact_id,status,place_id,data)
     values($1,$2,$3,$4,$5,'sending',$6,'{"name":"Empresa"}')`,
    [candidate, org, campaign, conversation, contact, `place-${candidate.slice(0, 8)}`],
  );
  return { organizationId: org, candidateId: candidate, conversationId: conversation };
}

async function vetoOf(ctx: Awaited<ReturnType<typeof scenario>>) {
  return assertProspectingDelivery(customerAboutPostgres(), ctx).then(
    () => null,
    (e: unknown) => e,
  );
}

describe("the cold approach guard reads the three bench marks of the baseline", () => {
  it.each([
    { caso: "ficha pessoal", opcoes: { contato: { is_personal: true } }, motivo: "Contact marked as personal." },
    {
      caso: "sempre atendimento humano",
      opcoes: { contato: { ai_opt_out: true } },
      motivo: "Contact marked as always human support.",
    },
    {
      caso: "etiqueta de contato interno",
      opcoes: { contato: { tags: ["interno"] }, settings: { crm: { internal_contact_tags: [" Interno "] } } },
      motivo: "Internal contact (marked by tag).",
    },
    {
      caso: "etiqueta de contato da equipe",
      opcoes: { contato: { tags: ["socio"] }, settings: { crm: { team_contact_tags: ["socio"] } } },
      motivo: "Team contact (marked by tag).",
    },
  ])("$case: refusal with candidate reason and scope", async ({ opcoes: options, motivo }) => {
    const error = await vetoOf(await scenario(options));
    expect(error).toBeInstanceOf(ProspectingError);
    expect((error as ProspectingError).message).toBe(motivo);
    expect((error as ProspectingError).escopo).toBe("candidato");
  });

  it("control: contact without any mark passes", async () => {
    expect(await vetoOf(await scenario({}))).toBeNull();
  });

  it("isolation: the list of labels read is that of the shipping organization, not another", async () => {


    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name,settings) values($1,$2,'Outra','Outra',$3)",
      [randomUUID(), `guarda-outra-${randomUUID().slice(0, 8)}`, JSON.stringify({ crm: { internal_contact_tags: ["interno"] } })],
    );
    expect(await vetoOf(await scenario({ contato: { tags: ["interno"] } }))).toBeNull();
  });
});

describe("the reading BEFORE the vacancy reads the same marks as the baseline bench", () => {
  it.each([
    { opcoes: { contato: { is_personal: true } }, motivo: "Contact marked as personal." },
    { opcoes: { contato: { ai_opt_out: true } }, motivo: "Contact marked as always human support." },
    {
      opcoes: { contato: { tags: ["socio"] }, settings: { crm: { team_contact_tags: ["socio"] } } },
      motivo: "Team contact (marked by tag).",
    },
  ])("$motivo", async ({ opcoes: options, motivo }) => {
    const ctx = await scenario(options);
    const { rows } = await pool.query<{ contact_id: string }>(
      "select contact_id from prospecting_candidates where id=$1",
      [ctx.candidateId],
    );
    expect(
      await vetoDoContatoAntesDaVaga(customerAboutPostgres(), ctx.organizationId, rows[0]!.contact_id),
    ).toBe(motivo);
  });
});
