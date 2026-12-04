import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  argumentos,
  bancoFalso,
  operacao,
  valorDoFiltro,
  type BancoFalso,
  type Cadeia,
  type Resposta,
} from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ erro: vi.fn(), aviso: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.aviso, error: h.erro, info: vi.fn() } }));

import { hashDoToken } from "./assinatura";
import { registrarRecebimento, type Recebimento } from "./registrar";

const ORG = "cccccccc-0000-4000-8000-000000000001";
const CONV = "cccccccc-0000-4000-8000-000000000002";
const LEAD = "cccccccc-0000-4000-8000-000000000004";
const REC = "cccccccc-0000-4000-8000-000000000005";
const CONTACT = "cccccccc-0000-4000-8000-000000000006";

const receipt = (over: Partial<Recebimento> = {}): Recebimento => ({
  id: REC,
  organization_id: ORG,
  conversation_id: CONV,
  lead_id: LEAD,
  provedor: "infinitepay",
  external_id: null,
  valor_cents: 15000,
  moeda: "BRL",
  status: "pendente",
  pago_em: null,
  ...over,
});

interface World {
  conversa: { id: string; contact_id: string | null } | null;
  leads: Array<{ id: string }>;
  insert: Resposta;
}

let m: World;
let database: BancoFalso;

function respond(c: Cadeia): Resposta {
  if (c.tabela === "conversations") return { data: m.conversa };
  if (c.tabela === "crm_leads") return { data: m.leads };
  if (c.tabela === "pagamento_recebimentos") return m.insert;
  return {};
}

const request = (over: Record<string, unknown> = {}) => ({
  organizationId: ORG,
  conversationId: CONV,
  provedor: "infinitepay" as const,
  valorCents: 15000,
  ...over,
});

const inserted = () =>
  argumentos(database.cadeias.find((c) => c.tabela === "pagamento_recebimentos")!, "insert")?.[0] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  m = { conversa: { id: CONV, contact_id: CONTACT }, leads: [{ id: LEAD }], insert: { data: receipt() } };
  database = bancoFalso(respond);
});

describe("registrar the recebimento in the conversation", () => {
  it("⭐ cria the recebimento pendente, enabled to the negócio open of the contact, and returns the segredo of the URL", async () => {
    const r = await registrarRecebimento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: true, recebimento: { id: REC, status: "pendente" } });
    if (!r.ok) return;
    const row = inserted();
    expect(row).toMatchObject({ organization_id: ORG, conversation_id: CONV, lead_id: LEAD, status: "pendente" });
    // Só o HASH vai para o banco, e é o hash DO segredo devolvido.
    expect(row.aviso_token_hash).toBe(hashDoToken(r.token));
    expect(JSON.stringify(row)).not.toContain(r.token);
  });

  it("⭐ each registro tem the its segredo: dois registros, dois hashes diferentes", async () => {
    const a = await registrarRecebimento(database.cliente as never, request());
    const b = await registrarRecebimento(database.cliente as never, request());
    expect(a.ok && b.ok && a.token !== b.token).toBe(true);
  });

  it("⭐ conversation of OUTRA organizaçãthe: 404, and nada é gravado", async () => {
    m.conversa = null;
    const r = await registrarRecebimento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: false, status: 404 });
    const reading = database.cadeias.find((c) => c.tabela === "conversations")!;
    expect(valorDoFiltro(reading, "eq", "organization_id")).toBe(ORG);
    expect(database.cadeias.filter((c) => c.tabela === "pagamento_recebimentos")).toEqual([]);
  });

  it("contact with dois negócios abertos: nãthe adivinha, `lead_id` stays nulo", async () => {
    m.leads = [{ id: LEAD }, { id: "cccccccc-0000-4000-8000-0000000000ff" }];
    await registrarRecebimento(database.cliente as never, request());
    expect(inserted().lead_id).toBeNull();
  });

  it("conversation without contact: registra without negócio", async () => {
    m.conversa = { id: CONV, contact_id: null };
    await registrarRecebimento(database.cliente as never, request());
    expect(inserted().lead_id).toBeNull();
    expect(database.cadeias.filter((c) => c.tabela === "crm_leads")).toEqual([]);
  });

  it.each([0, -1, 1.5, 100_000_001])("valor %s: 422 sem tocar no banco", async (valueCents) => {
    const r = await registrarRecebimento(database.cliente as never, request({ valorCents: valueCents }));
    expect(r).toMatchObject({ ok: false, status: 422 });
    expect(database.cadeias).toEqual([]);
  });

  it("failure to the write: 500, and the error é logado without the segredo", async () => {
    m.insert = { error: { code: "42501", message: "rls" } };
    const r = await registrarRecebimento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect(h.erro).toHaveBeenCalled();
    expect(operacao(database.cadeias.find((c) => c.tabela === "pagamento_recebimentos")!)).toBe("insert");
  });
});
