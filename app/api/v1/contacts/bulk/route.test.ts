import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

import { POST, TETO_DO_LOTE } from "./route";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const OWNER = "aaaaaaaa-4444-4000-8000-000000000004";
const CONTACT_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONTACT_A2 = "aaaaaaaa-1111-4000-8000-000000000005";
const CONTACT_B = "bbbbbbbb-1111-4000-8000-000000000002";
const MISSING_CONTACT = "cccccccc-1111-4000-8000-000000000003";

type Row = Record<string, unknown>;

/** Mutable fake state, recreated for each test. */
interface State {
  contatos: Row[];
  membros: Row[];
  rpcs: Array<{ nome: string; params: Row }>;
  /** ID whose `rpc` THROWS, simulating a database failure during a write. */
  explodirEm: string | null;
}

function contact(id: string, organizationId: string, extra: Row = {}): Row {
  return {
    id,
    organization_id: organizationId,
    name: `Contato ${id.slice(0, 4)}`,
    display_name: null,
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    birthdate: null,
    is_blocked: false,
    blocked_reason: null,
    is_personal: false,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    custom_fields: {},
    carteira_user_id: null,
    created_at: "2026-10-01T12:00:00.000Z",
    updated_at: "2026-10-01T12:00:00.000Z",
    last_activity_at: null,
    first_service_at: null,
    ...extra,
  };
}

function fakeClient(state: State) {
  function builder(table: string) {
    const filters: Array<[string, unknown]> = [];
    const inFilters: Array<[string, unknown[]]> = [];
    let patch: Row | null = null;
    const rows = () =>
      table === "contacts" ? state.contatos : table === "user_organizations" ? state.membros : [];
    const matches = (l: Row) =>
      filters.every(([c, v]) => l[c] === v) &&
      inFilters.every(([c, vs]) => vs.includes(l[c]));
    const q = {
      select: () => q,
      update: (v: Row) => {
        patch = v;
        return q;
      },
      insert: (v: Row) => {
        rows().push(v);
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      neq: () => q,
      is: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      in: (c: string, vs: unknown[]) => {
        inFilters.push([c, vs]);
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (patch) {
          const targets = rows().filter(matches);
          for (const l of targets) Object.assign(l, patch);
          patch = null;
          return { data: targets[0] ?? null, error: null };
        }
        return { data: rows().find(matches) ?? null, error: null };
      },
      then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows().filter(matches), error: null }).then(onSuccess, onError),
    };
    return q;
  }
  return {
    from: builder,
    auth: {
      getUser: async () => ({ data: { user: { id: USER } }, error: null }),
    },
    rpc: async (name: string, params: Row) => {
      state.rpcs.push({ nome: name, params });
      const contactId = (params.p_contact ?? params.p_entity_id) as string | undefined;
      if (state.explodirEm !== null && contactId === state.explodirEm) {
        throw new Error("banco caiu no meio da escrita");
      }
      if (name === "emit_event") return { data: null, error: null };
      if (name === "fn_definir_carteira_do_cliente") {
        // The real function revalidates the ACTOR and OWNER and rejects a contact
        // from another org. The fake only mirrors the latter, which is what the test measures.
        const target = state.contatos.find(
          (c) => c.id === params.p_contact && c.organization_id === params.p_org,
        );
        if (!target) {
          return { data: null, error: { message: "carteira_contato_de_outra_org" } };
        }
        const owner = params.p_dono as string | null;
        if (owner !== null) {
          const member = state.membros.find(
            (m) => m.user_id === owner && m.organization_id === params.p_org && m.revoked_at === null,
          );
          if (!member) {
            return { data: null, error: { message: "carteira_dono_invalido" } };
          }
          target.carteira_user_id = owner;
        } else {
          target.carteira_user_id = null;
        }
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };
}

/** Mutable per test and read inside the mock (hoisted, so it exists before imports). */
const auth = vi.hoisted(() => ({ negar: false }));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(() =>
    auth.negar
      ? {
          ok: false,
          response: NextResponse.json(
            { error: { code: "forbidden_role", message: "Sem permissão." } },
            { status: 403 },
          ),
        }
      : {
          ok: true,
          user: { id: USER, idioma: "pt-BR" },
          org: { orgId: "aaaaaaaa-0000-4000-8000-000000000001", role: "manager" },
        },
  ),
  // The individual GET route resolves the SESSION org here, never from the body.
  apiActiveOrganization: vi.fn(async () => ({ ok: true, org: { orgId: ORG_A } })),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(async () => ({ idioma: "pt-BR" })) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {}),
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/legal/perfil-do-pais", () => ({
  organizationProfile: vi.fn(async () => ({
    documento: { valida: () => true, mensagemInvalido: "CPF inválido" },
    telefoneExemplo: "+5511999999999",
  })),
  isValidCpf: () => true,
  // `telefoneDoPais` compares the profile country with the default (#3301).
  // Without the constant in the fake, the batch's PATCH fails before writing.
  DEFAULT_COUNTRY: "BR",
}));
vi.mock("@/lib/atendimento/origem", () => ({ observeServiceOrigin: vi.fn(async () => null) }));

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  auth.negar = false;
  state = {
    contatos: [
      contact(CONTACT_A, ORG_A, {
        tags: ["vip"],
        custom_fields: { Andamento: "negociando", origem: "site" },
      }),
      contact(CONTACT_A2, ORG_A),
      contact(CONTACT_B, ORG_B, { tags: ["de-outra-org"], custom_fields: { origem: "import" } }),
    ],
    membros: [
      { organization_id: ORG_A, user_id: OWNER, role: "agent", revoked_at: null },
    ],
    rpcs: [],
    explodirEm: null,
  };
  vi.mocked(createClient).mockResolvedValue(
    fakeClient(state) as unknown as SupabaseClient,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    fakeClient(state) as unknown as SupabaseClient,
  );
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
});

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/contacts/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface BatchBody {
  acao?: string;
  teto?: number;
  total?: number;
  feitos?: number;
  recusados?: number;
  resultados?: Array<{
    id: string;
    feito: boolean;
    codigo?: string;
    motivo?: string;
    request_id?: string;
  }>;
}

async function responseBody(res: Response): Promise<{
  status: number;
  data: BatchBody;
  error?: { code: string; message: string };
}> {
  const json = (await res.json()) as { data?: BatchBody; error?: { code: string; message: string } };
  return { status: res.status, data: json.data ?? {}, error: json.error };
}

describe("POST /api/v1/contacts/bulk", () => {
  it("MIXED IDs (tag): rejects the other organization's item without affecting the rest", async () => {
    const res = await POST(
      req({ action: "tag", ids: [CONTACT_A, CONTACT_B, MISSING_CONTACT], op: "add", tag: " ATRASO " }),
    );

    expect(res.status).toBe(200);
    const body = await responseBody(res);
    expect(body.data.acao).toBe("tag");
    // Return the cap in the report so the UI knows the limit without another call.
    expect(body.data.teto).toBe(TETO_DO_LOTE);
    expect(body.data.total).toBe(3);
    expect(body.data.feitos).toBe(1);
    expect(body.data.recusados).toBe(2);
    expect(body.data.resultados).toEqual([
      { id: CONTACT_A, feito: true, request_id: expect.any(String) },
      {
        id: CONTACT_B,
        feito: false,
        codigo: "not_found",
        motivo: "Contact not found.",
        request_id: expect.any(String),
      },
      {
        id: MISSING_CONTACT,
        feito: false,
        codigo: "not_found",
        motivo: "Contact not found.",
        request_id: expect.any(String),
      },
    ]);
    // The valid item got the normalized tag merged into its existing tags;
    // the item from the other organization remains untouched.
    const a = state.contatos.find((c) => c.id === CONTACT_A);
    expect(a?.tags).toEqual(["vip", "atraso"]);
    expect(state.contatos.find((c) => c.id === CONTACT_B)?.tags).toEqual(["de-outra-org"]);
    // Audit PER ITEM: ONE entry for the contact visible to the session.
    // A batch entry would hide which action affected which contact.
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.updated",
        resourceType: "contact",
        resourceId: CONTACT_A,
      }),
    );
  });

  it("MIXED IDs (portfolio): rejects per item and audits each contact, not the batch", async () => {
    const res = await POST(
      req({ action: "carteira", ids: [CONTACT_A, CONTACT_B, MISSING_CONTACT], dono_user_id: OWNER }),
    );

    expect(res.status).toBe(200);
    const body = await responseBody(res);
    expect(body.data.feitos).toBe(1);
    expect(body.data.recusados).toBe(2);
    expect(body.data.resultados?.[1]).toMatchObject({
      id: CONTACT_B,
      feito: false,
      codigo: "contact_not_found",
    });
    expect(body.data.resultados?.[2]).toMatchObject({
      id: MISSING_CONTACT,
      feito: false,
      codigo: "contact_not_found",
    });
    // The portfolio uses the SOLE entry point (`fn_definir_carteira_do_cliente`)
    // with the SESSION org; the batch route never writes it directly.
    expect(state.contatos.find((c) => c.id === CONTACT_A)?.carteira_user_id).toBe(OWNER);
    expect(state.contatos.find((c) => c.id === CONTACT_B)?.carteira_user_id).toBeNull();
    expect(state.rpcs).toContainEqual(
      expect.objectContaining({
        nome: "fn_definir_carteira_do_cliente",
        params: expect.objectContaining({ p_org: ORG_A, p_contact: CONTACT_A, p_dono: OWNER }),
      }),
    );
    // ONLY one audit entry, for the contact whose owner changed.
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.carteira_changed",
        resourceId: CONTACT_A,
      }),
    );
  });

  it("custom field: MERGES the requested key and keeps the contact's other fields", async () => {
    const res = await POST(
      req({
        action: "custom-field",
        ids: [CONTACT_A, CONTACT_B],
        chave: "Andamento",
        valor: "contrato enviado",
      }),
    );

    expect(res.status).toBe(200);
    const body = await responseBody(res);
    expect(body.data.feitos).toBe(1);
    expect(body.data.recusados).toBe(1);
    const a = state.contatos.find((c) => c.id === CONTACT_A);
    expect(a?.custom_fields).toEqual({ Andamento: "contrato enviado", origem: "site" });
    expect(state.contatos.find((c) => c.id === CONTACT_B)?.custom_fields).toEqual({
      origem: "import",
    });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("a null custom field value DELETES its key and keeps the others", async () => {
    const res = await POST(
      req({ action: "custom-field", ids: [CONTACT_A], chave: "origem", valor: null }),
    );

    expect(res.status).toBe(200);
    const body = await responseBody(res);
    expect(body.data.feitos).toBe(1);
    expect(state.contatos.find((c) => c.id === CONTACT_A)?.custom_fields).toEqual({
      Andamento: "negociando",
    });
  });

  it(`cap: above ${TETO_DO_LOTE} IDs the CALL is rejected with 422 and nothing is touched`, async () => {
    const ids = Array.from(
      { length: TETO_DO_LOTE + 1 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );

    const res = await POST(req({ action: "tag", ids, op: "add", tag: "vip" }));

    expect(res.status).toBe(422);
    const body = await responseBody(res);
    expect(body.error?.code).toBe("bulk_too_large");
    expect(body.error?.message).toContain(String(TETO_DO_LOTE));
    // No subcalls were made: the cap applies to the whole CALL before the loop.
    expect(audit).not.toHaveBeenCalled();
    expect(state.rpcs).toEqual([]);
    expect(state.contatos.find((c) => c.id === CONTACT_A)?.tags).toEqual(["vip"]);
  });

  it("returns 403 to a viewer without permission and runs NO items", async () => {
    auth.negar = true;

    const res = await POST(
      req({ action: "tag", ids: [CONTACT_A, CONTACT_B], op: "add", tag: "vip" }),
    );

    expect(res.status).toBe(403);
    expect(audit).not.toHaveBeenCalled();
    expect(state.contatos.find((c) => c.id === CONTACT_A)?.tags).toEqual(["vip"]);
  });

  it("an item that THROWS is the only rejection; the rest of the batch continues", async () => {
    state.explodirEm = CONTACT_A2;

    const res = await POST(
      req({ action: "carteira", ids: [CONTACT_A2, CONTACT_A], dono_user_id: OWNER }),
    );

    expect(res.status).toBe(200);
    const body = await responseBody(res);
    expect(body.data.feitos).toBe(1);
    expect(body.data.resultados?.[0]).toMatchObject({
      id: CONTACT_A2,
      feito: false,
      codigo: "internal_error",
      motivo: "banco caiu no meio da escrita",
    });
    expect(body.data.resultados?.[1]).toMatchObject({ id: CONTACT_A, feito: true });
    expect(state.contatos.find((c) => c.id === CONTACT_A)?.carteira_user_id).toBe(OWNER);
  });

  it("rejects the CALL with 422 for an invalid body (unknown action) without running items", async () => {
    const res = await POST(req({ action: "delete", ids: [CONTACT_A] }));

    expect(res.status).toBe(422);
    const body = await responseBody(res);
    expect(body.error?.code).toBe("validation_error");
    expect(audit).not.toHaveBeenCalled();
  });
});
