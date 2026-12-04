import { describe, expect, it } from "vitest";

import { desfechoDoEnvio } from "@/lib/automation/desfecho-do-envio";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";

describe("sendoutcome — the run tells what happened to the message", () => {
  it("message sent becomes successful", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "sent" });
    expect(d.status).toBe("success");
  });

  it.each(["delivered", "read"])("message %s is also success (the adapter has already confirmed)", (s) => {
    expect(desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: s }).status).toBe("success");
  });

  it("THE FAULT: failed message DOES NOT become successful", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "waha_error",
      error_message: "fetch failed",
    });
    expect(d.status).toBe("failed");
  });

  it("the failure comes with people's phrase, not with the adapter code", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "waha_error",
      error_message: "fetch failed",
    });

    expect(d.error).toContain("We couldn't reach the WhatsApp service.");
    expect(d.error).not.toBe("fetch failed");
  });

  it("error WITHOUT known translation still says something — never remains silent", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "codigo_que_ninguem_mapeou",
      error_message: "explosão inesperada",
    });
    expect(d.status).toBe("failed");
    expect(d.error).toBe("explosão inesperada");
  });

  it("message in the queue becomes POSTPONED, it does not fail — it can still go out", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "queued",
      metadata: { queued_reason: "channel_session_not_working" },
    });


    expect(d.status).toBe("postponed");
    expect(String(d.detail?.explicacao)).toContain("The chosen number isn't connected right now.");
  });

  it("queue WITHOUT a stated reason still explains the wait", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "queued" });
    expect(d.status).toBe("postponed");
    expect(d.detail?.reason).toBe("aguardando_o_canal");
    expect(String(d.detail?.explicacao)).not.toBe("");
  });

  it("state UNKNOWN open failure in information — never becomes success by default", () => {


    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "status_do_futuro" });
    expect(d.status).toBe("failed");
  });

  it("the message id travels in detail in all outcomes", () => {
    for (const status of ["sent", "failed", "queued", "status_do_futuro"]) {
      const d = desfechoDoEnvio("x", { id: "m-abc", status });
      expect(d.detail?.message_id).toBe("m-abc");
    }
  });

  it("the action type is preserved — the screen labels by it", () => {
    expect(desfechoDoEnvio("send_ai_message", { id: "m1", status: "sent" }).type).toBe(
      "send_ai_message",
    );
  });

  it("translation returns null for unknown code — caller decides the fallback text", () => {


    expect(fraseDaFalhaDeCanal("nao_existe")).toBeNull();
    expect(fraseDaFalhaDeCanal(null)).toBeNull();
    expect(fraseDaFalhaDeCanal("channel_archived")).toContain("This number was removed from the Connections Center.");
  });
});

describe("both send actions use the SAME translator", () => {
  it("no automation action derives the outcome on its own", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");

    const dir = join(process.cwd(), "lib", "automation", "actions");
    const actions = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));



    expect(actions.length).toBeGreaterThan(3);

    const culpadas: string[] = [];
    for (const file of actions) {
      const src = readFileSync(join(dir, file), "utf8");
      if (/\bsendMessageHandler\s*\(/.test(src) && !/\breportarEnvio\s*\(/.test(src)) {
        culpadas.push(file);
      }
    }
    expect(culpadas).toEqual([]);
  });
});

describe("the run aggregator also tells the truth", () => {

  function statusOfRun(statuses: string[]): string {
    const failed = statuses.filter((s) => s === "failed").length;
    const adiados = statuses.filter((s) => s === "postponed").length;
    return failed > 0
      ? failed === statuses.length
        ? "failed"
        : "partial"
      : adiados > 0
        ? "adiado"
        : "success";
  }

  it("THE DEFECT: a postponed action DOES NOT become a successful run", () => {
    expect(statusOfRun(["postponed"])).toBe("adiado");
  });

  it("success + postponed = postponed — something has not yet reached the customer", () => {


    expect(statusOfRun(["success", "postponed"])).toBe("adiado");
  });

  it("failure WINS postponement — whoever reads this needs to know that something broke", () => {
    expect(statusOfRun(["failed", "postponed"])).toBe("partial");
  });

  it("everything failed continues to be failed", () => {
    expect(statusOfRun(["failed", "failed"])).toBe("failed");
  });

  it("everything worked, it continues to be success", () => {
    expect(statusOfRun(["success", "success"])).toBe("success");
  });

  it("skipping is not deferring: a `skipped` action does not hold the run in deferred", () => {
    expect(statusOfRun(["success", "skipped"])).toBe("success");
  });

  it("the engine rule and this test rule are the SAME — otherwise the network watches something else", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(process.cwd(), "lib", "automation", "engine.ts"), "utf8");



    expect(source).toContain('results.filter((r) => r.status === "postponed")');
    expect(source).toContain('adiados > 0');

    expect(source).not.toContain('const status = failed === 0 ? "success"');
  });

  it("the SECOND aggregator — the manual resend — can only use the old ternary as long as nothing it executes knows how to defer", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const route = readFileSync(
      join(process.cwd(), "app", "api", "v1", "automation-rules", "runs", "[runId]", "resend", "route.ts"),
      "utf8",
    );

    const usesTernaryOld = route.includes('const status = failed === 0 ? "success"');
    if (!usesTernaryOld) return;


    const types = [...route.matchAll(/action\.type === "([a-z_]+)"/g)]
      .map((m) => m[1])
      .filter((x): x is string => typeof x === "string");
    expect(types.length).toBeGreaterThan(0);

    const FILE_OF_ACTION: Record<string, string> = {
      call_webhook: "call-webhook.ts",
      send_whatsapp_message: "send-whatsapp.ts",
      send_ai_message: "send-ai-message.ts",
    };
    for (const type of types) {
      const file = FILE_OF_ACTION[type];
      if (file === undefined) {
        throw new Error(`a rota executa "${type}", que este teste não mapeia — acrescente-o a ARQUIVO_DA_ACAO`);
      }
      const sourceOfAction = readFileSync(join(process.cwd(), "lib", "automation", "actions", file), "utf8");
      expect(
        sourceOfAction.includes("postponeUntil"),
        `"${type}" sabe adiar, e o reenvio ainda decide com \`failed === 0\` — ele vai gravar "Sucesso" para mensagem que não chegou`,
      ).toBe(false);
    }
  });
});
