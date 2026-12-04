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

const ORG = "d0208000-0000-4000-8000-000000000001";
const ORGNEIGHBOR = "d0208000-0000-4000-8000-0000000000f0";
const SESSION = "d0208000-0000-4000-8000-000000000002";
const PIPELINE = "d0208000-0000-4000-8000-000000000003";
const STAGE = "d0208000-0000-4000-8000-000000000004";


async function contact(
  id: string,
  fields: {
    org?: string;
    nome?: string | null;
    email?: string | null;
    telefone?: string | null;
    lid?: string | null;
    anonimizado?: boolean;
    tags?: string[];
  } = {},
): Promise<string> {
  await pool.query(
    `insert into contacts (id, organization_id, name, email, phone_number, source_metadata,
                           is_anonymized, anonymized_at, tags)
     values ($1, $2, $3, $4, $5, $6, $7, case when $7 then now() else null end, $8)`,
    [
      id,
      fields.org ?? ORG,
      fields.nome ?? null,
      fields.email ?? null,
      fields.telefone ?? null,
      fields.lid ? JSON.stringify({ waha_lid: fields.lid }) : "{}",
      fields.anonimizado ?? false,
      fields.tags ?? [],
    ],
  );
  return id;
}

async function merge(primary: string, secundarios: string[], org = ORG) {
  const { rows } = await pool.query<{ r: Record<string, unknown> }>(
    "select public.fn_mesclar_contatos($1, $2, $3) as r",
    [org, primary, secundarios],
  );
  return rows[0]!.r;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-0208-merge', 'Merge LTDA', 'Merge'), ($2, 'org-0208-vizinha', 'Vizinha LTDA', 'Vizinha')
     on conflict (id) do nothing`,
    [ORG, ORGNEIGHBOR],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'sessao-0208', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug)
     values ($1, $2, 'Funil 0208', 'funil-0208') on conflict (id) do nothing`,
    [PIPELINE, ORG],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1, $2, $3, 'Entrada', 'entrada', 1) on conflict (id) do nothing`,
    [STAGE, ORG, PIPELINE],
  );
});

afterAll(async () => {
  await pool.query("drop table if exists public.anexos_do_contato_0208");
  await pool.query("delete from organizations where id in ($1, $2)", [ORG, ORGNEIGHBOR]);
  await pool.end();
});

describe("fn_merge_contatos — history follows the winner", () => {
  it("responds to conversation, message, funnel business and activity; the tombstone remains", async () => {
    const vencedor = await contact("d0208001-0000-4000-8000-000000000001", {
      nome: "Maria",
      telefone: "+5531998966301",
    });
    const perdedor = await contact("d0208001-0000-4000-8000-000000000002", {
      email: "maria@example.com",
      telefone: "+553198966301",
    });

    const conversation = "d0208001-0000-4000-8000-00000000000a";
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1, $2, $3, $4, 'open', false)`,
      [conversation, ORG, perdedor, SESSION],
    );
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             type, direction, status, body, sent_via, sent_at)
       values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'oi', 'external_device', now())`,
      ["d0208001-0000-4000-8000-00000000000b", ORG, conversation, SESSION, perdedor],
    );
    const deal = "d0208001-0000-4000-8000-00000000000c";
    await pool.query(
      `insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
       values ($1, $2, $3, $4, 'Negócio do perdedor', $5)`,
      [deal, ORG, PIPELINE, STAGE, perdedor],
    );
    await pool.query(
      `insert into crm_lead_activities (organization_id, lead_id, contact_id, source_module, type)
       values ($1, $2, $3, 'crm', 'note')`,
      [ORG, deal, perdedor],
    );
    await pool.query(
      `insert into crm_lead_links (organization_id, lead_id, target_kind, target_id, link_kind)
       values ($1, $2, 'contact', $3, 'primary')`,
      [ORG, deal, perdedor],
    );

    const result = await merge(vencedor, [perdedor]);

    const { rows: account } = await pool.query<{ t: string; n: string }>(
      `select 'conversas' as t, count(*)::text as n from conversations where contact_id = $1
       union all select 'mensagens', count(*)::text from messages where contact_id = $1
       union all select 'negocios', count(*)::text from crm_leads where contact_id = $1
       union all select 'atividades', count(*)::text from crm_lead_activities where contact_id = $1 and type = 'note'
       union all select 'vinculos', count(*)::text from crm_lead_links where target_kind = 'contact' and target_id = $1`,
      [vencedor],
    );
    expect(Object.fromEntries(account.map((r) => [r.t, r.n]))).toEqual({
      conversas: "1",
      mensagens: "1",
      negocios: "1",
      atividades: "1",
      vinculos: "1",
    });


    const { rows: lapide } = await pool.query<{ is_merged_into: string; merged_at: string | null }>(
      "select is_merged_into, merged_at from contacts where id = $1",
      [perdedor],
    );
    expect(lapide).toHaveLength(1);
    expect(lapide[0]!.is_merged_into).toBe(vencedor);
    expect(lapide[0]!.merged_at).not.toBeNull();


    expect(result).toMatchObject({
      contato_id: vencedor,
      repontado: expect.objectContaining({
        "conversations.contact_id": 1,
        "messages.contact_id": 1,
        "crm_leads.contact_id": 1,
        "crm_lead_links.target_id": 1,
      }),
    });
  });

  it("reaches a table created AFTER the function, without new code", async () => {


    await pool.query(
      `create table public.anexos_do_contato_0208 (
         id uuid primary key default gen_random_uuid(),
         organization_id uuid not null references organizations(id) on delete cascade,
         contact_id uuid not null references contacts(id) on delete cascade,
         rotulo text not null
       )`,
    );
    const vencedor = await contact("d0208002-0000-4000-8000-000000000001", {
      telefone: "+5531998966302",
    });
    const perdedor = await contact("d0208002-0000-4000-8000-000000000002", {
      telefone: "+553198966302",
    });
    await pool.query(
      "insert into public.anexos_do_contato_0208 (organization_id, contact_id, rotulo) values ($1, $2, 'contrato.pdf')",
      [ORG, perdedor],
    );

    const result = await merge(vencedor, [perdedor]);

    const { rows } = await pool.query<{ n: string }>(
      "select count(*)::text as n from public.anexos_do_contato_0208 where contact_id = $1",
      [vencedor],
    );
    expect(rows[0]!.n).toBe("1");
    expect(result).toMatchObject({
      repontado: expect.objectContaining({ "anexos_do_contato_0208.contact_id": 1 }),
    });
  });

  it("the loser's WhatsApp starts to fall on the winner — the duplicate does not return", async () => {
    const vencedor = await contact("d0208003-0000-4000-8000-000000000001", {
      nome: "João",
      telefone: "+5531998966303",
    });
    const perdedor = await contact("d0208003-0000-4000-8000-000000000002", {
      lid: "553198966303",
    });

    await merge(vencedor, [perdedor]);



    const { rows } = await pool.query<{ id: string }>(
      "select public.fn_upsert_wa_contact($1, 'lid', null, $2, $3, null) as id",
      [ORG, "553198966303", "553198966303@lid"],
    );
    expect(rows[0]!.id).toBe(vencedor);
  });

  it("completes what the winner lacks and NEVER overwrites what he already had", async () => {
    const vencedor = await contact("d0208004-0000-4000-8000-000000000001", {
      nome: "Nome do atendente",
      telefone: "+5531998966304",
    });
    const perdedor = await contact("d0208004-0000-4000-8000-000000000002", {
      nome: "Nome do WhatsApp",
      email: "cliente@example.com",
      telefone: "+553198966304",
    });
    await pool.query("update contacts set tags = $2 where id = $1", [vencedor, ["vip"]]);
    await pool.query("update contacts set tags = $2 where id = $1", [perdedor, ["import"]]);

    await merge(vencedor, [perdedor]);

    const { rows } = await pool.query<{
      name: string;
      email: string | null;
      phone_number: string;
      tags: string[];
      mesclado_de: unknown;
    }>(
      `select name, email, phone_number, tags, source_metadata->'mesclado_de' as mesclado_de
         from contacts where id = $1`,
      [vencedor],
    );
    expect(rows[0]!.name).toBe("Nome do atendente");
    expect(rows[0]!.email).toBe("cliente@example.com");
    expect(rows[0]!.phone_number).toBe("+5531998966304");
    expect([...rows[0]!.tags].sort()).toEqual(["import", "vip"]);
    expect(rows[0]!.mesclado_de).toEqual([perdedor]);
  });

  it("refuses anonymous contact — L-04 doesn’t get rid of through the back door", async () => {
    const vencedor = await contact("d0208005-0000-4000-8000-000000000001", {
      telefone: "+5531998966305",
    });
    const anonymized = await contact("d0208005-0000-4000-8000-000000000002", {
      anonimizado: true,
    });
    await expect(merge(vencedor, [anonymized])).rejects.toThrow(
      /contato_secundario_indisponivel/,
    );
  });

  it("refuses contact from another organization", async () => {
    const vencedor = await contact("d0208006-0000-4000-8000-000000000001", {
      telefone: "+5531998966306",
    });
    const alheio = await contact("d0208006-0000-4000-8000-000000000002", {
      org: ORGNEIGHBOR,
      telefone: "+5511988880000",
    });
    await expect(merge(vencedor, [alheio])).rejects.toThrow(
      /contato_secundario_indisponivel/,
    );
    const { rows } = await pool.query<{ is_merged_into: string | null }>(
      "select is_merged_into from contacts where id = $1",
      [alheio],
    );
    expect(rows[0]!.is_merged_into).toBeNull();
  });

  it("refuses the main among the secondary", async () => {
    const one = await contact("d0208007-0000-4000-8000-000000000001", {
      telefone: "+5531998966307",
    });
    await expect(merge(one, [one])).rejects.toThrow(/selecao_de_mesclagem_invalida/);
  });

  it("PRC is not reachable by anon key", async () => {
    const { rows } = await pool.query<{ tem: boolean }>(
      `select bool_or(has_function_privilege(g, p.oid, 'execute')) as tem
         from pg_proc p, pg_namespace n, unnest(array['anon','public']) as g
        where p.pronamespace = n.oid and n.nspname = 'public'
          and p.proname = 'fn_mesclar_contatos'`,
    );
    expect(rows[0]!.tem).toBe(false);
  });
});
