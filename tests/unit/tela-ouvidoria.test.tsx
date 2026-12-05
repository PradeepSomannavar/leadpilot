import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  audit: vi.fn(),
  moduloLigado: vi.fn(),
  definirOuvidoria: vi.fn(),
}));


const bancos = vi.hoisted(() => ({
  leitura: undefined as unknown,
  escrita: undefined as unknown,
}));

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mocks.loadAuthUser,
  resolveActiveOrg: mocks.resolveActiveOrg,
  requireAuth: mocks.loadAuthUser,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => bancos.escrita }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit, isServiceRoleConfigured: () => true }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: mocks.moduloLigado }));
vi.mock("@/app/actions/settings/definir-ouvidoria", () => ({
  definirOuvidoriaDaEmpresa: mocks.definirOuvidoria,
}));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { listarManifestacoesDaOuvidoria } from "@/app/actions/ouvidoria/listar-manifestacoes";
import { mudarStatusDaManifestacao } from "@/app/actions/ouvidoria/mudar-status-manifestacao";
import ManifestacaoPage from "@/app/app/ouvidoria/[id]/page";
import OuvidoriaPage from "@/app/app/ouvidoria/page";
import { createClient } from "@/lib/supabase/server";
import { OUTRA_ORG, ORG_ID, USER_ID, makeDb, type DbOpts } from "@/tests/helpers/stages-db-double";

const MAN = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  organization_id: ORG_ID,
  protocolo: "OUV-20261028-AAAA1111",
  canal: "whatsapp",
  texto: "Relato sigiloso da empresa A.",
  contact_id: null,
  status: "recebida",
  created_at: "2026-10-28T12:00:00.000Z",
  updated_at: "2026-10-28T12:00:00.000Z",
};

const MAN_B = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  organization_id: OUTRA_ORG,
  protocolo: "OUV-20261028-BBBB2222",
  canal: "telefone",
  texto: "Relato sigiloso da empresa B.",
  contact_id: null,
  status: "recebida",
  created_at: "2026-10-28T13:00:00.000Z",
  updated_at: "2026-10-28T13:00:00.000Z",
};

function prepareBancos(options: { leitura: DbOpts; escrita?: DbOpts }) {
  const copy = (o: DbOpts): DbOpts => ({
    ...o,
    manifestacoes: (o.manifestacoes ?? []).map((row) => ({ ...row })),
  });

  const bReading = makeDb(copy(options.leitura));
  const bWrite = options.escrita ? makeDb(copy(options.escrita)) : bReading;
  bancos.leitura = bReading.client;
  bancos.escrita = bWrite.client;
  vi.mocked(createClient).mockImplementation(async () => bancos.leitura as never);
  return { bLeitura: bReading, bEscrita: bWrite };
}


function session(
  role: "admin" | "manager" | "agent" | "viewer" = "admin",
  support: Record<string, unknown> | null = null,
) {
  mocks.loadAuthUser.mockResolvedValue({
    id: USER_ID,
    idioma: "pt-BR",
    support,
  });
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG_ID, name: "Org", role });
}

function followUp() {
  session("admin", {
    id: "77777777-7777-4777-8777-777777777777",
    organization_id: ORG_ID,
    actor_user_id: USER_ID,
    auth_session_id: "88888888-8888-4888-8888-888888888888",
    previous_organization_id: null,
    expires_at: "2030-01-01T00:00:00.000Z",
    name: "Suporte",
    locale: null,
    access_mode: "support_readonly",
    status: "active",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.audit.mockResolvedValue(undefined);
  mocks.moduloLigado.mockResolvedValue(true);
  mocks.definirOuvidoria.mockResolvedValue({ ok: true });
  session("admin");
});

describe("the ombudsman's door: who enters", () => {
  it("no session: unauthenticated, without touching the bank", async () => {
    mocks.loadAuthUser.mockResolvedValue(null);
    const { bLeitura: bReading } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(listarManifestacoesDaOuvidoria({})).resolves.toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(mocks.resolveActiveOrg).not.toHaveBeenCalled();
    expect(bReading.escritas).toHaveLength(0);
  });

  it("⭐ monitoring session does not see the list — barred BEFORE resolving tenant", async () => {
    followUp();
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(listarManifestacoesDaOuvidoria({})).resolves.toEqual({
      ok: false,
      error: "forbidden_role",
    });


    expect(mocks.resolveActiveOrg).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("⭐ role below admin does not see the list or the action", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    for (const role of ["agent", "manager", "viewer"] as const) {
      session(role);
      await expect(listarManifestacoesDaOuvidoria({})).resolves.toEqual({
        ok: false,
        error: "forbidden_role",
      });
      expect(createClient).not.toHaveBeenCalled();
    }
  });

  it("organization admin sees their own company's list", async () => {
    const { bLeitura: bReading } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await listarManifestacoesDaOuvidoria({});

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.pagina.manifestacoes.map((m) => m.protocolo)).toEqual([MAN.protocolo]);
    expect(bReading.escritas).toHaveLength(0);
  });
});

describe("installation module (ADR-0002)", () => {
  it("⭐ without module installed: list and status change respond not_found, without reading the table", async () => {
    mocks.moduloLigado.mockResolvedValue(false);
    const { bLeitura: bReading } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(listarManifestacoesDaOuvidoria({})).resolves.toEqual({ ok: false, error: "not_found" });
    await expect(
      mudarStatusDaManifestacao({ id: MAN.id, status: "em_analise" }),
    ).resolves.toEqual({ ok: false, error: "not_found" });
    expect(mocks.moduloLigado).toHaveBeenCalledWith(expect.anything(), "ouvidoria");
    expect(createClient).not.toHaveBeenCalled();
    expect(bReading.escritas).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("⭐ without the module installed: both screens are 404, not redirection", async () => {
    mocks.moduloLigado.mockResolvedValue(false);
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(OuvidoriaPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("notFound");
    await expect(ManifestacaoPage({ params: Promise.resolve({ id: MAN.id }) })).rejects.toThrow("notFound");
  });

  it("role below admin is refused BEFORE asking for the module", async () => {
    session("manager");
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(listarManifestacoesDaOuvidoria({})).resolves.toEqual({ ok: false, error: "forbidden_role" });
    expect(mocks.moduloLigado).not.toHaveBeenCalled();
  });
});

describe("the list only shows the organization of the session", () => {
  it("⭐ admin of company A does not see the statement from company B", async () => {


    const { bLeitura: bReading } = prepareBancos({ leitura: { manifestacoes: [MAN, MAN_B] } });

    const result = await listarManifestacoesDaOuvidoria({});

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pagina.manifestacoes.map((m) => m.protocolo)).toEqual([MAN.protocolo]);
    expect(result.pagina.total).toBe(1);
    expect(bReading.escritas).toHaveLength(0);
  });

  it("status filter does not open the port to the other tenant", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN, MAN_B] } });

    const result = await listarManifestacoesDaOuvidoria({ status: "recebida" });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.pagina.manifestacoes.map((m) => m.id)).toEqual([MAN.id]);
  });
});

describe("filter by status and page", () => {
  const rows = [
    { ...MAN, id: "11111111-1111-4111-8111-111111111111", status: "concluida", protocolo: "OUV-20261028-CCCC3333" },
    { ...MAN, id: "22222222-2222-4222-8222-222222222222", status: "em_analise", protocolo: "OUV-20261028-DDDD4444" },
    MAN,
  ];

  it("valid status filters; unknown status falls on ALL (not on empty page)", async () => {
    prepareBancos({ leitura: { manifestacoes: rows } });

    const completed = await listarManifestacoesDaOuvidoria({ status: "concluida" });
    expect(completed.ok).toBe(true);
    if (completed.ok) expect(completed.pagina.manifestacoes.map((m) => m.status)).toEqual(["concluida"]);


    const invalido = await listarManifestacoesDaOuvidoria({ status: "aberta" });
    expect(invalido.ok).toBe(true);
    if (invalido.ok) expect(invalido.pagina.total).toBe(3);
  });

  it("invalid page (0, -3, abc) becomes page 1; page beyond the end is empty, no error", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    for (const page of ["0", "-3", "abc", "2x"]) {
      const result = await listarManifestacoesDaOuvidoria({ pagina: page });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.pagina.pagina).toBe(1);
    }

    const { bLeitura: bReading } = prepareBancos({
      leitura: {
        manifestacoes: [MAN],
        readError: () => ({ code: "PGRST103", message: "Requested range not satisfiable" }),
      },
    });
    const beyondEnd = await listarManifestacoesDaOuvidoria({ pagina: "9" });
    expect(beyondEnd.ok).toBe(true);
    if (beyondEnd.ok) {
      expect(beyondEnd.pagina.manifestacoes).toEqual([]);
      expect(beyondEnd.pagina.pagina).toBe(9);
    }
    expect(bReading.escritas).toHaveLength(0);
  });
});

describe("status change", () => {
  it("⭐ received → em_analise records with organization, id and status of origin, and AUDITA", async () => {
    const { bEscrita: bWrite } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "em_analise" });

    expect(result).toEqual({ ok: true, de: "recebida", para: "em_analise" });
    expect(bWrite.escritas).toHaveLength(1);
    expect(bWrite.escritas[0]!.tipo).toBe("update");
    expect(bWrite.escritas[0]!.patch).toEqual({
      status: "em_analise",
      updated_at: expect.any(String),
    });
    expect(bWrite.escritas[0]!.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["id", MAN.id],
      ["status", "recebida"],
    ]);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ouvidoria.status_updated",
        actorUserId: USER_ID,
        organizationId: ORG_ID,
        resourceType: "ouvidoria_manifestacao",
        resourceId: MAN.id,
        metadata: { de: "recebida", para: "em_analise", motivo: null, reabertura: false },
      }),
    );
  });

  it("⭐ completed → received WITHOUT reason is refused: nothing is written and nothing is audited", async () => {
    const { bEscrita: bWrite } = prepareBancos({
      leitura: { manifestacoes: [{ ...MAN, status: "concluida" }] },
    });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "recebida" });

    expect(result).toEqual({ ok: false, error: "motivo_obrigatorio" });
    expect(bWrite.escritas).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("⭐ completed → received WITH reason records and takes the reason to the track", async () => {
    const { bEscrita: bWrite } = prepareBancos({
      leitura: { manifestacoes: [{ ...MAN, status: "concluida" }] },
    });
    const reason = "A pessoa respondeu que o problema voltou.";

    const result = await mudarStatusDaManifestacao({
      id: MAN.id,
      status: "recebida",
      motivo: reason,
    });

    expect(result).toEqual({ ok: true, de: "concluida", para: "recebida" });
    expect(bWrite.escritas).toHaveLength(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ouvidoria.status_updated",
        metadata: { de: "concluida", para: "recebida", motivo: reason, reabertura: true },
      }),
    );
  });

  it("too short a reason is not a reason", async () => {
    const { bEscrita: bWrite } = prepareBancos({
      leitura: { manifestacoes: [{ ...MAN, status: "concluida" }] },
    });

    const result = await mudarStatusDaManifestacao({
      id: MAN.id,
      status: "recebida",
      motivo: "ok",
    });

    expect(result).toEqual({ ok: false, error: "motivo_obrigatorio" });
    expect(bWrite.escritas).toHaveLength(0);
  });

  it("skipping analysis (received → completed) is declined", async () => {
    const { bEscrita: bWrite } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "concluida" });

    expect(result).toEqual({ ok: false, error: "salto_de_etapa" });
    expect(bWrite.escritas).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("status equal to current is not transition", async () => {
    const { bEscrita: bWrite } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "recebida" });

    expect(result).toEqual({ ok: false, error: "mesmo_status" });
    expect(bWrite.escritas).toHaveLength(0);
  });

  it("⭐ compare-and-set: if the status changed between reading and writing, it's conflict (nothing written again)", async () => {
    prepareBancos({
      leitura: { manifestacoes: [{ ...MAN, status: "em_analise" }] },
      escrita: { manifestacoes: [{ ...MAN, status: "concluida" }] },
    });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "concluida" });

    expect(result).toEqual({ ok: false, error: "conflito" });
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("⭐ manifestation of another organization: not_found, no writing and no audit", async () => {
    const { bEscrita: bWrite } = prepareBancos({ leitura: { manifestacoes: [MAN_B] } });

    const result = await mudarStatusDaManifestacao({ id: MAN_B.id, status: "em_analise" });

    expect(result).toEqual({ ok: false, error: "not_found" });
    expect(bWrite.escritas).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("⭐ tracking session does not change status", async () => {
    followUp();
    const { bEscrita: bWrite } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await mudarStatusDaManifestacao({ id: MAN.id, status: "em_analise" });

    expect(result).toEqual({ ok: false, error: "forbidden_role" });
    expect(bWrite.escritas).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("role below admin does not change status", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    for (const role of ["agent", "manager", "viewer"] as const) {
      session(role);
      await expect(
        mudarStatusDaManifestacao({ id: MAN.id, status: "em_analise" }),
      ).resolves.toEqual({ ok: false, error: "forbidden_role" });
    }
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("request with extra field is rejected before any reading", async () => {
    const { bLeitura: bReading } = prepareBancos({ leitura: { manifestacoes: [MAN] } });

    const result = await mudarStatusDaManifestacao({
      id: MAN.id,
      status: "em_analise",
      organization_id: OUTRA_ORG,
    } as never);

    expect(result).toEqual({ ok: false, error: "validation_failed" });
    expect(bReading.escritas).toHaveLength(0);
    expect(mocks.loadAuthUser).not.toHaveBeenCalled();
  });
});

describe("the ombudsman screen", () => {
  it("⭐ viewer and agent do not see the screen: redirects instead of showing empty list", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    for (const role of ["agent", "manager", "viewer"] as const) {
      session(role);
      await expect(OuvidoriaPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
        "redirect:/app",
      );
    }

    expect(createClient).not.toHaveBeenCalled();
  });

  it("⭐ the follow-up session also does not see the detail screen", async () => {
    followUp();
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    await expect(
      ManifestacaoPage({ params: Promise.resolve({ id: MAN.id }) }),
    ).rejects.toThrow("redirect:/app");
  });

  it("admin sees protocol, channel and status — and RELATO is not in the list", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    render(await OuvidoriaPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText(MAN.protocolo)).toBeInTheDocument();
    expect(screen.getByText("Received")).toBeInTheDocument();

    expect(screen.queryByText(MAN.texto)).toBeNull();
  });

  it("the list obeys the URL filter", async () => {
    prepareBancos({
      leitura: {
        manifestacoes: [
          MAN,
          { ...MAN_B, organization_id: ORG_ID, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", protocolo: "OUV-20261028-EEEE5555", status: "concluida" },
        ],
      },
    });

    render(
      await OuvidoriaPage({ searchParams: Promise.resolve({ status: "concluida" }) }),
    );

    expect(screen.getByText("OUV-20261028-EEEE5555")).toBeInTheDocument();
    expect(screen.queryByText(MAN.protocolo)).toBeNull();
  });

  it("the detail shows the report to whom it is authorized", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN] } });

    render(await ManifestacaoPage({ params: Promise.resolve({ id: MAN.id }) }));

    expect(screen.getByText(MAN.texto)).toBeInTheDocument();
    expect(screen.getByText(MAN.protocolo)).toBeInTheDocument();


    expect(screen.getByRole("heading", { name: "Change status" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Under review" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Completed" })).toBeNull();
  });

  it("the key to receive manifestations shows the status recorded in the company", async () => {
    prepareBancos({ leitura: { manifestacoes: [], organizationSettings: { ouvidoria: { ativa: true } } } });
    render(await OuvidoriaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("switch", { name: "Receive submissions in this company" })).toBeChecked();
  });

  it("without the key recorded, receiving manifestations appears turned off", async () => {
    prepareBancos({ leitura: { manifestacoes: [] } });
    render(await OuvidoriaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("switch", { name: "Receive submissions in this company" })).not.toBeChecked();
  });

  it("detail from another organization: 'not found' and the report does not appear", async () => {
    prepareBancos({ leitura: { manifestacoes: [MAN_B] } });

    render(await ManifestacaoPage({ params: Promise.resolve({ id: MAN_B.id }) }));

    expect(screen.getByText("Submission not found.")).toBeInTheDocument();
    expect(screen.queryByText(MAN_B.texto)).toBeNull();
  });
});
