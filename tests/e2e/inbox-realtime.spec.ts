import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
  queue?: { conversation_id: string; contact_name: string };
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

function creds(): E2ECreds {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-e2e-credentials.ts"], {
    stdio: "inherit",
  });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

function seedConversation(): NonNullable<E2ECreds["queue"]> {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-e2e-queue.ts"], {
    stdio: "inherit",
  });
  const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
  if (!c.queue) throw new Error("bloco `queue` ausente em .e2e-creds.json após o seed");
  return c.queue;
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function arriveMessage(conversationId: string, body: string): Promise<void> {
  await new Promise<void>((resolves, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/e2e-message-arrival.ts", conversationId, body],
      { cwd: process.cwd(), stdio: "inherit" },
    );
    child.on("error", (error: Error) => reject(error));
    child.on("close", (code) =>
      code === 0
        ? resolves()
        : reject(new Error(`e2e-chega-mensagem.ts saiu com código ${code}`)),
    );
  });
}

interface FrameOfSocket {
  direcao: "enviado" | "recebido";
  evento: string;
  topico: string;
  payload: string;
  ts: number;
}

function tokensOfText(text: string): { role?: string; sub?: string }[] {
  const achados =
    text.match(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g) ?? [];
  const claims: { role?: string; sub?: string }[] = [];
  for (const t of achados) {
    try {
      const json = Buffer.from(t.split(".")[1] ?? "", "base64url").toString("utf8");
      claims.push(JSON.parse(json) as { role?: string; sub?: string });
    } catch {
      // It is not a readable JWT — move on to the next one.
    }
  }
  return claims;
}

function escutarSockets(page: Page, frames: FrameOfSocket[]): void {
  page.on("websocket", (ws) => {
    const url = ws.url();
    frames.push({ direcao: "enviado", evento: "handshake", topico: url, payload: url, ts: Date.now() });
    const record = (direction: "enviado" | "recebido", bruto: Buffer | string) => {
      const text = bruto.toString();
      let event = "<sem-evento>";
      let topic = "<sem-topico>";
      try {
        const arr = JSON.parse(text) as [unknown, unknown, string, string, unknown];
        topic = String(arr[2]);
        event = String(arr[3]);
      } catch {
        // Frame that is not a JSON event (heartbeat, control) — stays recorded
        // raw, without inventing a label.
      }
      frames.push({ direcao: direction, evento: event, topico: topic, payload: text, ts: Date.now() });
    };
    const brutoOfEvent = (e: string | Buffer | { payload: string | Buffer }): string | Buffer =>
      typeof e === "object" && e !== null && "payload" in e ? e.payload : e;
    ws.on("framesent", (event) => record("enviado", brutoOfEvent(event)));
    ws.on("framereceived", (event) => record("recebido", brutoOfEvent(event)));
  });
}

test.describe("inbox in real time", () => {
  test.describe.configure({ timeout: 120_000 });

  let c: E2ECreds;
  let queue: NonNullable<E2ECreds["queue"]>;

  test.beforeAll(() => {
    c = creds();
    queue = seedConversation();
  });

  test("message that arrives appears in the open conversation, without reloading", async ({ page }) => {
    const consoleLocal: string[] = [];
    page.on("console", (m) => consoleLocal.push(`${m.type()}: ${m.text()}`.slice(0, 300)));
    page.on("pageerror", (e) => consoleLocal.push(`pageerror: ${e.message}`.slice(0, 300)));

    const frames: FrameOfSocket[] = [];
    escutarSockets(page, frames);

    await login(page, c.users.manager!.email, c.password);

    const conversationId = queue.conversation_id;
    await page.goto(`/app/inbox?id=${conversationId}&filter=all`);

    await expect(
      page.getByRole("heading", { level: 2, name: queue.contact_name }),
    ).toBeVisible({ timeout: 20_000 });

    await page.waitForTimeout(2_000);

    await expect(page.locator("[data-realtime-status]")).toHaveAttribute(
      "data-realtime-status",
      "subscribed",
      { timeout: 20_000 },
    );

    const thread = page.getByTestId("chat-thread");
    await expect(thread).toHaveAttribute("data-realtime-status-mensagens", "subscribed", {
      timeout: 20_000,
    });

    const joins = frames.filter((f) => f.direcao === "enviado" && f.evento === "phx_join");

    await expect
      .poll(() => joins.filter((j) => tokensOfText(j.payload).length > 0).length, {
        timeout: 20_000,
        message:
          "não foi possível ler o token de nenhum `phx_join` — instrumento quebrado, " +
          "não produto (ver frames no diagnóstico)",
      })
      .toBeGreaterThan(0);

    await expect
      .poll(
        () =>
          frames
            .flatMap((f) => tokensOfText(f.payload))
            .filter((claims) => claims.role === "authenticated").length,
        {
          timeout: 20_000,
          message:
            "nenhum canal assinou com o token do USUÁRIO — o socket está anônimo, " +
            "que é o defeito do #327",
        },
      )
      .toBeGreaterThan(0);

    const anonimos = joins.filter((j) =>
      tokensOfText(j.payload).some((claims) => claims.role === "anon"),
    );
    expect(
      anonimos.map((j) => j.topico),
      "canal assinando como ANÔNIMO — é o defeito do #327 (a varredura de joins viu estas roles: " +
        JSON.stringify(frames.flatMap((f) => tokensOfText(f.payload).map((c) => c.role))) +
        ")",
    ).toHaveLength(0);

    const body = `chegou em tempo real ${Date.now()}`;
    await arriveMessage(conversationId, body);

    const bubbles = thread.locator("p.whitespace-pre-wrap");

    try {
      await expect
        .poll(
          () =>
            frames.filter(
              (f) =>
                f.direcao === "recebido" &&
                f.evento === "postgres_changes" &&
                f.payload.includes(body),
            ).length,
          {
            timeout: 25_000,
            message: `o servidor não empurrou a mensagem pelo socket (corpo: ${body})`,
          },
        )
        .toBeGreaterThan(0);

      await expect(bubbles.filter({ hasText: body })).toHaveCount(1, { timeout: 25_000 });

      await expect(bubbles.last()).toContainText(body);
    } catch (err) {
      const diag = {
        canalDaLista: await page
          .locator("[data-realtime-status]")
          .getAttribute("data-realtime-status")
          .catch(() => "<ausente>"),
        canalDoThread: await thread
          .getAttribute("data-realtime-status-mensagens")
          .catch(() => "<ausente>"),
        perdasNaLista: await page
          .locator("[data-refetch-divergencias]")
          .getAttribute("data-refetch-divergencias")
          .catch(() => "<ausente>"),
        perdasNoThread: await thread
          .getAttribute("data-refetch-divergencias-mensagens")
          .catch(() => "<ausente>"),
        rolesVistasNosTokens: frames.flatMap((f) => tokensOfText(f.payload).map((t) => t.role)),
        framesDoSocket: frames
          .slice(-25)
          .map((f) => `${f.direcao}:${f.evento}:${f.topico}`.slice(0, 160)),
        framesDeMensagemRecebidos: frames.filter(
          (f) => f.direcao === "recebido" && f.evento === "postgres_changes",
        ).length,
        conversationId,
        corpoEsperado: body,
      };
      console.info("[diag] estado dos canais:", JSON.stringify(diag));
      console.info("[diag] console do browser:", JSON.stringify(consoleLocal.slice(-40)));
      throw err;
    }

    await expect(page.locator("[data-refetch-divergencias]")).toHaveAttribute(
      "data-refetch-divergencias",
      "0",
    );
    await expect(thread).toHaveAttribute("data-refetch-divergencias-mensagens", "0");

    console.info(
      "[inbox-tempo-real] prova do caminho:",
      JSON.stringify({
        rolesDosTokens: frames.flatMap((f) => tokensOfText(f.payload).map((t) => t.role)),
        framesDeMensagemRecebidos: frames.filter(
          (f) => f.direcao === "recebido" && f.evento === "postgres_changes",
        ).length,
      }),
    );

    await page.screenshot({
      path: "evidence/inbox-realtime/message-without-reload.png",
      fullPage: true,
    });

    const first = page.locator("[data-conversation-id]").first();
    await expect(first).toHaveAttribute("data-conversation-id", conversationId, {
      timeout: 25_000,
    });
    await expect(first).toContainText(body, { timeout: 25_000 });
  });
});
