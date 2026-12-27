import { beforeEach, describe, expect, it, vi } from "vitest";


const ops: string[] = [];
const inserts: {
  tabela: string;
  payload: Record<string, unknown>;
  opcoes?: Record<string, unknown>;
}[] = [];
const updates: { tabela: string; patch: Record<string, unknown> }[] = [];
const removes: { bucket: string; caminhos: string[] }[] = [];

let contactRow: { avatar_storage_path: string | null } | null = null;
let queuePending: Record<string, unknown>[] = [];
let errorRemove: { message: string } | null = null;
let errorInsert: { code?: string; message: string } | null = null;

const rpcMock = vi.fn();

function chain(resolve: () => Promise<unknown>): Record<string, unknown> {
  const target = {};
  const proxy: Record<string, unknown> = new Proxy(target, {
    get(t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, failure: (e: unknown) => unknown) =>
          resolve().then(ok, failure);
      }
      if (prop === "maybeSingle" || prop === "single") return () => resolve();
      return () => proxy;
    },
  }) as Record<string, unknown>;
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () =>
        chain(async () => {
          ops.push(`select:${table}`);
          return table === "contacts"
            ? { data: contactRow, error: null }
            : { data: queuePending, error: null };
        }),
      insert: (payload: Record<string, unknown>) =>
        chain(async () => {
          ops.push(`insert:${table}`);
          inserts.push({ tabela: table, payload });
          return { error: errorInsert };
        }),
      upsert: (payload: Record<string, unknown>, options?: Record<string, unknown>) =>
        chain(async () => {
          ops.push(`insert:${table}`);
          inserts.push({ tabela: table, payload, opcoes: options });
          return { error: errorInsert };
        }),
      delete: () =>
        chain(async () => {
          ops.push(`delete:${table}`);
          return { error: null };
        }),
      update: (patch: Record<string, unknown>) =>
        chain(async () => {
          ops.push(`update:${table}`);
          updates.push({ tabela: table, patch });
          return { error: null };
        }),
    }),
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          ops.push(`storage.remove:${bucket}`);
          removes.push({ bucket, caminhos: paths });
          return { error: errorRemove };
        },
      }),
    },
    rpc: (...args: unknown[]) => {
      ops.push("rpc");
      return rpcMock(...args);
    },
  }),
}));

import { cascadeRedactContact } from "@/lib/lgpd/redact-cascade";
import { drainStorageRedactionQueue } from "@/lib/lgpd/storage-redaction-queue";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const ORDER = "33333333-3333-4333-8333-333333333333";
const PATH = `${ORG}/avatars/${CONTACT}.jpg`;

beforeEach(() => {
  ops.length = 0;
  inserts.length = 0;
  updates.length = 0;
  removes.length = 0;
  queuePending = [];
  errorRemove = null;
  errorInsert = null;
  contactRow = { avatar_storage_path: PATH };
  rpcMock.mockReset().mockResolvedValue({
    data: { already_anonymized: false, counts: { contacts: 1 }, media_paths: [] },
    error: null,
  });
});

describe("cascadeRedactContact — profile picture", () => {
  it("queue the photo file and reset the contact column", async () => {
    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      tabela: "storage_redaction_queue",
      payload: {
        organization_id: ORG,
        request_id: ORDER,
        bucket: "whatsapp-media",
        object_path: PATH,
      },
    });

    const zeroing = updates.find((u) => u.tabela === "contacts");
    expect(zeroing?.patch).toMatchObject({ avatar_storage_path: null });
  });

  it("path outside the exact shape releases the pointer and does not enter the queue", async () => {
    contactRow = { avatar_storage_path: `${ORG}/avatars/outro-contato.jpg` };

    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER });

    expect(inserts).toEqual([]);
    expect(updates.find((u) => u.tabela === "contacts")?.patch).toMatchObject({ avatar_storage_path: null });
  });

  it("enqueue BEFORE calling the RPC — after that the path might no longer exist", async () => {
    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER });

    const postInsert = ops.indexOf("insert:storage_redaction_queue");
    const postRpc = ops.indexOf("rpc");
    expect(postInsert).toBeGreaterThanOrEqual(0);
    expect(postRpc).toBeGreaterThanOrEqual(0);
    expect(postInsert).toBeLessThan(postRpc);
  });

  it("contact without photo does not queue anything and the cascade continues normally", async () => {
    contactRow = { avatar_storage_path: null };

    const result = await cascadeRedactContact({
      organizationId: ORG,
      contactId: CONTACT,
      requestId: ORDER,
    });

    expect(inserts).toHaveLength(0);
    expect(updates.filter((u) => u.tabela === "contacts")).toHaveLength(0);
    expect(ops).toContain("rpc");
    expect(result.alreadyAnonymized).toBe(false);
  });

  it("queuing is scoped by the organization in all reading and writing", async () => {


    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER });
    expect(inserts[0]?.payload).toMatchObject({ organization_id: ORG });
  });

  it("note attachment with path outside the organization does not enter the queue", async () => {
    const OWN = `${ORG}/conversa/nota.jpg`;
    queuePending = [
      { id: "c1", media_storage_path: `outra-org/conversa/nota.jpg` },
      { id: "c2", media_storage_path: OWN },
    ] as unknown as typeof queuePending;

    await cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER });

    const inQueue = inserts
      .filter((i) => i.tabela === "storage_redaction_queue" && i.payload.bucket === "internal-media")
      .map((i) => i.payload.object_path);
    expect(inQueue).toEqual([OWN]);
  });

  it("queuing that fails cannot reset the pointer — that would be losing track of the file", async () => {
    errorInsert = { code: "23505", message: "duplicate key value violates unique constraint" };

    await expect(
      cascadeRedactContact({ organizationId: ORG, contactId: CONTACT, requestId: ORDER }),
    ).rejects.toThrow();

    expect(updates.find((u) => u.tabela === "contacts")).toBeUndefined();
    expect(ops).not.toContain("rpc");
  });
});

describe("drainStorageRedactionQueue — the file leaves the bucket", () => {
  it("removes the object from the bucket and marks the line as deleted", async () => {

    queuePending = [
      { id: "fila-1", organization_id: ORG, bucket: "whatsapp-media", object_path: PATH, attempts: 0 },
    ];

    const stats = await drainStorageRedactionQueue({ limit: 10 });

    expect(removes).toEqual([{ bucket: "whatsapp-media", caminhos: [PATH] }]);
    expect(stats).toMatchObject({ attempted: 1, deleted: 1, failed: 0 });
    expect(updates.find((u) => u.tabela === "storage_redaction_queue")?.patch).toMatchObject({
      status: "deleted",
    });
  });

  it.each([
    ["outra organização", "outra-org/avatars/x.jpg"],
    ["prefixo parecido", `${ORG}-x/avatars/x.jpg`],
    ["barra inicial", `/${ORG}/avatars/x.jpg`],
    ["subida de pasta", `${ORG}/../outra-org/x.jpg`],
    ["ponto", `${ORG}/./x.jpg`],
    ["segmento vazio", `${ORG}//x.jpg`],
    ["contrabarra", `${ORG}/pasta\\x.jpg`],
  ])("path outside the organization is not removed: %s", async (name, path) => {
    queuePending = [
      { id: "fila-fora", organization_id: ORG, bucket: "whatsapp-media", object_path: path, attempts: 0 },
    ];

    const stats = await drainStorageRedactionQueue({ limit: 10 });

    expect(removes).toEqual([]);
    expect(stats).toMatchObject({ attempted: 1, skipped: 1, deleted: 0, failed: 0 });
    expect(updates.find((u) => u.tabela === "storage_redaction_queue")?.patch).toMatchObject({
      status: "skipped",
      error_message: "path_outside_organization",
    });
  });

  it("object already absent becomes skipped, does not remain in eternal retry", async () => {
    queuePending = [
      { id: "fila-2", organization_id: ORG, bucket: "whatsapp-media", object_path: PATH, attempts: 0 },
    ];
    errorRemove = { message: "Object not found" };

    const stats = await drainStorageRedactionQueue({ limit: 10 });

    expect(stats).toMatchObject({ attempted: 1, skipped: 1, deleted: 0 });
    expect(updates.find((u) => u.tabela === "storage_redaction_queue")?.patch).toMatchObject({
      status: "skipped",
    });
  });
});
