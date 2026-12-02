import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ saude: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "provider-key",
  encryptWebhookSecret: async () => "enc",
}));
vi.mock("@/lib/channels/health", () => ({ resolverSaudeDaConexaoRemovida: h.saude }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));

import { desvincularPerfilSocial } from "./store";

const org = "org-1";

function fakeDb(activeItems: Record<string, unknown>[], all: Record<string, unknown>[], integration: boolean) {
  const deleted: string[] = [];
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let deleteLocal = false;
      let columns = "";
      const q = {
        select: (c = "*") => ((columns = c), q),
        delete: () => ((deleteLocal = true), q),
        update: () => q,
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        is: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => {
          if (deleteLocal) {
            if (table === "channel_integrations" && integration) {
              deleted.push(table);
              return { data: { organization_id: org }, error: null };
            }
            return { data: null, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (r: unknown) => void) => {
          const rows = table === "channel_sessions" ? (columns === "id" ? all : activeItems) : null;
          resolve({ data: rows, error: null });
        },
      };
      return q;
    },
  };
  return { db: db as never, apagou: deleted };
}

const channel = {
  id: "ch-1",
  zernio_account_id: "a".repeat(24),
  display_name: "Instagram · velha",
  status: "WORKING",
  metadata: {},
  updated_at: "2026-10-06T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.saude.mockResolvedValue("sem_mudanca");
});

it("Rejects with 409 for an active social channel without deleting anything", async () => {
  const { db, apagou: deletedLocal } = fakeDb([channel], [channel], true);
  await expect(desvincularPerfilSocial(db, org)).rejects.toMatchObject({
    status: 409,
  });
  await expect(desvincularPerfilSocial(db, org)).rejects.toThrow(/Arquive ou exclua/);
  expect(deletedLocal).toEqual([]);
  expect(h.saude).not.toHaveBeenCalled();
});

it("Deletes integration even without a remaining session", async () => {
  const { db, apagou: deletedLocal2 } = fakeDb([], [], true);
  await expect(desvincularPerfilSocial(db, org)).resolves.toEqual({
    desvinculado: true,
    avisos_fechados: "sem_mudanca",
  });
  expect(deletedLocal2).toEqual(["channel_integrations"]);
  expect(h.saude).not.toHaveBeenCalled();
});

it("Closes notices for remaining archived sessions", async () => {
  h.saude.mockResolvedValue("resolvido");
  const archived = { id: "ch-velha" };
  const { db, apagou: deletedLocal3 } = fakeDb([], [archived], true);
  await expect(desvincularPerfilSocial(db, org)).resolves.toEqual({
    desvinculado: true,
    avisos_fechados: "resolvido",
  });
  expect(deletedLocal3).toEqual(["channel_integrations"]);
  expect(h.saude).toHaveBeenCalledWith(db, {
    id: "ch-velha",
    organization_id: org,
    status: "STOPPED",
  });
});

it("Returns 404 without a linked profile", async () => {
  const { db, apagou: deletedLocal4 } = fakeDb([], [], false);
  await expect(desvincularPerfilSocial(db, org)).rejects.toMatchObject({ status: 404 });
  expect(deletedLocal4).toEqual([]);
});

it("Notice closure failure does not undo unlinking", async () => {
  h.saude.mockRejectedValue(new Error("ler os avisos abertos: 500"));
  const { db, apagou: deletedLocal5 } = fakeDb([], [{ id: "ch-velha" }], true);
  await expect(desvincularPerfilSocial(db, org)).resolves.toEqual({
    desvinculado: true,
    avisos_fechados: "falhou",
  });
  expect(deletedLocal5).toEqual(["channel_integrations"]);
  expect(h.warn).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ organization_id: org }),
  );
});
