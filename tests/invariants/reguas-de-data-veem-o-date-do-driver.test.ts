import { readFileSync } from "node:fs";
import path from "node:path";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  CHEGADA,
  CHEGADA_MS,
  CHEGADA_TEXTO,
  FORA_DA_LISTA,
  IDS_DO_CASO,
  linhasQueRamoamPorDate,
  reguasDeData,
  sitiosQueRamoamPorDate,
} from "./reguas-de-data";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const { organizacao: ORG, contato: CONTACT, sessao: SESSION, conversa: CONV } = IDS_DO_CASO;


const REGUAS = reguasDeData(pool);

const REGUAS_OF_VALUE = REGUAS.filter((r) => r.entrada === "valor");

interface RowOfDate {
  tipo: string;
  created_at: Date;
}

async function readStampOfArrival(customer: pg.Pool | pg.PoolClient = pool): Promise<RowOfDate> {
  const { rows } = await customer.query<RowOfDate>(
    `select pg_typeof(created_at)::text as tipo, created_at
       from messages
      where organization_id = $1 and conversation_id = $2
      order by created_at desc
      limit 1`,
    [ORG, CONV],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("fixture ausente: nenhuma mensagem na conversa");
  return row;
}

describe("repository date rulers see the `Date` that the driver delivers", () => {
  beforeAll(async () => {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1,'reguas-de-data','Réguas de Data','Réguas de Data') on conflict (id) do nothing`,
      [ORG],
    );
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1,$2,'reguas-de-data-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
      [SESSION, ORG],
    );
  });

  beforeEach(async () => {
    await pool.query("delete from messages where organization_id = $1", [ORG]);
    await pool.query("delete from conversations where organization_id = $1", [ORG]);
    await pool.query("delete from contacts where organization_id = $1", [ORG]);
    await pool.query(
      `insert into contacts (id, organization_id, name, phone_number)
       values ($1,$2,'Cliente de teste','+5511900000000')`,
      [CONTACT, ORG],
    );
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1,$2,$3,$4,'ai_handling',false)`,
      [CONV, ORG, CONTACT, SESSION],
    );
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, media_url, media_mime, media_derived_status, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'audio','inbound','delivered',null,$6,'audio/ogg',null,'external_device',$7,$7)`,
      [crypto.randomUUID(), ORG, CONV, SESSION, CONTACT, "https://cdn.example/audio.ogg", CHEGADA],
    );
  });

  afterAll(async () => {
    await pool.query("delete from messages where organization_id = $1", [ORG]);
    await pool.query("delete from conversations where organization_id = $1", [ORG]);
    await pool.query("delete from contacts where organization_id = $1", [ORG]);
    await pool.end();
  });

  it("MEASUREMENT 0: the column is `timestamptz` and the driver delivers it as `Date`, at the same time", async () => {
    const row = await readStampOfArrival();
    expect(row.tipo).toBe("timestamp with time zone");
    expect(row.created_at).toBeInstanceOf(Date);
    expect(row.created_at.toISOString()).toBe(CHEGADA);


    expect(row.created_at.getTime()).toBe(CHEGADA_MS);
  });

  it("MEASUREMENT 1: Postgres SESSION time zone does not shift the instant the driver delivers", async () => {
    const customer = await pool.connect();
    try {
      await customer.query("set time zone 'America/Sao_Paulo'");
      const row = await readStampOfArrival(customer);
      expect(row.created_at).toBeInstanceOf(Date);
      expect(row.created_at.getTime()).toBe(CHEGADA_MS);
      expect(row.created_at.toISOString()).toBe(CHEGADA);
    } finally {
      await customer.query("reset time zone");
      customer.release();
    }
  });

  it("the list is not hollow and does not repeat a ruler", () => {
    expect(REGUAS.length).toBeGreaterThanOrEqual(10);
    const names = REGUAS.map((r) => r.nome);
    expect(new Set(names).size).toBe(names.length);


    expect(names).toContain("instanteDoBanco");
  });

  it.each(REGUAS.map((r) => [r.nome, r] as const))(
    "the ruler `%s` SEES the moment the driver delivered",
    async (name, rule) => {

      const { created_at } = await readStampOfArrival();
      expect(await rule.exercitar(created_at)).toBe(true);
    },
  );

  it.each(REGUAS_OF_VALUE.map((r) => [r.nome, r] as const))(
    "the `%s` ruler continues to accept the ISO string from the REST client",
    async (name, rule) => {


      expect(await rule.exercitar(CHEGADA_TEXTO)).toBe(true);
    },
  );

  it.each(REGUAS_OF_VALUE.map((r) => [r.nome, r] as const))(
    "the ruler `%s` treats `null`/`undefined` as today: it does not see any instant and does not launch",
    async (name, rule) => {


      await expect(Promise.resolve(rule.exercitar(null))).resolves.toBe(false);
      await expect(Promise.resolve(rule.exercitar(undefined))).resolves.toBe(false);
    },
  );

  it("every production file that branches through `instanceof Date` is declared", () => {
    const declared = new Set(REGUAS.map((r) => r.onde.split(":")[0]));
    const isentos = new Set(FORA_DA_LISTA.map((f) => f.arquivo));
    const sitios = sitiosQueRamoamPorDate();

    expect(sitios.length, "a varredura não achou site nenhum — instrumento quebrado").toBeGreaterThan(
      10,
    );

    const notDeclared = sitios
      .filter((s) => !declared.has(s.arquivo) && !isentos.has(s.arquivo))
      .map((s) => `${s.arquivo}:${s.linhas.join(",")}`);

    expect(
      notDeclared,
      "régua de data que trata os dois transportes nasceu fora da lista ÚNICA. " +
        "Se ela lê data de armazenamento e decide algo, entre na lista " +
        "(`tests/invariants/reguas-de-data.ts`) e ganhe cobertura aqui; " +
        "se não é régua de leitura, isente em FORA_DA_LISTA com o motivo medido.",
    ).toEqual([]);
  });

  it("exemption whose file stopped branching due to `Date` fails: debt paid, remove entry", () => {
    const sitios = new Set(sitiosQueRamoamPorDate().map((s) => s.arquivo));
    const pagas = FORA_DA_LISTA.filter((f) => !sitios.has(f.arquivo)).map((f) => f.arquivo);
    expect(pagas, "o motivo desta isenção não vale mais — apague a linha de FORA_DA_LISTA").toEqual(
      [],
    );
  });

  it("each ruler in the list is still declared in `arquivo:linha` (`onde`)", () => {
    const broken: string[] = [];
    for (const rule of REGUAS) {
      const [file] = rule.onde.split(":");
      const source = readFileSync(path.join(process.cwd(), file!), "utf8");
      const declaration = new RegExp(`(export\\s+)?(async\\s+)?function\\s+${rule.nome}\\s*[<(]`);
      if (!declaration.test(source)) {
        broken.push(`${rule.onde}: \`${rule.nome}\` não é declarada neste arquivo`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("the list covers the rules of the previous invariant (#3959) — two lists do not diverge", () => {
    const previous = readFileSync(
      path.join(process.cwd(), "tests/invariants/data-do-banco-nao-vem-como-texto.test.ts"),
      "utf8",
    );
    const namesOfPrevious = [...previous.matchAll(/nome:\s*"([^"]+)"/g)].map((m) => m[1]!);
    expect(namesOfPrevious.length).toBeGreaterThanOrEqual(2);
    const ofList = new Set(REGUAS.map((r) => r.nome));
    expect(namesOfPrevious.filter((n) => !ofList.has(n))).toEqual([]);
  });

  it("the `instanceof Date` detector has teeth (and does not count comments)", () => {


    const withBranch = `
      export function regua(valor: unknown) {
        if (valor instanceof Date) return valor.getTime();
        return typeof valor === "string" ? Date.parse(valor) : null;
      }
    `;
    expect(linhasQueRamoamPorDate(withBranch)).toEqual([3]);

    const onlyComment = `
      // a versão antiga fazia \`quando instanceof Date\` e por isso...
      export function regua(valor: unknown) {
        return typeof valor === "string" ? Date.parse(valor) : null;
      }
    `;
    expect(linhasQueRamoamPorDate(onlyComment)).toEqual([]);
  });
});
