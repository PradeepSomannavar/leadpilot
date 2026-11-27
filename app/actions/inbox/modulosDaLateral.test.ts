import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHAVE_DOS_MODULOS, MODULOS_DA_LATERAL, modulosPadrao } from "@/lib/inbox/modulos-da-lateral";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  audit: vi.fn(),
  loadAuthUser: vi.fn(),
  supportWriteError: vi.fn(),
  updateUser: vi.fn(),
  revalidatePath: vi.fn(),
  /** The auth "database": per-user metadata returned by reads. */
  metadata: new Map<string, Record<string, unknown>>(),
  /** Who owns the session for this call. */
  sessao: "11111111-1111-4111-8111-111111111111",
  erroDeUpdate: null as null | { message: string },
  erroDeGet: null as null | { message: string },
}));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidatePath }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: h.loadAuthUser }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: h.supportWriteError }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      updateUser: async ({ data }: { data: Record<string, unknown> }) => {
        h.updateUser(data);
        if (h.erroDeUpdate) return { data: null, error: h.erroDeUpdate };
        const current = h.metadata.get(h.sessao) ?? {};
        h.metadata.set(h.sessao, { ...current, ...data });
        return { data: { user: { id: h.sessao } }, error: null };
      },
      getUser: async () => {
        if (h.erroDeGet) return { data: { user: null }, error: h.erroDeGet };
        return {
          data: { user: { id: h.sessao, user_metadata: h.metadata.get(h.sessao) ?? {} } },
          error: null,
        };
      },
    },
  }),
}));

import { carregarModulosDaLateral, salvarModulosDaLateral } from "./modulosDaLateral";

const metadataFor = (id: string) => h.metadata.get(id);

beforeEach(() => {
  vi.clearAllMocks();
  h.metadata.clear();
  h.sessao = A;
  h.erroDeUpdate = null;
  h.erroDeGet = null;
  h.supportWriteError.mockReturnValue(null);
  h.loadAuthUser.mockImplementation(async () => ({ id: h.sessao, support: null }));
});

describe("#3008 — saving the sidebar writes to the signed-in user's metadata", () => {
  it("saves the NORMALIZED (complete) list and returns the saved value", async () => {
    // The screen can send a subset, but metadata stores the full list because
    // it is the only source of ordering — a subset would erase the others' positions.
    const response = await salvarModulosDaLateral([{ id: "acervo", visivel: false }]);

    expect(response.ok).toBe(true);
    if (!response.ok) return;
    expect(response.modulos).toHaveLength(MODULOS_DA_LATERAL.length);
    expect(response.modulos[0]).toEqual({ id: "acervo", visivel: false });

    const saved = metadataFor(A)?.[CHAVE_DOS_MODULOS] as Array<{ id: string; visivel: boolean }>;
    expect(saved).toHaveLength(MODULOS_DA_LATERAL.length);
    expect(saved[0]).toEqual({ id: "acervo", visivel: false });
    expect(h.revalidatePath).toHaveBeenCalledWith("/app/inbox");
  });

  it("preserves the user's other metadata (name, language, reminders)", async () => {
    h.metadata.set(A, {
      full_name: "Maria",
      locale: "es",
      lembretes_de_tarefa: { task_due: true, task_overdue: false },
    });

    await salvarModulosDaLateral(modulosPadrao());

    const metadata = metadataFor(A)!;
    expect(metadata.full_name).toBe("Maria");
    expect(metadata.locale).toBe("es");
    expect(metadata.lembretes_de_tarefa).toEqual({ task_due: true, task_overdue: false });
    expect(metadata[CHAVE_DOS_MODULOS]).toHaveLength(MODULOS_DA_LATERAL.length);
  });

  it("audits order and visibility, and nothing else", async () => {
    await salvarModulosDaLateral([
      { id: "acervo", visivel: true },
      { id: "atividade", visivel: false },
    ]);

    expect(h.audit).toHaveBeenCalledTimes(1);
    const event = h.audit.mock.calls[0]![0] as {
      action: string;
      actorUserId: string;
      metadata: { visiveis: string[]; escondidos: string[]; ordem: string[] };
    };
    expect(event.action).toBe("user.inbox_modules_updated");
    expect(event.actorUserId).toBe(A);
    expect(event.metadata.ordem[0]).toBe("acervo");
    expect(event.metadata.escondidos).toEqual(["atividade"]);
    expect(event.metadata.visiveis).not.toContain("atividade");
  });
});

describe("#3008 — user A's preference does not affect user B's", () => {
  it("saving as A does not change B's metadata, and B still sees the current sidebar", async () => {
    h.sessao = A;
    await salvarModulosDaLateral([{ id: "acervo", visivel: false }]);

    // Nothing was saved for B, so their read returns the DEFAULT.
    h.sessao = B;
    const forB = await carregarModulosDaLateral();
    expect(forB.ok).toBe(true);
    expect(forB.modulos).toEqual(modulosPadrao());
    expect(metadataFor(B)).toBeUndefined();

    // A still sees the sidebar they chose.
    h.sessao = A;
    const forA = await carregarModulosDaLateral();
    expect(forA.modulos[0]).toEqual({ id: "acervo", visivel: false });
  });

  it("each user saves their own sidebar: both coexist in the same database", async () => {
    h.sessao = A;
    await salvarModulosDaLateral([
      { id: "acervo", visivel: true },
      { id: "atividade", visivel: false },
    ]);

    h.sessao = B;
    await salvarModulosDaLateral([
      { id: "acervo", visivel: false },
      { id: "atividade", visivel: true },
    ]);

    h.sessao = A;
    const forA = await carregarModulosDaLateral();
    h.sessao = B;
    const forB = await carregarModulosDaLateral();

    const isVisible = (modules: typeof forA.modulos, id: string) =>
      modules.find((m) => m.id === id)?.visivel;

    expect(isVisible(forA.modulos, "acervo")).toBe(true);
    expect(isVisible(forA.modulos, "atividade")).toBe(false);
    expect(isVisible(forB.modulos, "acervo")).toBe(false);
    expect(isVisible(forB.modulos, "atividade")).toBe(true);
    // B's metadata is not A's, and vice versa.
    expect(metadataFor(A)).not.toEqual(metadataFor(B));
  });
});

describe("#3008 — writes do not happen when they are not allowed", () => {
  it.each([
    ["lista vazia", []],
    ["id que não existe", [{ id: "modulo-inventado", visivel: true }]],
    ["sem a flag de visibilidade", [{ id: "acervo" }]],
    ["não é lista", "acervo"],
  ])("%s → validation rejection without touching the database", async (_case, input) => {
    const response = await salvarModulosDaLateral(input as never);

    expect(response).toEqual({ ok: false, erro: "validacao" });
    expect(h.updateUser).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("has nowhere to save without a session", async () => {
    h.loadAuthUser.mockResolvedValue(null);

    expect(await salvarModulosDaLateral(modulosPadrao())).toEqual({ ok: false, erro: "sessao" });
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("read-only support mode rejects before writing", async () => {
    h.supportWriteError.mockReturnValue("support_readonly" as never);

    expect(await salvarModulosDaLateral(modulosPadrao())).toEqual({
      ok: false,
      erro: "somente_leitura",
    });
    expect(h.updateUser).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("a GoTrue failure does not report success or write an audit entry", async () => {
    h.erroDeUpdate = { message: "session_not_found" };

    expect(await salvarModulosDaLateral(modulosPadrao())).toEqual({ ok: false, erro: "falha" });
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("#3008 — reading the sidebar never returns an empty list", () => {
  it("returns the default and `ok: false` without a session so the screen knows the read failed", async () => {
    h.loadAuthUser.mockResolvedValue(null);

    expect(await carregarModulosDaLateral()).toEqual({ ok: false, modulos: modulosPadrao() });
  });

  it("a GoTrue read failure returns the default, never a sidebar with no modules", async () => {
    // Failure here must not empty the sidebar: the screen must render SOMETHING,
    // and the default is the current sidebar — not a stack of empty `<aside>` elements.
    h.erroDeGet = { message: "network" };

    const response = await carregarModulosDaLateral();

    expect(response.ok).toBe(false);
    expect(response.modulos).toEqual(modulosPadrao());
  });

  it("invalid metadata for the key returns the full default", async () => {
    h.metadata.set(A, { [CHAVE_DOS_MODULOS]: "acervo primeiro" });

    expect(await carregarModulosDaLateral()).toEqual({ ok: true, modulos: modulosPadrao() });
  });
});
