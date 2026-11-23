import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  insertError: null as { code: string; message: string } | null,
  audit: vi.fn(),
  insertRow: vi.fn(),
  escrita: vi.fn(async () => ({
    user: { id: "owner" },
    platformAdmin: { user_id: "owner", scope: "full", mfa_required: false },
  })),
  respostas: {} as Record<
    string,
    Array<{ data: unknown; error: { code: string; message: string } | null }>
  >,
  /** Row returned by the insert's `single()` when there is no `insertError`. */
  runInserido: { id: "run-novo", status: "dispatched" } as Record<string, unknown> | null,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "owner", is_platform_admin: true }),
  mfaEmDivida: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: mocks.escrita,
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        insert: (row: unknown) => {
          mocks.insertRow(row);
          return query;
        },
        maybeSingle: async () => {
          const queue = mocks.respostas[table] ?? [];
          if (queue.length > 0) return queue.shift()!;
          return {
            data:
              table === "system_version"
                ? { current_version: "1.0.0", latest_version: "1.1.0" }
                : null,
            error: null,
          };
        },
        single: async () => ({ data: mocks.runInserido, error: mocks.insertError }),
      };
      return query;
    },
  }),
}));

import { POST } from "./route";
import { confirmedRuntime } from "@/tests/helpers/runtime-confirmation";
import { logger } from "@/lib/logger";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.insertError = null;
  mocks.respostas = {};
  mocks.runInserido = { id: "run-novo", status: "dispatched" };
});

it("explica a preparação de extensão que bloqueia a atualização sem despachar um run", async () => {
  mocks.insertError = { code: "P0001", message: "extension_preparation_in_progress" };
  const response = await POST(
    new NextRequest("http://localhost/api/v1/system/update", { method: "POST" }),
  );
  expect(response.status).toBe(409);
  const body = await response.json();
  expect(body.error.code).toBe("state_conflict");
  expect(body.error.message).toContain("Open Extensions:");
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("a recusa nomeia as duas saídas da preparação: quem pediu retoma, qualquer responsável cancela", async () => {
  // The same pair of ways out that extension management offers (`SQL_ERRORS`): a refusal that
  // only said "an extension is in preparation" would leave the VPS operator with nothing to do.
  mocks.insertError = { code: "P0001", message: "extension_preparation_in_progress" };
  const response = await POST(
    new NextRequest("http://localhost/api/v1/system/update", { method: "POST" }),
  );
  const { error } = await response.json();
  expect(error.message).toContain("Recent activity");
  expect(error.message).toContain("in Recent activity, whoever requested it can resume the request, and any installation owner can cancel it before updating the system.");
  expect(error.message).toContain("in Recent activity, whoever requested it can resume the request, and any installation owner can cancel it before updating the system.");
});

it("não disfarça falha de infraestrutura como conflito de extensão", async () => {
  mocks.insertError = { code: "08006", message: "connection failed" };
  const response = await POST(
    new NextRequest("http://localhost/api/v1/system/update", { method: "POST" }),
  );
  expect(response.status).toBe(500);
  expect((await response.json()).error.message).not.toContain("Abra Extensões");
});

it("support_readonly não dispara atualização: 403 forbidden_scope, nada gravado", async () => {
  const { EscritaDePlatformAdminNegada: PlatformAdminWriteDenied } = await import("@/lib/auth/requirePlatformAdmin");
  mocks.escrita.mockRejectedValueOnce(
    new PlatformAdminWriteDenied("forbidden_scope", "read-only"),
  );
  const response = await POST(
    new NextRequest("http://localhost/api/v1/system/update", { method: "POST" }),
  );
  expect(response.status).toBe(403);
  expect((await response.json()).error.code).toBe("forbidden_scope");
  expect(mocks.audit).not.toHaveBeenCalled();
});

function reqDeVolta() {
  return new NextRequest("http://localhost/api/v1/system/update", {
    method: "POST",
    body: JSON.stringify({ rollback: true }),
  });
}

/** What the route reads from `system_update_runs`: first the last run, then the guard. */
function withRuns(lastAttempt: unknown, inProgress: unknown = null) {
  mocks.respostas.system_update_runs = [
    { data: lastAttempt, error: null },
    { data: inProgress, error: null },
  ];
}

it("registra a volta com alvo na versão de onde se saiu, e não na última publicada", async () => {
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  const res = await POST(reqDeVolta());
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data.to_version).toBe("v1.0.0");
  expect(body.data.run_id).toBe("run-novo");
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "system.update_requested",
      metadata: expect.objectContaining({
        from_version: "1.0.0",
        to_version: "v1.0.0",
        rollback: true,
      }),
    }),
  );
});

it("uma volta também serve quando o sistema está em dia — a recusa 'você já está na mais recente' é só do caminho de atualizar", async () => {
  mocks.respostas.system_version = [
    { data: { current_version: "1.1.0", latest_version: "1.1.0" }, error: null },
  ];
  withRuns({ id: "run-quebrado", status: "failed_rolled_back", from_version: "1.0.0" });
  const res = await POST(reqDeVolta());
  expect(res.status).toBe(200);
  expect((await res.json()).data.to_version).toBe("v1.0.0");
});

it("recusa a volta quando o último run não é uma falha — sucesso não tem o que desfazer", async () => {
  withRuns({ id: "run-bom", status: "success", from_version: "1.0.0" });
  const res = await POST(reqDeVolta());
  expect(res.status).toBe(409);
  expect((await res.json()).error.message).toContain("There's no failed update to undo right now.");
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("recusa a volta quando a versão de onde se saiu não é publicada — e aponta o plano B", async () => {
  withRuns({ id: "run-dev", status: "failed", from_version: "dev-abc1234" });
  const res = await POST(reqDeVolta());
  expect(res.status).toBe(409);
  const { error } = await res.json();
  expect(error.message).toContain("I don't know which version to go back to:");
  expect(error.message).toContain("Whoever has access to the server can run the command the screen shows.");
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("a volta também obedece a cerca de atualização em andamento", async () => {
  withRuns(
    { id: "run-quebrado", status: "failed", from_version: "1.0.0" },
    {
      id: "run-em-curso",
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    },
  );
  const res = await POST(reqDeVolta());
  expect(res.status).toBe(409);
  expect((await res.json()).error.message).toContain("An update is already in progress.");
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("o caminho de atualizar continua registrando o pedido antigo sem corpo", async () => {
  const res = await POST(
    new NextRequest("http://localhost/api/v1/system/update", { method: "POST" }),
  );
  expect(res.status).toBe(200);
  // `to_version` is what is stored in `latest_version` — the route returns the
  // raw value without normalizing; the UI strips the "v" when displaying it.
  expect((await res.json()).data.to_version).toBe("1.1.0");
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        from_version: "1.0.0",
        to_version: "1.1.0",
        rollback: false,
      }),
    }),
  );
  const usualMetadata = mocks.audit.mock.calls[0]?.[0]?.metadata as Record<string, unknown>;
  expect(usualMetadata).not.toHaveProperty("force");
  expect(logger.info).not.toHaveBeenCalled();
});

function forceRequest() {
  return new NextRequest("http://localhost/api/v1/system/update", {
    method: "POST",
    body: JSON.stringify({ force: true }),
  });
}

it("registra a força com o alvo derivado do run de falha — e loga o comando que a tela mostra", async () => {
  hostWithForceSupport();
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  const res = await POST(forceRequest());
  expect(res.status).toBe(200);
  // The target is the UI's `comandoDeVolta` `--to`, not the last release (1.1.0).
  expect((await res.json()).data.to_version).toBe("v1.0.0");
  // Proof without SSH: the derived command is the SAME one the panel renders in
  // `<Comando>` — the panel test stitches the other end with this literal.
  expect(logger.info).toHaveBeenCalledWith(
    "[system/update] força pedida",
    expect.objectContaining({
      comando: "bash hostgator-setup-kit/update.sh --to v1.0.0 --force",
      alvo: "v1.0.0",
      run_anterior: "run-quebrado",
    }),
  );
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        to_version: "v1.0.0",
        rollback: false,
        force: true,
        comando: "bash hostgator-setup-kit/update.sh --to v1.0.0 --force",
      }),
    }),
  );
});

it("a força atravessa o 409 'você já está na versão mais recente' — é o estado que ela existe para sair", async () => {
  hostWithForceSupport(true, "1.1.0", "1.1.0");
  withRuns({ id: "run-quebrado", status: "failed_rolled_back", from_version: "1.0.0" });
  const res = await POST(forceRequest());
  expect(res.status).toBe(200);
  expect((await res.json()).data.to_version).toBe("v1.0.0");
});

it("força fora de release: sem `--to` derivado, com o `--force` puro no log", async () => {
  hostWithForceSupport();
  withRuns({ id: "run-dev", status: "failed", from_version: "dev-abc1234" });
  const res = await POST(forceRequest());
  expect(res.status).toBe(200);
  expect((await res.json()).data.to_version).toBe("1.1.0");
  expect(logger.info).toHaveBeenCalledWith(
    "[system/update] força pedida",
    expect.objectContaining({
      comando: "bash hostgator-setup-kit/update.sh --force",
      alvo: "1.1.0",
    }),
  );
  // And ROLLBACK still refuses this SAME run (409 "I do not know which version
  // to go back to") — the gap force closes without opening rollback for it.
  const volta = await POST(reqDeVolta());
  expect(volta.status).toBe(409);
});

it("recusa a força quando o último run não é uma falha — sucesso não tem o que forçar", async () => {
  hostWithForceSupport();
  withRuns({ id: "run-bom", status: "success", from_version: "1.0.0" });
  const res = await POST(forceRequest());
  expect(res.status).toBe(409);
  expect((await res.json()).error.message).toContain("There's no failed update to force right now.");
  expect(logger.info).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("a força também obedece a cerca de atualização em andamento", async () => {
  hostWithForceSupport();
  withRuns(
    { id: "run-quebrado", status: "failed", from_version: "1.0.0" },
    { id: "run-em-curso", status: "dispatched", dispatched_at: new Date().toISOString() },
  );
  const res = await POST(forceRequest());
  expect(res.status).toBe(409);
  expect((await res.json()).error.message).toContain("An update is already in progress.");
  expect(logger.info).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
});

function hostWithForceSupport(supported = true, current = "1.0.0", latest = "1.1.0") {
  const runtime = { ...confirmedRuntime(current), supports_forced_update: supported };
  mocks.respostas.system_version = [
    {
      data: {
        current_version: current,
        latest_version: latest,
        compare_failed: false,
        agent_last_seen_at: runtime.collected_at,
        runtime_confirmation: runtime,
      },
      error: null,
    },
  ];
}

it("persiste a intenção de força no próprio run para o heartbeat entregar ao host", async () => {
  hostWithForceSupport();
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  expect((await POST(forceRequest())).status).toBe(200);
  expect(mocks.insertRow).toHaveBeenCalledWith(
    expect.objectContaining({ force_requested: true, to_version: "v1.0.0" }),
  );
});

it("força a mesma versão confirmada sem exigir uma release posterior", async () => {
  hostWithForceSupport(true, "1.0.0", "1.0.0");
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  expect((await POST(forceRequest())).status).toBe(200);
  expect(mocks.insertRow).toHaveBeenCalledWith(expect.objectContaining({ force_requested: true }));
});

it("não promete força quando o código do host não anunciou suporte", async () => {
  hostWithForceSupport(false);
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  expect((await POST(forceRequest())).status).toBe(409);
  expect(mocks.insertRow).not.toHaveBeenCalled();
});

it("heartbeat legado sem capacidade não autoriza força mesmo com uma falha", async () => {
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  expect((await POST(forceRequest())).status).toBe(409);
  expect(mocks.insertRow).not.toHaveBeenCalled();
});

it("pedido normal continua sem força no run", async () => {
  expect(
    (await POST(new NextRequest("http://localhost/api/v1/system/update", { method: "POST" })))
      .status,
  ).toBe(200);
  expect(mocks.insertRow).toHaveBeenCalledWith(expect.objectContaining({ force_requested: false }));
});

it("força não substitui uma revisão personalizada mesmo com anúncio recente", async () => {
  const runtime = {
    ...confirmedRuntime("1.0.0", new Date().toISOString(), true),
    supports_forced_update: true,
  };
  mocks.respostas.system_version = [
    {
      data: {
        current_version: "1.0.0",
        latest_version: "1.1.0",
        runtime_confirmation: runtime,
        agent_last_seen_at: runtime.collected_at,
      },
      error: null,
    },
  ];
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0" });
  expect((await POST(forceRequest())).status).toBe(409);
  expect(mocks.insertRow).not.toHaveBeenCalled();
});

it("força preserva a exigência de MFA antes de ler ou inserir pedido", async () => {
  const { EscritaDePlatformAdminNegada: PlatformAdminWriteDenied } = await import("@/lib/auth/requirePlatformAdmin");
  mocks.escrita.mockRejectedValueOnce(
    new PlatformAdminWriteDenied("mfa_required", "confirme o código"),
  );
  const response = await POST(forceRequest());
  expect(response.status).toBe(403);
  expect((await response.json()).error.code).toBe("mfa_required");
  expect(mocks.insertRow).not.toHaveBeenCalled();
});

it("origem com sufixo de desenvolvimento não vira uma tag publicada no pedido de força", async () => {
  hostWithForceSupport();
  withRuns({ id: "run-quebrado", status: "failed", from_version: "1.0.0-dev" });
  const response = await POST(forceRequest());
  expect(response.status).toBe(200);
  expect((await response.json()).data.to_version).toBe("1.1.0");
  expect(mocks.insertRow).toHaveBeenCalledWith(
    expect.objectContaining({ to_version: "1.1.0", force_requested: true }),
  );
});
