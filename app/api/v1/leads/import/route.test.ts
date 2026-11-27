// @vitest-environment node
//
// THE CONTACT FROM ROW 1 MUST NOT REMAIN WHEN IMPORT FAILS (#2297, path 3) ──
//
// The route's order is the bug: the contact is created BEFORE
// `createLeadHandler` for the same row, and a rule refusal (422) — or a
// stage from another organization (404) — then fails the ENTIRE import.
// Without rollback, an orphan contact remained in the directory that
// nobody asked for and no deal points to.
//
// What these cases prove:
//   1. the 422 fails the import AND the contact created in this request is
//      returned to the database (`delete` uses the correct id);
//   2. a SUCCESSFUL import doesn't delete anything (control: rollback is only for the
//      fatal path);
//   3. a contact ALREADY in `crm_leads` is never sent to `delete` — the reference
//      check protects the card that already exists.
//
// Expected sabotage: remove the `desfazContatosCriados` call from `catch` and
// case 1 turns red (no removal) while the controls stay green.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: vi.fn() }));

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PIPELINE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STAGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NEW_CONTACT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const NEW_LEAD = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const SPREADSHEET = "nome,telefone\nMaria Silva,11999998888\n";

function supabaseFake({ contatosComNegocio: contactsWithDeals = [] as string[] } = {}) {
  const insertedRows: Record<string, unknown>[] = [];
  const remocoes: { tabela: string; ids: string[] }[] = [];

  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    let deleting = false;
    let selectedIds: string[] = [];

    chain.select = () => chain;
    chain.eq = () => chain;
    chain.limit = () => chain;
    chain.order = () => chain;
    chain.in = (_column: string, ids: string[]) => {
      selectedIds = ids;
      return chain;
    };
    chain.insert = (row: Record<string, unknown>) => {
      insertedRows.push({ tabela: table, linha: row });
      return chain;
    };
    chain.delete = () => {
      deleting = true;
      return chain;
    };
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.single = async () => ({ data: { id: NEW_CONTACT }, error: null });
    // The PostgREST chain is awaitable (the final `.in()` is awaited).
    chain.then = (ok: (value: unknown) => void) => {
      if (deleting && table === "contacts") {
        remocoes.push({ tabela: table, ids: selectedIds });
        ok({ error: null });
        return;
      }
      if (table === "crm_leads") {
        ok({
          data: contactsWithDeals.map((contact_id) => ({ contact_id })),
          error: null,
        });
        return;
      }
      ok({ data: null, error: null });
    };
    return chain;
  };

  return { cliente: { from } as never, inseridos: insertedRows, remocoes };
}

function request(): Promise<NextRequest> {
  const form = new FormData();
  form.append("file", new File([SPREADSHEET], "leads.csv", { type: "text/csv" }));
  form.append("pipeline_id", PIPELINE);
  form.append("stage_id", STAGE);
  return pedidoComTamanho("http://localhost/api/v1/leads/import", { method: "POST", body: form });
}

async function importFile(entrada: {
  recusa?: ApiError;
  contatosComNegocio?: string[];
}) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: USER, idioma: "pt-BR" },
  } as never);
  const fake = supabaseFake({ contatosComNegocio: entrada.contatosComNegocio ?? [] });
  vi.mocked(createClient).mockResolvedValue(fake.cliente as never);
  vi.mocked(createLeadHandler).mockImplementation(async () => {
    if (entrada.recusa) throw entrada.recusa;
    return { id: NEW_LEAD } as never;
  });

  const { POST } = await import("./route");
  const res = await POST(await request());
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown>, fake };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/leads/import — refusal leaves no residue (#2297)", () => {
    it("422 from the rule fails the import and returns the contact created in row 1", async () => {
    const { status, fake } = await importFile({
      recusa: new ApiError(
        422,
        "required_fields_missing",
        { faltando: [{ chave: "concorrente", rotulo: "Concorrente" }] },
        "req-1",
        "Preencha os campos obrigatórios antes de continuar: Concorrente.",
      ),
    });

    expect(status).toBe(422);
    // The contact WAS CREATED (that's the faulty order)…
    expect(fake.inseridos.filter((i) => i.tabela === "contacts")).toHaveLength(1);
    // …and is removed along with the import: it must not remain.
    expect(fake.remocoes).toEqual([{ tabela: "contacts", ids: [NEW_CONTACT] }]);
  });

    it("a successful import deletes nothing (control)", async () => {
    const { status, corpo: body, fake } = await importFile({});

    expect(status).toBe(200);
    expect((body.data as Record<string, unknown>).criados).toBe(1);
    expect(fake.remocoes).toEqual([]);
  });

    it("a contact ALREADY in `crm_leads` is never sent to `delete`", async () => {
    const { status, fake } = await importFile({
      recusa: new ApiError(404, "not_found", undefined, "req-1", "Stage not found."),
      contatosComNegocio: [NEW_CONTACT],
    });

    expect(status).toBe(404);
    expect(fake.inseridos.filter((i) => i.tabela === "contacts")).toHaveLength(1);
    expect(fake.remocoes).toEqual([]);
  });
});
