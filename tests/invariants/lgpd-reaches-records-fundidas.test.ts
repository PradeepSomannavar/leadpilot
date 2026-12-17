import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "92430000-0000-4000-8000-00000000000a";
const NEIGHBOR = "92430000-0000-4000-8000-00000000000b";
const MEMBER = "92430000-1111-4000-8000-000000000001";
const READER = "92430000-1111-4000-8000-000000000002";

let seq = 0;
function newId(): string {
  seq += 1;
  return `92430000-2222-4000-8000-${String(seq).padStart(12, "0")}`;
}
let seqPhone = 0;

function newPhone(): string {
  seqPhone += 1;
  return `+55119${String(10000000 + seqPhone)}`;
}

function create(org: string, name: string, phone: string | null, lid?: string): string {
  const id = newId();
  const t = phone === null ? "null" : `'${phone}'`;
  const goal = lid ? `'{"waha_lid":"${lid}"}'` : "'{}'";
  sql(`insert into public.contacts (id, organization_id, name, display_name, phone_number, source_metadata)
       values ('${id}', '${org}', '${name}', '${name}', ${t}, ${goal});`);
  return id;
}

function fundida(filha: string, mae: string): void {
  sql(`update public.contacts set is_merged_into = '${mae}', merged_at = now() where id = '${filha}';`);
}

function cascata(org: string, contact: string): void {
  sql(`select public.fn_lgpd_cascade_redact_contact('${org}', '${contact}', null);`);
}

const PIPELINE = "92430000-3333-4000-8000-000000000001";
const STAGE = "92430000-3333-4000-8000-000000000002";


function withPhotoEAttachment(contact: string): { foto: string; anexo: string; lead: string } {
  const lead = newId();
  const photo = `${ORG}/avatars/${contact}.jpg`;
  const attachment = `${ORG}/leads/${lead}/comprovante/${lead}.pdf`;
  sql(`
    update public.contacts set avatar_storage_path = '${photo}', avatar_updated_at = now() where id = '${contact}';
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
      values ('${lead}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negócio', '${contact}');
    insert into public.crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
      values ('${ORG}', '${lead}', 'comprovante', 'x.pdf', '${attachment}');
  `);
  return { foto: photo, anexo: attachment, lead };
}

function withoutPointerEWithQueue(contact: string, target: { foto: string; anexo: string; lead: string }): void {
  expect(sql(`select avatar_storage_path is null from public.contacts where id = '${contact}';`)).toBe("t");
  expect(sql(`select count(*) from public.crm_lead_attachments where lead_id = '${target.lead}';`)).toBe("0");
  expect(
    sql(`select status from public.storage_redaction_queue
          where bucket = 'whatsapp-media' and object_path = '${target.foto}';`),
    "a foto não entrou na fila",
  ).toBe("pending");
  expect(
    sql(`select status from public.storage_redaction_queue
          where bucket = 'internal-media' and object_path = '${target.anexo}';`),
    "o anexo não entrou na fila",
  ).toBe("pending");
}

interface State {
  anonimizada: boolean;
  nome: string | null;
  telefone: string | null;
  lid: string | null;
  quando: string | null;
}

function state(id: string): State {
  const out = sql(`select row_to_json(x) from (
    select is_anonymized as anonimizada, name as nome, phone_number as telefone, wa_lid as lid, anonymized_at as quando
      from public.contacts where id = '${id}') x;`);
  return JSON.parse(out) as State;
}

function deletedOfTruth(id: string): void {
  const e = state(id);
  expect(e.anonimizada, `ficha ${id} não foi anonimizada`).toBe(true);
  expect(e.nome).toMatch(/^Cliente Anonimizado/);
  expect(e.telefone).toBeNull();
  expect(e.lid).toBeNull();
}

function booked(org: string, phone: string | null, lid: string | null): string {
  const t = phone === null ? "null" : `'${phone}'`;
  const l = lid === null ? "null" : `'${lid}'`;
  return sql(`select public.fn_titular_apagado_a_pedido('${org}', ${t}, ${l});`);
}

function auditoriasOf(id: string): string {
  return sql(`select count(*) from public.api_audit_log
               where action = 'lgpd.redact_executed' and resource_id = '${id}';`);
}


const TAG = "$fichas_absorvidas$";
function blockOfDate(file: string): string {
  const text = readFileSync(join(process.cwd(), "supabase", ...file.split("/")), "utf8");
  const start = text.indexOf(`do ${TAG}`);
  const end = text.lastIndexOf(TAG);
  expect(start, `bloco de dados ausente em ${file}`).toBeGreaterThan(-1);
  return text.slice(start, end + TAG.length) + ";";
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${MEMBER}', 'fichas-fundidas@invariant.test'),
      ('${READER}', 'fichas-fundidas-leitor@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'fichas-fundidas-a', 'Fundidas A', 'Fundidas A'),
      ('${NEIGHBOR}', 'fichas-fundidas-b', 'Fundidas B', 'Fundidas B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${MEMBER}', '${ORG}', 'admin', now()), ('${READER}', '${ORG}', 'viewer', now()) on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINE}', '${ORG}', 'Funil', 'fichas-fundidas') on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo', 1000) on conflict do nothing;
  `);
});

describe("the cascade reaches the absorbed chips", () => {
  it("real merger followed by the cascade in the record that remains: the absorbed one leaves anonymized", () => {
    const stays = create(ORG, "Fica Real", newPhone());
    const leaves = create(ORG, "Sai Real", newPhone(), "924300001@lid");
    sql(`select public.fn_mesclar_contatos('${ORG}', '${stays}', array['${leaves}']::uuid[]);`);
    expect(state(leaves).nome, "CONTROLE: a fusão real deixa a lápide em claro").toBe("Sai Real");

    cascata(ORG, stays);

    deletedOfTruth(stays);
    deletedOfTruth(leaves);
    expect(auditoriasOf(leaves), "cada ficha alcançada deixa a própria linha de auditoria").toBe("1");
    expect(
      sql(`select metadata ->> 'ficha_de_origem' from public.api_audit_log
            where action = 'lgpd.redact_executed' and resource_id = '${leaves}';`),
      "a linha da absorvida diz de qual ficha veio",
    ).toBe(stays);
  });

  it("the tombstone that is the only one to keep the number leaves its mark", () => {
    const phone = newPhone();
    const stays = create(ORG, "Fica Antiga", newPhone());
    const leaves = create(ORG, "Sai Antiga", phone, "924300002@lid");
    fundida(leaves, stays);
    expect(booked(ORG, phone, null), "CONTROLE: antes não há marca").toBe("f");

    cascata(ORG, stays);

    expect(booked(ORG, phone, null)).toBe("t");
    expect(booked(ORG, null, "924300002")).toBe("t");
    expect(booked(NEIGHBOR, phone, null), "a marca é da organização").toBe("f");
  });

  it("current: reaches the plug absorbed by the absorbed", () => {
    const phone = newPhone();
    const stays = create(ORG, "Fica Corrente", newPhone());
    const mid = create(ORG, "Meio Corrente", newPhone());
    const ponta = create(ORG, "Ponta Corrente", phone);
    fundida(mid, stays);
    fundida(ponta, mid);

    cascata(ORG, stays);

    deletedOfTruth(mid);
    deletedOfTruth(ponta);
    expect(booked(ORG, phone, null)).toBe("t");
  });

  it("cycle on the hands ends, and each token is anonymized once", () => {
    const a = create(ORG, "Ciclo A", newPhone());
    const b = create(ORG, "Ciclo B", newPhone());
    fundida(a, b);
    fundida(b, a);

    cascata(ORG, a);

    deletedOfTruth(a);
    deletedOfTruth(b);
    expect(auditoriasOf(a)).toBe("1");
    expect(auditoriasOf(b)).toBe("1");
  });

  it("by the card button, in the session of the person who clicked, the reach is the same", () => {
    const stays = create(ORG, "Fica Botao", newPhone());
    const leaves = create(ORG, "Sai Botao", newPhone());
    fundida(leaves, stays);
    const claims = JSON.stringify({ sub: MEMBER, aal: "aal2", role: "authenticated" });

    sql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '${claims}', true);
      select public.fn_lgpd_anonymize_contact('${ORG}', '${stays}');
      commit;
    `);

    deletedOfTruth(leaves);
    expect(
      sql(`select actor_user_id from public.api_audit_log
            where action = 'lgpd.redact_executed' and resource_id = '${leaves}';`),
      "a linha da absorvida nomeia quem clicou",
    ).toBe(MEMBER);
    expect(
      sql(`select metadata ->> 'ficha_de_origem' from public.api_audit_log
            where action = 'lgpd.redact_executed' and resource_id = '${leaves}';`),
    ).toBe(stays);
  });

  it("the absorbed file with photo and attachment leaves no pointer, and the files enter the queue", () => {
    const stays = create(ORG, "Fica Foto", newPhone());
    const leaves = create(ORG, "Sai Foto", newPhone());
    fundida(leaves, stays);
    const target = withPhotoEAttachment(leaves);

    const result = sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${stays}', null) -> 'counts' ->> 'fichas_absorvidas';`);

    expect(result).toBe("1");
    withoutPointerEWithQueue(leaves, target);
  });

  it("the form that received the order also comes out without a photo and without an attachment", () => {
    const stays = create(ORG, "Fica Propria Foto", newPhone());
    const target = withPhotoEAttachment(stays);

    cascata(ORG, stays);

    withoutPointerEWithQueue(stays, target);
  });

  it("fusion and anonymization are recorded by the server, not the session", () => {
    const target = create(ORG, "Ficha A Sessao", newPhone());
    const colleague = create(ORG, "Ficha B Sessao", newPhone());
    const claims = JSON.stringify({ sub: READER, aal: "aal2", role: "authenticated" });
    const member = (dml: string): string => {
      try {
        sql(`
          begin;
          set local role authenticated;
          select set_config('request.jwt.claims', '${claims}', true);
          ${dml};
          commit;
        `);
        return "";
      } catch (err) {
        return (err as { stderr?: string }).stderr ?? String(err);
      }
    };

    for (const dml of [
      `update public.contacts set is_merged_into = '${target}' where id = '${colleague}'`,
      `update public.contacts set merged_at = now() where id = '${colleague}'`,
      `update public.contacts set anonymized_at = now() where id = '${target}'`,
      `update public.contacts set is_anonymized = true, anonymized_at = now() where id = '${target}'`,
    ]) {
      expect(member(dml), dml).toContain("contacts_fusao_e_anonimizacao_so_pelo_servidor");
    }
    expect(member(`update public.contacts set display_name = 'Editado' where id = '${colleague}'`), "CONTROLE: a edição comum segue").toBe("");

    expect(state(target)).toMatchObject({ anonimizada: false, nome: "Ficha A Sessao" });

    cascata(ORG, target);

    expect(state(colleague)).toMatchObject({ anonimizada: false, nome: "Ficha B Sessao" });
    expect(auditoriasOf(colleague)).toBe("0");
  });

  it("the range is from the waterfall: turning the column outside of it does not cross the fusion", () => {
    const origin = create(ORG, "Origem Virada", newPhone());
    const absorbed = create(ORG, "Absorvida Virada", newPhone());
    fundida(absorbed, origin);

    sql(`update public.contacts set is_anonymized = true, anonymized_at = now() where id = '${origin}';`);

    expect(state(absorbed)).toMatchObject({ anonimizada: false, nome: "Absorvida Virada" });
  });

  it("photo outside the exact path releases the pointer and does not enter the queue", () => {
    const other = create(ORG, "Dona da Foto", newPhone());
    const stays = create(ORG, "Fica Caminho", newPhone());
    const paths = [
      `${ORG}/avatars/${other}.jpg`,
      `${ORG}/avatars/../${other}.jpg`,
      `${ORG}/x/${stays}.jpg`,
      `${NEIGHBOR}/avatars/${other}.jpg`,
    ];

    for (const path of paths) {
      const contact = create(ORG, "Com Caminho Fora", newPhone());
      sql(`update public.contacts set avatar_storage_path = '${path}' where id = '${contact}';`);
      cascata(ORG, contact);
      expect(sql(`select avatar_storage_path is null from public.contacts where id = '${contact}';`)).toBe("t");
      expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${path}';`), path).toBe("0");
    }
  });

  it("queue line with the same path under another organization becomes this one, pending", () => {
    const contact = create(ORG, "Fila Vizinha", newPhone());
    const target = withPhotoEAttachment(contact);
    sql(`
      insert into public.storage_redaction_queue (organization_id, bucket, object_path, status, processed_at) values
        ('${NEIGHBOR}', 'whatsapp-media', '${target.foto}', 'deleted', now()),
        ('${NEIGHBOR}', 'internal-media', '${target.anexo}', 'deleted', now());
    `);

    cascata(ORG, contact);

    withoutPointerEWithQueue(contact, target);
    expect(
      sql(`select count(*) from public.storage_redaction_queue
            where object_path in ('${target.foto}', '${target.anexo}') and organization_id = '${ORG}';`),
    ).toBe("2");
  });

  it("terminal line of the queue returns to a pending one, in the photo and in the annex", () => {
    const stays = create(ORG, "Fica Terminal", newPhone());
    const target = withPhotoEAttachment(stays);
    sql(`
      insert into public.storage_redaction_queue (organization_id, bucket, object_path, status, attempts, processed_at, error_message) values
        ('${ORG}', 'whatsapp-media', '${target.foto}', 'deleted', 1, now(), null),
        ('${ORG}', 'internal-media', '${target.anexo}', 'failed', 3, now(), 'erro antigo');
    `);

    cascata(ORG, stays);

    withoutPointerEWithQueue(stays, target);
    expect(
      sql(`select attempts, processed_at is null, error_message is null from public.storage_redaction_queue
            where object_path = '${target.anexo}';`),
    ).toBe("0|t|t");
  });

  it("business only connected by crm_lead_links keeps attachments, and the count tells how many", () => {
    const stays = create(ORG, "Fica Ligado", newPhone());
    const owner = create(ORG, "Dono do Negocio", newPhone());
    const enabled = withPhotoEAttachment(owner);
    const own = withPhotoEAttachment(stays);
    sql(`insert into public.crm_lead_links (organization_id, lead_id, target_kind, target_id, link_kind) values
           ('${ORG}', '${enabled.lead}', 'contact', '${stays}', 'related'),
           ('${ORG}', '${enabled.lead}', 'contact', '${stays}', 'primary');`);

    const counts = JSON.parse(
      sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${stays}', null) -> 'counts';`),
    ) as Record<string, number>;

    expect(counts.crm_lead_attachments_mantidos).toBe(1);
    expect(counts.crm_lead_attachments).toBe(1);
    expect(sql(`select count(*) from public.crm_lead_attachments where lead_id = '${enabled.lead}';`)).toBe("1");
    expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${enabled.anexo}';`)).toBe("0");
    expect(sql(`select count(*) from public.crm_lead_attachments where lead_id = '${own.lead}';`)).toBe("0");
    expect(
      sql(`select status from public.storage_redaction_queue where bucket = 'internal-media' and object_path = '${own.anexo}';`),
    ).toBe("pending");
  });

  it("pointer without merged_at is not fusion: the cascade does not reach the token", () => {
    const stays = create(ORG, "Fica Sem Data", newPhone());
    const withoutDate = create(ORG, "Sem Data", newPhone());
    const mid = create(ORG, "Meio Com Data", newPhone());
    const belowWithoutDate = create(ORG, "Abaixo Sem Data", newPhone());
    fundida(mid, stays);
    sql(`update public.contacts set is_merged_into = '${stays}' where id = '${withoutDate}';
         update public.contacts set is_merged_into = '${mid}' where id = '${belowWithoutDate}';`);

    cascata(ORG, stays);

    deletedOfTruth(mid);
    expect(state(withoutDate)).toMatchObject({ anonimizada: false, nome: "Sem Data" });
    expect(state(belowWithoutDate)).toMatchObject({ anonimizada: false, nome: "Abaixo Sem Data" });
  });

  it("Message media with path outside the organization does not enter the queue", () => {
    const contact = create(ORG, "Midia Fora", newPhone());
    const session = newId();
    const conversation = newId();
    const own = `${ORG}/${conversation}/propria.jpg`;
    const outside = `${NEIGHBOR}/${conversation}/fora.jpg`;
    sql(`
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${session}', '${ORG}', 'sessao-${session}', '\\x00'::bytea);
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${conversation}', '${ORG}', '${contact}', '${session}', 'open');
      insert into public.messages
        (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, media_storage_path)
        values ('${ORG}', '${conversation}', '${session}', '${contact}', 'image', 'inbound', 'received', 'crm', 'a', '${own}'),
               ('${ORG}', '${conversation}', '${session}', '${contact}', 'image', 'inbound', 'received', 'crm', 'b', '${outside}');
    `);

    const averageLocal = sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${contact}', null) -> 'media_paths';`);

    expect(JSON.parse(averageLocal)).toEqual([own]);
    expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${outside}';`)).toBe("0");
    expect(
      sql(`select status from public.storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${own}';`),
    ).toBe("pending");
  });

  it("long current does not drain the battery, and the deepest one turns over first", () => {
    const SIZE = 200;
    const root = create(ORG, "Raiz Longa", null);
    const ids = Array.from({ length: SIZE }, () => newId());
    sql(
      `insert into public.contacts (id, organization_id, name) values ${ids.map((id) => `('${id}', '${ORG}', 'Elo')`).join(",")};
       update public.contacts set is_merged_into = '${root}', merged_at = now() where id = '${ids[0]}';
       ${ids.slice(1).map((id, i) => `update public.contacts set is_merged_into = '${ids[i]}', merged_at = now() where id = '${id}';`).join("\n")}`,
    );

    cascata(ORG, root);

    expect(
      sql(`select count(*) from public.contacts where id = any (array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[]) and is_anonymized;`),
    ).toBe(String(SIZE));
  }, 240_000);

  it("the session does not create a record with fusion or anonymization, and creates the common", () => {
    const target = create(ORG, "Alvo Criacao", newPhone());
    const claims = JSON.stringify({ sub: READER, aal: "aal2", role: "authenticated" });
    const insert = (columns: string, values: string): string => {
      try {
        sql(`
          begin;
          set local role authenticated;
          select set_config('request.jwt.claims', '${claims}', true);
          insert into public.contacts (organization_id, name${columns}) values ('${ORG}', 'Criada'${values});
          commit;
        `);
        return "";
      } catch (err) {
        return (err as { stderr?: string }).stderr ?? String(err);
      }
    };
    for (const [columns, values] of [
      [", is_merged_into", `, '${target}'`],
      [", merged_at", ", now()"],
      [", anonymized_at", ", now()"],
      [", is_anonymized, anonymized_at", ", true, now()"],
    ] as const) {
      expect(insert(columns, values), columns).toContain("contacts_fusao_e_anonimizacao_so_pelo_servidor");
    }
    expect(insert("", ""), "CONTROLE: a criação comum segue").toBe("");
  });

  it("the session only reads the queue, and no invoker function writes to it", () => {
    expect(
      sql(`select has_table_privilege('authenticated', 'public.storage_redaction_queue', 'select'),
                  has_table_privilege('authenticated', 'public.storage_redaction_queue', 'insert'),
                  has_table_privilege('authenticated', 'public.storage_redaction_queue', 'update'),
                  has_table_privilege('authenticated', 'public.storage_redaction_queue', 'delete'),
                  has_table_privilege('authenticated', 'public.storage_redaction_queue', 'truncate');`),
    ).toBe("t|f|f|f|f");
    expect(
      sql(`select coalesce(string_agg(p.proname, ',' order by p.proname), '')
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and not p.prosecdef
              and p.prosrc ~* '(insert into|update|delete from)\\s+(public\\.)?storage_redaction_queue';`),
    ).toBe("");
  });

  it("the media of the absorbed messages enters the queue", () => {
    const stays = create(ORG, "Fica Midia", newPhone());
    const leaves = create(ORG, "Sai Midia", newPhone());
    fundida(leaves, stays);
    const session = newId();
    const conversation = newId();
    const average = `${ORG}/${conversation}/x.jpg`;
    sql(`
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${session}', '${ORG}', 'sessao-${session}', '\\x00'::bytea);
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${conversation}', '${ORG}', '${leaves}', '${session}', 'open');
      insert into public.messages
        (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, media_storage_path)
        values ('${ORG}', '${conversation}', '${session}', '${leaves}', 'image', 'inbound', 'received', 'crm', 'foto', '${average}');
    `);

    cascata(ORG, stays);

    expect(
      sql(`select status from public.storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${average}';`),
    ).toBe("pending");
  });

  it("repeating the cascade does not rewrite anything in the absorbed", () => {
    const stays = create(ORG, "Fica Repete", newPhone());
    const leaves = create(ORG, "Sai Repete", newPhone());
    fundida(leaves, stays);
    cascata(ORG, stays);
    const before = state(leaves);

    cascata(ORG, stays);

    expect(state(leaves)).toEqual(before);
    expect(auditoriasOf(leaves)).toBe("1");
  });

  it("cannot reach a live record, a neighbor with the same number, or a pointer from another organization", () => {
    const phone = newPhone();
    const stays = create(ORG, "Fica Vizinha", newPhone());
    const leaves = create(ORG, "Sai Vizinha", phone);
    const live = create(ORG, "Viva Mesma Org", newPhone());
    const staysNeighbor = create(NEIGHBOR, "Fica em B", newPhone());
    const leavesNeighbor = create(NEIGHBOR, "Sai em B", phone);
    const pointerCrossed = create(NEIGHBOR, "Cruzado em B", newPhone());
    const crossedBelow = create(NEIGHBOR, "Cruzado Abaixo em B", newPhone());
    fundida(leaves, stays);
    fundida(leavesNeighbor, staysNeighbor);
    fundida(pointerCrossed, stays);
    fundida(crossedBelow, leaves);

    cascata(ORG, stays);

    deletedOfTruth(leaves);
    expect(state(live)).toMatchObject({ anonimizada: false, nome: "Viva Mesma Org" });
    expect(state(staysNeighbor)).toMatchObject({ anonimizada: false, nome: "Fica em B" });
    expect(state(leavesNeighbor)).toMatchObject({ anonimizada: false, nome: "Sai em B", telefone: phone });
    expect(state(pointerCrossed)).toMatchObject({ anonimizada: false, nome: "Cruzado em B" });
    expect(state(crossedBelow)).toMatchObject({ anonimizada: false, nome: "Cruzado Abaixo em B" });
    expect(booked(NEIGHBOR, phone, null)).toBe("f");
  });

  it("the waterfall remains out of reach of the browser", () => {
    const fn = "'public.fn_lgpd_cascade_redact_contact(uuid,uuid,uuid)'";
    expect(
      sql(`select has_function_privilege('anon', ${fn}, 'execute'),
                  has_function_privilege('authenticated', ${fn}, 'execute');`),
    ).toBe("f|f");
  });
});

describe("the data block catches up with what was left behind", () => {
  it("baseline and migration bring the same block", () => {
    expect(blockOfDate("baseline.sql")).toBe(
      blockOfDate("migrations/20261111031952_9243_anonimizar_alcanca_fichas_fundidas.sql"),
    );
  });

  it("baseline and migration bring the same functions and triggers", () => {
    const START = "-- Põe um arquivo na fila de remoção.";
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const migration = readFileSync(
      join(process.cwd(), "supabase", "migrations", "20261111031952_9243_anonimizar_alcanca_fichas_fundidas.sql"),
      "utf8",
    );
    const inBaseline = baseline.slice(baseline.indexOf(START), baseline.indexOf("-- ---- VARREDURA anon:"));
    const inMigration = migration.slice(migration.indexOf(START), migration.indexOf(`do ${TAG}`));
    expect(inBaseline.length, "CONTROLE: o trecho foi achado").toBeGreaterThan(1000);
    expect(inBaseline.trim()).toBe(inMigration.trim());
  });

  it("anonymizes descendants of those who are already anonymized, leaves a mark, and repeating it doesn't change anything", () => {
    const phone = newPhone();
    const phoneMedium = newPhone();
    const stays = create(ORG, "Fica Velha", newPhone());
    cascata(ORG, stays);

    const direct = create(ORG, "Direta Velha", phone);
    const mid = create(ORG, "Meio Velho", phoneMedium);
    const ponta = create(ORG, "Ponta Velha", newPhone());
    fundida(direct, stays);
    fundida(mid, stays);
    fundida(ponta, mid);

    const alreadyAnonymizedMedium = create(ORG, "Ja Anonimizada", newPhone());
    cascata(ORG, alreadyAnonymizedMedium);
    const belowOfAnonymized = create(ORG, "Abaixo Velha", newPhone());
    fundida(alreadyAnonymizedMedium, stays);
    fundida(belowOfAnonymized, alreadyAnonymizedMedium);

    const withFiles = create(ORG, "Com Arquivos Velha", newPhone());
    const files = withPhotoEAttachment(withFiles);
    fundida(withFiles, stays);

    const live = create(ORG, "Viva Velha", newPhone());
    const lapideOfLive = create(ORG, "Lapide de Viva", newPhone());
    fundida(lapideOfLive, live);

    const staysInB = create(NEIGHBOR, "Fica Velha B", newPhone());
    cascata(NEIGHBOR, staysInB);
    const cruzadaOf = create(ORG, "Cruzada Velha", newPhone());
    fundida(cruzadaOf, staysInB);

    const pathOfOther = `${NEIGHBOR}/avatars/${newId()}.jpg`;
    const pathOwn = `${ORG}/avatars/${newId()}.jpg`;
    const pointerWithoutDate = create(ORG, "Velha Sem Data", newPhone());
    sql(`update public.contacts set is_merged_into = '${stays}' where id = '${pointerWithoutDate}';`);
    const pathsOut = [
      pathOfOther,
      `sem-organizacao/${newId()}.jpg`,
      `${newId()}/x.jpg`,
      `/${ORG}/${newId()}.jpg`,
      `${ORG}/../${NEIGHBOR}/${newId()}.jpg`,
      `${ORG}/./${newId()}.jpg`,
      `${ORG}//${newId()}.jpg`,
      `${ORG}/pasta\\${newId()}.jpg`,
    ];
    sql(`
      insert into public.storage_redaction_queue (organization_id, bucket, object_path) values
        ${[pathOwn, ...pathsOut].map((c) => `('${ORG}', 'whatsapp-media', '${c}')`).join(",\n")};
    `);

    expect(booked(ORG, phone, null), "CONTROLE: antes do bloco não há marca").toBe("f");
    expect(state(direct).anonimizada, "CONTROLE: antes do bloco está em claro").toBe(false);

    const block = blockOfDate("baseline.sql");
    sql(block);

    for (const f of [direct, mid, ponta, belowOfAnonymized, withFiles]) deletedOfTruth(f);
    withoutPointerEWithQueue(withFiles, files);
    expect(state(pointerWithoutDate)).toMatchObject({ anonimizada: false, nome: "Velha Sem Data" });
    for (const path of pathsOut) {
      expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${path}';`), path).toBe("0");
    }
    expect(sql(`select count(*) from public.storage_redaction_queue where object_path = '${pathOwn}';`)).toBe("1");
    expect(booked(ORG, phone, null)).toBe("t");
    expect(booked(ORG, phoneMedium, null)).toBe("t");
    expect(state(live)).toMatchObject({ anonimizada: false, nome: "Viva Velha" });
    expect(state(lapideOfLive)).toMatchObject({ anonimizada: false, nome: "Lapide de Viva" });
    expect(state(cruzadaOf), "ponteiro entre organizações não é seguido").toMatchObject({
      anonimizada: false,
      nome: "Cruzada Velha",
    });

    const brands = sql(`select count(*) from public.lgpd_marcas_de_apagamento;`);
    const audit = sql(`select count(*) from public.api_audit_log where action = 'lgpd.redact_executed';`);
    const when = state(direct).quando;
    sql(block);
    expect(sql(`select count(*) from public.lgpd_marcas_de_apagamento;`)).toBe(brands);
    expect(sql(`select count(*) from public.api_audit_log where action = 'lgpd.redact_executed';`)).toBe(audit);
    expect(state(direct).quando).toBe(when);
  });
});
