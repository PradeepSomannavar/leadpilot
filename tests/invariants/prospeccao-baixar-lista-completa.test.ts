import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { csvDaLista, entraNaLista, resumoDaLista, situacaoDaEmpresa } from "@/lib/prospecting/exportar";
import { lerListaDaCampanha } from "@/lib/prospecting/exportar-leitura";



const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 4,
});


const ORG = "0b4c0000-0000-4000-8000-000000000001";
const ORG_B = "0b4c0000-0000-4000-8000-000000000002";
const CAMPAIGN = "0b4c0000-1111-4000-8000-000000000001";
const SESSION = "0b4c0000-2222-4000-8000-000000000001";

const CONTACT_ANSWERED = "0b4c0000-3333-4000-8000-000000000001";
const CONTACT_APPROACHED = "0b4c0000-3333-4000-8000-000000000002";
const CONTACT_APAGADO = "0b4c0000-3333-4000-8000-000000000003";
const CONTACT_BLOCKED_BY_EXTRA = "0b4c0000-3333-4000-8000-000000000004";
const CONTACT_B_MAIN = "0b4c0000-3333-4000-8000-000000000005";
const CONTACT_B_EXTRA = "0b4c0000-3333-4000-8000-000000000006";

const CONVERSATION_ANSWERED = "0b4c0000-4444-4000-8000-000000000001";
const CONVERSATION_APPROACHED = "0b4c0000-4444-4000-8000-000000000002";


const cand = (n: number) => `0b4c0000-5555-4000-8000-00000000000${n}`;

const TEL = {
  respondeu: "+5511911110001",
  abordada: "+5511911110002",
  apagada: "+5511911110003",

  bloqueadaCandidato: "+551187650004",
  bloqueadaExtra: "+5511987650004",
  vizinhaPrincipal: "+5511911110005",
  vizinhaExtra: "+5511911110006",
  pulada: "+5511911110007",
  falhou: "+5511911110008",
  naFila: "+5511911110009",
};

const TRIED = "2026-11-01T12:00:00Z";

beforeAll(async () => {
  await pool.query(
    `insert into organizations(id,slug,legal_name,display_name) values
       ($1,'lista-a','A','A'), ($2,'lista-b','B','B')`,
    [ORG, ORG_B],
  );
  await pool.query(
    "insert into channel_sessions(id,organization_id,waha_session_name,status,webhook_secret_encrypted) values($1::uuid,$2,$1::text,'WORKING','\\x00')",
    [SESSION, ORG],
  );
  await pool.query(
    `insert into contacts(id,organization_id,name,display_name,phone_number,is_blocked,is_personal) values
       ($1,$7,'Respondeu','Respondeu',$9,false,false),
       ($2,$7,'Abordada','Abordada',$10,false,false),
       ($3,$7,'Apagada','Apagada',$11,false,false),
       ($4,$7,'Bloqueada','Bloqueada','+5511944440004',true,false),
       -- Outra organização, MESMO telefone da vizinha daqui: bloqueado e pessoal.
       ($5,$8,'Vizinha B','Vizinha B',$12,true,true),
       ($6,$8,'Vizinha B extra','Vizinha B extra','+5511955550006',true,true)`,
    [
      CONTACT_ANSWERED,
      CONTACT_APPROACHED,
      CONTACT_APAGADO,
      CONTACT_BLOCKED_BY_EXTRA,
      CONTACT_B_MAIN,
      CONTACT_B_EXTRA,
      ORG,
      ORG_B,
      TEL.respondeu,
      TEL.abordada,
      TEL.apagada,
      TEL.vizinhaPrincipal,
    ],
  );
  await pool.query(
    `insert into contact_phones(organization_id,contact_id,phone_number,tipo) values
       ($1,$2,$3,'celular'), ($4,$5,$6,'celular')`,
    [ORG, CONTACT_BLOCKED_BY_EXTRA, TEL.bloqueadaExtra, ORG_B, CONTACT_B_EXTRA, TEL.vizinhaExtra],
  );
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status,last_inbound_at) values
       ($1,$3,$4,$6,'open',now()), ($2,$3,$5,$6,'open',null)`,
    [CONVERSATION_ANSWERED, CONVERSATION_APPROACHED, ORG, CONTACT_ANSWERED, CONTACT_APPROACHED, SESSION],
  );
  await pool.query(
    "insert into prospecting_campaigns(id,organization_id,request_id,name,search,status) values($1,$2,gen_random_uuid(),'Clínicas','{}','completed')",
    [CAMPAIGN, ORG],
  );
  const row = (
    n: number,
    name: string,
    phone: string,
    status: string,
    extra: { contato?: string; conversa?: string; tentou?: boolean } = {},
  ) => [
    cand(n),
    `place-${n}`,
    phone,
    JSON.stringify({ key: `place-${n}`, name: name, phone: phone }),
    status,
    extra.contato ?? null,
    extra.conversa ?? null,
    extra.tentou ? TRIED : null,
  ];
  const rowsLocal = [
    row(1, "Respondeu Sim", TEL.respondeu, "sent", {
      contato: CONTACT_ANSWERED,
      conversa: CONVERSATION_ANSWERED,
      tentou: true,
    }),
    row(2, "Sem Resposta", TEL.abordada, "sent", {
      contato: CONTACT_APPROACHED,
      conversa: CONVERSATION_APPROACHED,
      tentou: true,
    }),

    row(3, "Apagada LGPD", TEL.apagada, "skipped"),
    row(4, "Bloqueada Extra", TEL.bloqueadaCandidato, "skipped"),
    row(5, "Vizinha Principal", TEL.vizinhaPrincipal, "new"),
    row(6, "Vizinha Extra", TEL.vizinhaExtra, "new"),
    row(7, "Pulada Triagem", TEL.pulada, "skipped"),
    row(8, "Falhou Sem Envio", TEL.falhou, "failed", { tentou: true }),
    row(9, "Na Fila", TEL.naFila, "queued"),
  ];
  for (const values of rowsLocal)
    await pool.query(
      `insert into prospecting_candidates(id,organization_id,campaign_id,place_id,phone,data,status,contact_id,conversation_id,attempted_at)
       values($1,$9,$10,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
      [...values, ORG, CAMPAIGN],
    );
  await pool.query("select public.fn_lgpd_cascade_redact_contact($1,$2,gen_random_uuid())", [
    ORG,
    CONTACT_APAGADO,
  ]);
});
afterAll(() => pool.end());

describe("the campaign list in a real bank", () => {
  it("the seed was valid: the deleted line was suppressed and there was no telephone", async () => {
    const { rows } = await pool.query(
      "select phone, contact_id, suppression_salt is not null as suprimida from prospecting_candidates where id=$1",
      [cand(3)],
    );
    expect(rows[0]).toEqual({ phone: null, contact_id: null, suprimida: true });
  });

  it("the summary only tells what this organization is about, with the right reason", async () => {
    const list = await lerListaDaCampanha(pool, ORG, CAMPAIGN);
    expect(resumoDaLista(list)).toEqual({
      total: 9,


      nao_abordadas: 3,
      todas: 7,
      fora_da_lista: { dados_apagados: 1, pediu_para_parar: 1, ficha_pessoal: 0 },
    });
  });

  it("the entire list takes each company with the situation that the bank confirms", async () => {
    const list = await lerListaDaCampanha(pool, ORG, CAMPAIGN);
    const leave = list.filter((c) => entraNaLista(c, "todas"));
    expect(leave.map((c) => [c.data.name, situacaoDaEmpresa(c)])).toEqual([
      ["Respondeu Sim", "respondeu"],
      ["Sem Resposta", "abordada"],
      ["Vizinha Principal", "not contacted"],
      ["Vizinha Extra", "not contacted"],
      ["Pulada Triagem", "out of the queue"],
      ["Falhou Sem Envio", "send not confirmed"],
      ["Na Fila", "not contacted"],
    ]);
    const csv = csvDaLista(leave, { comSituacao: true });
    expect(csv).not.toContain("Bloqueada Extra");
    expect(csv).not.toContain(TEL.bloqueadaCandidato);
    expect(csv).not.toContain("Apagada");
    expect(csv).not.toContain(TEL.apagada);
  });

  it("the list of those not addressed also does not include those who were vetoed", async () => {
    const list = await lerListaDaCampanha(pool, ORG, CAMPAIGN);
    expect(list.filter((c) => entraNaLista(c, "nao_abordadas")).map((c) => c.data.name)).toEqual([
      "Vizinha Principal",
      "Vizinha Extra",
      "Na Fila",
    ]);
  });

  it("another organization, knowing the campaign id, does not read anything", async () => {
    expect(await lerListaDaCampanha(pool, ORG_B, CAMPAIGN)).toEqual([]);
  });
});
