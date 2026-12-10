import { beforeEach, describe, expect, it, vi } from "vitest";

const steps: string[] = [];

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {
    steps.push("audit");
  }),
}));
vi.mock("@/lib/channels/disable-of-organization", () => ({
  tombstoneInventory: vi.fn((rows: Array<{ id: string }>) => ({
    canais: rows.map((l) => ({ id: l.id, provider: "p", wahaSessionName: `sessao-${l.id}`, meta: null })),
    sessaoDeVoz: "voz-da-lapide",
  })),
  inventoryOrganizationChannels: vi.fn(async () => {
    steps.push("canais.inventario");
    return {
      canais: [{ id: "canal-1", provider: "qr", wahaSessionName: "s1", meta: null }],
      sessaoDeVoz: "voz-1",
    };
  }),
  disconnectInventoriedChannels: vi.fn(async () => {
    steps.push("canais.desligar");
    return [{ id: "canal-1", provedor: "qr", desfecho: "ok" }];
  }),
}));
vi.mock("@/lib/wacalls/client", () => ({ getWacallsClient: () => ({}) }));
vi.mock("@/lib/voice/desparear", () => ({
  disconnectVoiceSessionOnTransport: vi.fn(async (_w: unknown, id: string) => {
    steps.push(`voz.desligar:${id}`);
  }),
}));
vi.mock("@/lib/nuvemshop/api-client", () => ({
  NuvemshopApiClient: class {
    async deleteWebhook(id: number) {
      steps.push(`nuvemshop.desligar:${id}`);
    }
  },
}));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: vi.fn(async () => "tok") }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/short-lived-cache", () => ({
  invalidateOrganization: vi.fn((...ids: string[]) => {
    steps.push(`cache.org:${ids.join(",")}`);
  }),
  invalidateUser: vi.fn((...ids: string[]) => {
    steps.push(`cache.usuarios:${ids.join(",")}`);
  }),
}));

import { audit } from "@/lib/audit";
import { disconnectInventoriedChannels, tombstoneInventory } from "@/lib/channels/disable-of-organization";

import { deleteOrganization, InterruptedDeletion, RejectedDeletion } from "./exclusao";

const ORG = "7e0a0000-0000-4000-8000-0000000000ee";
const ACTOR = "7e0a1111-0000-4000-8000-0000000000ff";

interface Scenario {
  status?: string;
  suspendedKind?: string | null;
  rpcErro?: { code: string; message: string } | null;
  arquivos?: Array<{ bucket_id: string; name: string }>;
  removiveis?: string[];
  deleteUserFalhaPara?: string[];
  auditoria?: Array<{ action: string; metadata: Record<string, unknown> }>;
  semVinculo?: string[];
}

function adminFake(c: Scenario) {
  const readSimple = (data: unknown) => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.maybeSingle = async () => ({ data, error: null });
    b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(r);
    return b;
  };
  return {
    from: (table: string) => {
      if (table === "organizations") {
        return readSimple(
          c.status === undefined
            ? null
            : {
                id: ORG,
                slug: "acme",
                status: c.status,
                suspended_kind: c.suspendedKind === undefined ? "administrativa" : c.suspendedKind,
              },
        );
      }
      if (table === "api_audit_log") {
        steps.push("lapide.leitura");
        const b: Record<string, unknown> = {};
        b.select = () => b;
        b.eq = () => b;
        b.in = () => b;
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: c.auditoria ?? [], error: null }).then(r);
        return b;
      }
      if (table === "tenant_integrations") {
        steps.push("nuvemshop.inventario");
        return readSimple({
          oauth_access_token_encrypted: "enc",
          store_metadata: { store_id: 9 },
          webhook_subscriptions: { "order/created": { id: 77 } },
        });
      }
      if (table === "cobranca_assinaturas") {
        return readSimple(null);
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
    rpc: vi.fn(async (fn: string, args?: unknown) => {
      steps.push(`rpc:${fn}`);
      if (fn === "fn_excluir_organizacao") {
        if (c.rpcErro) return { data: null, error: c.rpcErro };
        return {
          data: {
            slug: "acme",
            contagens: { membros: 2 },
            usuarios_removiveis: c.removiveis ?? [],
          },
          error: null,
        };
      }
      if (fn === "fn_logins_sem_vinculo") return { data: c.semVinculo ?? [], error: null };
      if (fn === "fn_arquivos_da_organizacao") {
        const a = args as { p_apos_bucket?: string | null; p_apos_nome?: string | null; p_limite?: number };
        const sorted = [...(c.arquivos ?? [])].sort((x, y) =>
          x.bucket_id === y.bucket_id ? (x.name < y.name ? -1 : 1) : x.bucket_id < y.bucket_id ? -1 : 1,
        );
        const after = sorted.filter(
          (o) =>
            a.p_apos_bucket == null ||
            o.bucket_id > a.p_apos_bucket ||
            (o.bucket_id === a.p_apos_bucket && o.name > (a.p_apos_nome ?? "")),
        );
        return { data: after.slice(0, Math.min(a.p_limite ?? Infinity, 1000)), error: null };
      }
      throw new Error(`rpc inesperada: ${fn}`);
    }),
    storage: {
      from: (bucket: string) => ({
        remove: vi.fn(async (names: string[]) => {
          steps.push(`storage:${bucket}:${names.length}`);
          return { error: null };
        }),
      }),
    },
    auth: {
      admin: {
        deleteUser: vi.fn(async (id: string) => {
          steps.push(`auth.delete:${id}`);
          return (c.deleteUserFalhaPara ?? []).includes(id)
            ? { error: { message: "violates foreign key constraint" } }
            : { error: null };
        }),
      },
    },
  };
}

const entry = {
  orgId: ORG,
  atorId: ACTOR,
  confirmacao: "acme",
  motivo: "contrato encerrado pelo cliente",
  requestId: "req-1",
};

beforeEach(() => {
  steps.length = 0;
  vi.clearAllMocks();
});

const TRANSPORT = ["canais.desligar", "voz.desligar", "nuvemshop.desligar"];
const touchedTransport = () => steps.some((p) => TRANSPORT.some((t) => p.startsWith(t)));

describe("Rejections touch nothing", () => {
  it("ACTIVE organization rejects state_conflict without channel or database effects", async () => {
    const admin = adminFake({ status: "active" });
    await expect(deleteOrganization(admin as never, entry)).rejects.toMatchObject({
      codigo: "state_conflict",
    });
    expect(steps).toEqual([]);
  });

  it("BILLING suspension rejects exclusao_com_cobranca_pendente without inventory, database, transport or audit", async () => {
    const admin = adminFake({ status: "suspended", suspendedKind: "cobranca" });
    await expect(deleteOrganization(admin as never, entry)).rejects.toMatchObject({
      codigo: "exclusao_com_cobranca_pendente",
    });
    expect(steps).toEqual([]);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("Confirmation differing from slug rejects", async () => {
    const admin = adminFake({ status: "suspended" });
    await expect(
      deleteOrganization(admin as never, { ...entry, confirmacao: "outra" }),
    ).rejects.toMatchObject({ codigo: "confirmacao_divergente" });
    expect(steps).toEqual([]);
  });

  it("Nonexistent organization returns not_found", async () => {
    const admin = adminFake({});
    await expect(deleteOrganization(admin as never, entry)).rejects.toBeInstanceOf(
      RejectedDeletion,
    );
  });

  it("Short reasons reject before database reads", async () => {
    const admin = adminFake({ status: "suspended" });
    await expect(
      deleteOrganization(admin as never, { ...entry, motivo: "curto" }),
    ).rejects.toMatchObject({ codigo: "motivo_curto" });
  });
});

describe("Execution order", () => {
  it("Reads credentials BEFORE database; disables WhatsApp/voice/store AFTER commit, then Storage/logins/final record", async () => {
    const admin = adminFake({
      status: "suspended",
      arquivos: [
        { bucket_id: "whatsapp-media", name: `${ORG}/c/1.jpg` },
        { bucket_id: "brand-logos", name: `${ORG}/logo.png` },
      ],
      removiveis: ["u1"],
    });
    const r = await deleteOrganization(admin as never, entry);

    const i = (p: string) => {
      const n = steps.findIndex((x) => x.startsWith(p));
      expect(n, `passo ${p} em ${steps.join(", ")}`).toBeGreaterThanOrEqual(0);
      return n;
    };
    const database = i("rpc:fn_excluir_organizacao");
    expect(i("canais.inventario")).toBeLessThan(database);
    expect(i("nuvemshop.inventario")).toBeLessThan(database);
    for (const t of TRANSPORT) expect(i(t)).toBeGreaterThan(database);
    expect(i("storage:")).toBeGreaterThan(i("canais.desligar"));
    expect(i("auth.delete:u1")).toBeGreaterThan(database);
    expect(steps.at(-1)).toBe("audit");

    expect(steps).toContain("voz.desligar:voz-1");
    expect(steps).toContain("nuvemshop.desligar:77");
    expect(r.voz).toBe("ok");
    expect(r.nuvemshop).toBe("ok");
    expect(r.arquivos).toEqual({ encontrados: 2, removidos: 2, falhas: 0 });
    expect(r.usuarios.removidos).toEqual(["u1"]);
    expect(r.canais[0]).toMatchObject({ id: "canal-1", desfecho: "ok" });
  });

  it("Null suspension type is administrative and permits deletion", async () => {
    const admin = adminFake({ status: "suspended", suspendedKind: null });
    const r = await deleteOrganization(admin as never, entry);
    expect(r.slug).toBe("acme");
  });

  it("GoTrue-refused login deletion remains RETAINED without aborting deletion", async () => {
    const admin = adminFake({
      status: "suspended",
      removiveis: ["u1", "u2"],
      deleteUserFalhaPara: ["u2"],
    });
    const r = await deleteOrganization(admin as never, entry);
    expect(r.usuarios.removidos).toEqual(["u1"]);
    expect(r.usuarios.mantidos.map((m) => m.id)).toEqual(["u2"]);
  });
});

describe("Storage beyond one page", () => {
  it("All 1,200 files are removed; PostgREST's 1000-row cap is not completion", async () => {
    const files = Array.from({ length: 1200 }, (_, i) => ({
      bucket_id: i % 3 === 0 ? "brand-logos" : "whatsapp-media",
      name: `${ORG}/f/${String(i).padStart(5, "0")}.bin`,
    }));
    const admin = adminFake({ status: "suspended", arquivos: files });
    const r = await deleteOrganization(admin as never, entry);
    expect(r.arquivos).toEqual({ encontrados: 1200, removidos: 1200, falhas: 0 });
    const removedItems = steps
      .filter((p) => p.startsWith("storage:"))
      .reduce((n, p) => n + Number(p.split(":")[2]), 0);
    expect(removedItems).toBe(1200);
  });
});

describe("Database rejection leaves external resources intact", () => {
  it("PT409 reactivation race becomes state_conflict with zero transport, Storage, login or audit effects", async () => {
    const admin = adminFake({
      status: "suspended",
      rpcErro: { code: "PT409", message: "organizacao_nao_suspensa" },
      removiveis: ["u1"],
    });
    await expect(deleteOrganization(admin as never, entry)).rejects.toMatchObject({
      codigo: "state_conflict",
    });
    expect(touchedTransport()).toBe(false);
    expect(steps.some((p) => p.startsWith("storage:") || p.startsWith("auth.delete"))).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("PT409 organizacao_com_cobranca_pendente becomes exclusao_com_cobranca_pendente after billing-type race", async () => {
    const admin = adminFake({
      status: "suspended",
      rpcErro: { code: "PT409", message: "organizacao_com_cobranca_pendente" },
    });
    await expect(deleteOrganization(admin as never, entry)).rejects.toMatchObject({
      codigo: "exclusao_com_cobranca_pendente",
    });
    expect(touchedTransport()).toBe(false);
  });

  it("PT409 organizacao_com_assinatura_viva from trigger 0601 has dedicated code/message", async () => {
    const admin = adminFake({
      status: "suspended",
      rpcErro: { code: "PT409", message: "organizacao_com_assinatura_viva" },
    });
    const rejection = await deleteOrganization(admin as never, entry).catch((e: unknown) => e);
    expect(rejection).toBeInstanceOf(RejectedDeletion);
    expect(rejection).toMatchObject({ codigo: "exclusao_com_assinatura_viva" });
    const messageLocal = (rejection as Error).message;
    expect(messageLocal).toMatch(/This company still has an active subscription with the billing provider\./);
    expect(messageLocal).toMatch(/Cancel the subscription before deleting:/);
    expect(messageLocal).not.toMatch(/falta de pagamento|não está mais suspensa/);
    expect(touchedTransport()).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("Lost RPC response without code throws ExclusaoInterrompida because commit may have happened", async () => {
    const admin = adminFake({
      status: "suspended",
      rpcErro: { code: "", message: "TypeError: fetch failed" },
    });
    await expect(deleteOrganization(admin as never, entry)).rejects.toBeInstanceOf(
      InterruptedDeletion,
    );
  });

  it("Other transaction errors throw while WhatsApp, voice and store stay connected", async () => {
    const admin = adminFake({
      status: "suspended",
      rpcErro: { code: "P0001", message: "organizacao_exclusao_incompleta" },
    });
    await expect(deleteOrganization(admin as never, entry)).rejects.toThrow(/exclusao_banco/);
    expect(touchedTransport()).toBe(false);
  });
});

describe("Interruption after commit resumes on retry", () => {
  const TOMBSTONE = {
    action: "organization.deleted",
    metadata: {
      slug: "acme",
      contagens: { membros: 2 },
      membros: ["u1", "u2"],
      inventario_externo: {
        canais: [{ id: "c-1" }, { id: "c-2" }],
        nuvemshop_store_id: "9",
      },
    },
  };

  it("Postcommit throws become ExclusaoInterrompida, never a false claim that nothing was deleted", async () => {
    vi.mocked(disconnectInventoriedChannels).mockRejectedValueOnce(new Error("processo caiu"));
    const admin = adminFake({ status: "suspended" });
    await expect(deleteOrganization(admin as never, entry)).rejects.toBeInstanceOf(
      InterruptedDeletion,
    );
  });

  it("An erased organization with unfinished tombstone resumes transport, Storage and login cleanup from tombstone", async () => {
    const admin = adminFake({
      auditoria: [TOMBSTONE],
      semVinculo: ["u1"],
      arquivos: [{ bucket_id: "whatsapp-media", name: `${ORG}/x.jpg` }],
    });
    const r = await deleteOrganization(admin as never, entry);

    expect(tombstoneInventory).toHaveBeenCalledWith([{ id: "c-1" }, { id: "c-2" }]);
    const inventory = vi.mocked(disconnectInventoriedChannels).mock.calls[0]![0];
    expect(inventory.canais.map((c) => c.wahaSessionName)).toEqual(["sessao-c-1", "sessao-c-2"]);
    expect(steps).toContain("voz.desligar:voz-da-lapide");
    expect(r.nuvemshop).toBe("falhou");
    expect(r.arquivos).toEqual({ encontrados: 1, removidos: 1, falhas: 0 });
    expect(admin.rpc).toHaveBeenCalledWith("fn_logins_sem_vinculo", { p_users: ["u1", "u2"] });
    expect(r.usuarios.removidos).toEqual(["u1"]);
    expect(admin.rpc).not.toHaveBeenCalledWith("fn_excluir_organizacao", expect.anything());
    const final = vi.mocked(audit).mock.calls.at(-1)![0] as { action: string; metadata: Record<string, unknown> };
    expect(final.action).toBe("organization.deletion_completed");
    expect(final.metadata.retomada).toBe(true);
  });

  it("An existing final record returns not_found without redoing work", async () => {
    const admin = adminFake({
      auditoria: [TOMBSTONE, { action: "organization.deletion_completed", metadata: {} }],
    });
    await expect(deleteOrganization(admin as never, entry)).rejects.toMatchObject({ codigo: "not_found" });
    expect(disconnectInventoriedChannels).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("A retry ID differing from tombstone returns confirmacao_divergente without work", async () => {
    const admin = adminFake({ auditoria: [TOMBSTONE] });
    await expect(
      deleteOrganization(admin as never, { ...entry, confirmacao: "outra" }),
    ).rejects.toMatchObject({ codigo: "confirmacao_divergente" });
    expect(disconnectInventoriedChannels).not.toHaveBeenCalled();
  });
});

describe("Short authorization cache never retains former membership until TTL", () => {
  it("Invalidates organization immediately after commit before external effects; invalidates login after deletion", async () => {
    const admin = adminFake({ status: "suspended", removiveis: ["u1", "u2"], deleteUserFalhaPara: ["u2"] });
    await deleteOrganization(admin as never, entry);

    const i = (p: string) => {
      const n = steps.indexOf(p);
      expect(n, `passo ${p} em ${steps.join(", ")}`).toBeGreaterThanOrEqual(0);
      return n;
    };
    expect(i(`cache.org:${ORG}`)).toBeGreaterThan(i("rpc:fn_excluir_organizacao"));
    expect(i(`cache.org:${ORG}`)).toBeLessThan(i("canais.desligar"));
    expect(i("cache.usuarios:u1")).toBeGreaterThan(i("auth.delete:u1"));
    expect(steps.filter((p) => p.startsWith("cache."))).toEqual([`cache.org:${ORG}`, "cache.usuarios:u1"]);
  });

  it("Database rejection invalidates nothing because the organization still exists", async () => {
    const admin = adminFake({ status: "suspended", rpcErro: { code: "PT409", message: "x" } });
    await expect(deleteOrganization(admin as never, entry)).rejects.toBeInstanceOf(RejectedDeletion);
    expect(steps.filter((p) => p.startsWith("cache."))).toEqual([]);
  });

  it("Resume also invalidates because the interrupted attempt may not have reached invalidation", async () => {
    const admin = adminFake({
      auditoria: [{ action: "organization.deleted", metadata: { slug: "acme", membros: ["u1"], inventario_externo: { canais: [] } } }],
      semVinculo: ["u1"],
    });
    await deleteOrganization(admin as never, entry);
    expect(steps.filter((p) => p.startsWith("cache."))).toEqual([`cache.org:${ORG}`, "cache.usuarios:u1"]);
  });
});
