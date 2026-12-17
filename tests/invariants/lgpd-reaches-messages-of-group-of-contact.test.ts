import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAdminClient } from "@/lib/supabase/admin";
import { collectExportData } from "@/lib/lgpd/export-collector";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
});
afterAll(() => pool.end());
const q = (text: string, args: unknown[] = []) => pool.query(text, args);



const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Error(`identificador inválido: ${s}`);
  return `"${s}"`;
};
const field = (s: string): string => {
  const parts = s.split(/->>?/);
  if (parts.length === 1) return ident(s);
  const ops = s.match(/->>?/g)!;
  return parts.slice(1).reduce((acc, p, i) => {
    if (!/^[a-z_]+$/.test(p)) throw Error(`chave inválida: ${p}`);
    return `${acc}${ops[i]}'${p}'`;
  }, ident(parts[0]!));
};
class ReadQuery {
  columns = "";
  filters: string[] = [];
  values: unknown[] = [];
  ordering: string[] = [];
  size?: number;
  offset = 0;
  one = false;
  head = false;
  constructor(readonly table: string) {}
  p(value: unknown) {
    this.values.push(value);
    return `$${this.values.length}`;
  }
  select(columns: string, options?: { head?: boolean }) {
    this.columns = columns;
    this.head = !!options?.head;
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push(`${field(key)}=${this.p(value)}`);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.filters.push(`${field(key)}=any(${this.p(values)})`);
    return this;
  }
  or(expression: string) {
    this.filters.push(
      `(${expression
        .split(",")
        .map((term) => {
          const [key, op, value] = term.split(".");
          if (op !== "eq" || !key || !value) throw Error("filtro não suportado");
          return `${field(key)}=${this.p(value)}`;
        })
        .join(" or ")})`,
    );
    return this;
  }
  order(key: string, options?: { ascending?: boolean }) {
    this.ordering.push(`${field(key)} ${options?.ascending === false ? "desc" : "asc"}`);
    return this;
  }
  limit(size: number) {
    this.size = size;
    return this;
  }
  range(from: number, to: number) {
    this.offset = from;
    this.size = to - from + 1;
    return this;
  }
  maybeSingle() {
    this.one = true;
    return this.execute();
  }
  then(yes: (value: unknown) => unknown, inValue?: (error: unknown) => unknown) {
    return this.execute().then(yes, inValue);
  }
  async execute() {
    const where = this.filters.length ? ` where ${this.filters.join(" and ")}` : "";
    if (this.head) {
      const r = await pool.query(`select count(*)::int n from ${ident(this.table)}${where}`, this.values);
      return { data: null, error: null, count: r.rows[0].n };
    }
    const projection = this.columns
      .split(",")
      .map((part) => {
        const [alias, source] = part.trim().split(":");
        return source ? `${field(source)} as ${ident(alias!)}` : field(alias!);
      })
      .join(",");
    const order = this.ordering.length ? ` order by ${this.ordering.join(",")}` : "";
    const sql = `select ${projection} from ${ident(this.table)}${where}${order}${this.size === undefined ? "" : ` limit ${this.size}`} offset ${this.offset}`;
    try {
      const r = await pool.query(`with r as (${sql}) select to_jsonb(r) j from r`, this.values);
      const date = r.rows.map((row) => row.j);
      return { data: this.one ? (date[0] ?? null) : date, error: null };
    } catch (e) {
      return { data: null, error: { code: (e as { code?: string }).code, message: (e as Error).message } };
    }
  }
}

const ORG = randomUUID();
const SESSION = randomUUID();
const GROUP = randomUUID();
const CONVERSATIONGROUP = randomUUID();
const TITULAR = randomUUID();
const BY_SCREEN = randomUUID();
const LID_OF_TITULAR = "111222333444";


const OF_TITULAR_BY_PHONE = randomUUID();
const OF_TITULAR_BY_LID = randomUUID();
const DEOTHERPARTICIPANTE = randomUUID();
const OF_WHO_WAS_BY_SCREEN = randomUUID();
const AVERAGE = `${ORG}/grupo-titular.jpg`;
const AVERAGE_OUT = `${randomUUID()}/grupo-titular.jpg`;

async function messageOfGroup(id: string, body: string, sender: object, averagePath: string | null = null) {
  await q(
    `insert into messages(id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,media_storage_path,sent_at,metadata)
     values($1,$2,$3,$4,$5,'text','inbound','delivered','external_device',$6,$7,'2026-09-20T12:00:00Z',jsonb_build_object('raw_type','chat','group_sender',$8::jsonb))`,
    [id, ORG, CONVERSATIONGROUP, SESSION, GROUP, body, averagePath, JSON.stringify(sender)],
  );
}

beforeAll(async () => {
  vi.mocked(createAdminClient).mockReturnValue({ from: (t: string) => new ReadQuery(t) } as never);
  await q("insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Grupos LGPD','Grupos LGPD')", [ORG]);
  await q(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted) values($1::uuid,$2,$1::text,'\\x00'::bytea)",
    [SESSION, ORG],
  );
  await q(
    "insert into contacts(id,organization_id,name,display_name,phone_number,source_metadata) values($1,$2,'Titular','Titular','+5511987654321',jsonb_build_object('waha_lid',$3::text))",
    [TITULAR, ORG, `${LID_OF_TITULAR}@lid`],
  );
  await q(
    "insert into contacts(id,organization_id,name,display_name,phone_number) values($1,$2,'Pela Tela','Pela Tela','+5521988887777')",
    [BY_SCREEN, ORG],
  );
  await q(
    "insert into contacts(id,organization_id,name,display_name,kind,source,source_metadata) values($1,$2,'Grupo','Grupo','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id','120363000000000777@g.us'))",
    [GROUP, ORG],
  );
  await q(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status,is_group,last_message_preview) values($1,$2,$3,$4,'open',true,'meu cpf é 52998224725')",
    [CONVERSATIONGROUP, ORG, GROUP, SESSION],
  );
  await messageOfGroup(OF_TITULAR_BY_PHONE, "sou o Titular, cpf 52998224725", {
    name: "Data subject",
    phone: "+551187654321",
    lid: null,
  }, AVERAGE_OUT);
  await messageOfGroup(OF_TITULAR_BY_LID, "foto do meu documento", { name: "Data subject", phone: null, lid: LID_OF_TITULAR }, AVERAGE);
  await messageOfGroup(DEOTHERPARTICIPANTE, "oi, sou a Outra", {
    name: "Other",
    phone: "+5511911112222",
    lid: "999888777666",
  });
  await messageOfGroup(OF_WHO_WAS_BY_SCREEN, "aqui é o Pela Tela", { name: "Pela Tela", phone: "+5521988887777", lid: null });
});

async function message(id: string) {
  return (
    await q("select body, metadata, media_storage_path, sent_at, created_at from messages where id=$1", [id])
  ).rows[0];
}

describe("group messages from those who are already in contact", () => {
  it("export delivers the group messages of the holder (E lid phone) and not that of another participant", async () => {
    const date = await collectExportData({ organizationId: ORG, requestId: randomUUID(), contactId: TITULAR, externalCustomerId: null });
    expect(date.group_messages_authored.map((m) => m.id).sort()).toEqual([OF_TITULAR_BY_PHONE, OF_TITULAR_BY_LID].sort());
    const serializado = JSON.stringify(date.group_messages_authored);
    expect(serializado).toContain("sou o Titular");
    expect(serializado).not.toContain("sou a Outra");
    expect(serializado).not.toContain("Pela Tela");
  });

  it("formal request: anonymize redacts the holder's group messages, queues the media and spares the other participant", async () => {
    const before = await message(OF_TITULAR_BY_PHONE);
    await q("select public.fn_lgpd_cascade_redact_contact($1,$2,null)", [ORG, TITULAR]);

    for (const id of [OF_TITULAR_BY_PHONE, OF_TITULAR_BY_LID]) {
      const m = await message(id);
      expect(m.body).toBe("[mensagem anonimizada]");
      expect(m.metadata).toEqual({});
      expect(m.media_storage_path).toBeNull();
    }

    const after = await message(OF_TITULAR_BY_PHONE);
    expect(after.sent_at).toEqual(before.sent_at);
    expect(after.created_at).toEqual(before.created_at);

    const queue = await q("select count(*)::int n from storage_redaction_queue where bucket='whatsapp-media' and object_path=$1", [AVERAGE]);
    expect(queue.rows[0].n).toBe(1);
    const outOfOrganization = await q("select count(*)::int n from storage_redaction_queue where object_path=$1", [AVERAGE_OUT]);
    expect(outOfOrganization.rows[0].n).toBe(0);

    const other = await message(DEOTHERPARTICIPANTE);
    expect(other.body).toBe("oi, sou a Outra");
    expect(other.metadata.group_sender.phone).toBe("+5511911112222");
    const byScreen = await message(OF_WHO_WAS_BY_SCREEN);
    expect(byScreen.body).toBe("aqui é o Pela Tela");

    const conversation = await q("select last_message_preview from conversations where id=$1", [CONVERSATIONGROUP]);
    expect(conversation.rows[0].last_message_preview).toBeNull();
  });

  it("by the card button: the same UPDATE from fn_lgpd_anonymize_contact composes his group message", async () => {
    await q(
      `update contacts set name=null, display_name='Contato Anonimizado', email=null, phone_number=null,
         is_anonymized=true, anonymized_at=now(), updated_at=now()
       where organization_id=$1 and id=$2`,
      [ORG, BY_SCREEN],
    );
    const m = await message(OF_WHO_WAS_BY_SCREEN);
    expect(m.body).toBe("[mensagem anonimizada]");
    expect(m.metadata).toEqual({});
    const other = await message(DEOTHERPARTICIPANTE);
    expect(other.body).toBe("oi, sou a Outra");
  });
});
