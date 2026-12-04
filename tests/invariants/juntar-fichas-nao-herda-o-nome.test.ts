import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "9046a000-0000-4000-8000-000000000001";

let seq = 0;
function uid(): string {
  seq += 1;
  return `9046c000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

interface RecordLocal {
  name: string | null;
  display_name: string | null;
  email: string | null;
  birthdate: string | null;
  social_identity: string | null;
  tags: string[] | null;
  source_metadata: Record<string, unknown> | null;
  is_merged_into: string | null;
}

async function contact(args: {
  nome?: string | null;
  apelido?: string | null;
  telefone?: string | null;
  email?: string | null;
  nascimento?: string | null;
  social?: string | null;
  tags?: string[];
}): Promise<string> {
  const id = uid();
  await pool.query(
    `insert into contacts
       (id, organization_id, name, display_name, phone_number, email, birthdate, social_identity, tags)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      ORG,
      args.nome ?? null,
      args.apelido ?? null,
      args.telefone ?? null,
      args.email ?? null,
      args.nascimento ?? null,
      args.social ?? null,
      args.tags ?? [],
    ],
  );
  return id;
}

async function record(id: string): Promise<RecordLocal> {
  const { rows } = await pool.query<RecordLocal>(
    `select name, display_name, email, birthdate::text as birthdate, social_identity, tags,
            source_metadata, is_merged_into
       from contacts where id = $1`,
    [id],
  );
  return rows[0]!;
}

async function merge(primary: string, secundarios: string[]): Promise<Record<string, unknown>> {
  const { rows } = await pool.query<{ r: Record<string, unknown> }>(
    "select public.fn_mesclar_contatos($1, $2, $3) as r",
    [ORG, primary, secundarios],
  );
  return rows[0]!.r;
}

function title(f: { name: string | null; display_name: string | null }): string | null {
  const found = [f.name, f.display_name].map((v) => (v ?? "").trim()).find((v) => v !== "");
  return found ?? null;
}

function namesAbsorbed(f: RecordLocal): unknown {
  return (f.source_metadata ?? {})["nomes_absorvidos"];
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-9046-nome-na-fusao', 'Nome LTDA', 'Nome') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows } = await pool.query<{ corpo: string }>(
    `select prosrc as corpo from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'fn_mesclar_contatos'`,
  );
  if (rows.length !== 1) throw new Error("fn_mesclar_contatos não está no banco");
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("#3721 — the title of the form belongs to the person who remains", () => {
  it("the case of the issue: WhatsApp record without `name` remains and does NOT become 'Bruno'", async () => {
    const ana = await contact({
      apelido: "Ana Cliente WhatsApp",
      telefone: "+5511970000001",
    });
    const bruno = await contact({
      nome: "Bruno Escritório Fixo",
      telefone: "+5511970000002",
    });

    const result = await merge(ana, [bruno]);

    const stayed = await record(ana);
    expect(stayed.name, "o vencedor herdou o `name` do perdedor").toBeNull();
    expect(stayed.display_name).toBe("Ana Cliente WhatsApp");
    expect(title(stayed), "o título é de quem o operador escolheu para ficar").toBe(
      "Ana Cliente WhatsApp",
    );


    const lapide = await record(bruno);
    expect(lapide.is_merged_into).toBe(ana);
    expect(lapide.name).toBe("Bruno Escritório Fixo");

    expect(namesAbsorbed(stayed)).toEqual([{ contato_id: bruno, name: "Bruno Escritório Fixo" }]);
    expect(result.nomes_absorvidos).toEqual([
      { contato_id: bruno, name: "Bruno Escritório Fixo" },
    ]);
  });

  it("control: the winner who already had a name keeps his", async () => {
    const ana = await contact({ nome: "Ana Silva", telefone: "+5511970000011" });
    const bruno = await contact({ nome: "Bruno Fixo", telefone: "+5511970000012" });

    await merge(ana, [bruno]);

    const stayed = await record(ana);
    expect(stayed.name).toBe("Ana Silva");
    expect(title(stayed)).toBe("Ana Silva");
    expect(namesAbsorbed(stayed)).toEqual([{ contato_id: bruno, name: "Bruno Fixo" }]);
  });

  it("not even when the record that remains has no name NOR label, the other's name becomes a title", async () => {


    const onlyNumber = await contact({ telefone: "+5511970000021" });
    const bruno = await contact({
      nome: "Bruno Fixo",
      apelido: "Bruno Zap",
      telefone: "+5511970000022",
    });

    await merge(onlyNumber, [bruno]);

    const stayed = await record(onlyNumber);
    expect(stayed.name).toBeNull();
    expect(stayed.display_name, "o rótulo do perdedor virou o título").toBeNull();
    expect(title(stayed), "sem nome e sem rótulo, quem rotula é o número").toBeNull();
    expect(namesAbsorbed(stayed)).toEqual([{ contato_id: bruno, name: "Bruno Fixo" }]);
  });

  it("the channel label continues to be inherited when the remaining record already has a name", async () => {


    const ana = await contact({ nome: "Ana Silva", telefone: "+5511970000031" });
    const bruno = await contact({
      apelido: "Bruno Zap",
      telefone: "+5511970000032",
    });

    await merge(ana, [bruno]);

    const stayed = await record(ana);
    expect(stayed.name).toBe("Ana Silva");
    expect(stayed.display_name).toBe("Bruno Zap");
    expect(title(stayed)).toBe("Ana Silva");
  });

  it("the rest of the inheritance remains the same, and the unnamed fusion does not create the history key", async () => {
    const ana = await contact({ nome: "Ana Silva", telefone: "+5511970000041" });
    const bruno = await contact({
      telefone: "+5511970000042",
      email: "bruno.9046@exemplo.test",
      nascimento: "1990-05-06",
      social: "instagram:account:9046004",
      tags: ["vip"],
    });

    await merge(ana, [bruno]);

    const stayed = await record(ana);
    expect(stayed.email).toBe("bruno.9046@exemplo.test");
    expect(stayed.birthdate).toBe("1990-05-06");
    expect(stayed.social_identity).toBe("instagram:account:9046004");
    expect(stayed.tags).toEqual(["vip"]);
    expect(stayed.name).toBe("Ana Silva");

    expect(namesAbsorbed(stayed)).toBeUndefined();


    const { rows } = await pool.query<{ phone_number: string }>(
      "select phone_number from contact_phones where contact_id = $1 order by phone_number",
      [ana],
    );
    expect(rows.map((r) => r.phone_number)).toEqual(["+5511970000042"]);
  });

  it("the next merge ADDS to the history instead of deleting the previous one", async () => {
    const ana = await contact({ telefone: "+5511970000051" });
    const bruno = await contact({ nome: "Bruno Fixo", telefone: "+5511970000052" });
    const carla = await contact({ nome: "Carla Loja", telefone: "+5511970000053" });

    await merge(ana, [bruno]);
    await merge(ana, [carla]);

    const stayed = await record(ana);
    expect(namesAbsorbed(stayed)).toEqual([
      { contato_id: bruno, name: "Bruno Fixo" },
      { contato_id: carla, name: "Carla Loja" },
    ]);
    expect(title(stayed), "duas absorvidas com nome e o título continua vazio").toBeNull();
  });
});
