import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
  /** Bloco gravado por `seed-e2e-queue.ts` — a conversa que este teste usa. */
  queue?: { conversation_id: string; contact_name: string };
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

function creds(): E2ECreds {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-e2e-credentials.ts"], {
    stdio: "inherit",
  });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

function semearConversa(): NonNullable<E2ECreds["queue"]> {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-e2e-queue.ts"], {
    stdio: "inherit",
  });
  const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
  if (!c.queue) throw new Error("bloco `queue` ausente em .e2e-creds.json após o seed");
  return c.queue;
}

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function chegarMensagem(conversationId: string, corpo: string): Promise<void> {
  await new Promise<void>((resolve, rejeitar) => {
    const filho = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/e2e-chega-mensagem.ts", conversationId, corpo],
      { cwd: process.cwd(), stdio: "inherit" },
    );
    filho.on("error", (erro: Error) => rejeitar(erro));
    filho.on("close", (codigo) =>
      codigo === 0
        ? resolve()
        : rejeitar(new Error(`e2e-chega-mensagem.ts saiu com código ${codigo}`)),
    );
  });
}

interface FrameDeSocket {
  direcao: "enviado" | "recebido";
  evento: string;
  topico: string;
  payload: string;
  ts: number;
}

function tokensDoTexto(texto: string): { role?: string; sub?: string }[] {
  const achados =
    texto.match(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g) ?? [];
  const claims: { role?: string; sub?: string }[] = [];
  for (const t of achados) {
    try {
      const json = Buffer.from(t.split(".")[1] ?? "", "base64url").toString("utf8");
      claims.push(JSON.parse(json) as { role?: string; sub?: string });
    } catch {
      // Não é JWT legível — segue para o próximo.
    }
  }
  return claims;
}

function escutarSockets(page: Page, frames: FrameDeSocket[]): void {
  page.on("websocket", (ws) => {
    const url = ws.url();
    frames.push({ direcao: "enviado", evento: "handshake", topico: url, payload: url, ts: Date.now() });
    const registrar = (direcao: "enviado" | "recebido", bruto: Buffer | string) => {
      const texto = bruto.toString();
      let evento = "<sem-evento>";
      let topico = "<sem-topico>";
      try {
        const arr = JSON.parse(texto) as [unknown, unknown, string, string, unknown];
        topico = String(arr[2]);
        evento = String(arr[3]);
      } catch {
        // Frame que não é JSON de evento (heartbeat, controle) — fica registrado
        // cru, sem inventar rótulo.
      }
      frames.push({ direcao, evento, topico, payload: texto, ts: Date.now() });
    };
    const brutoDoEvento = (e: string | Buffer | { payload: string | Buffer }): string | Buffer =>
      typeof e === "object" && e !== null && "payload" in e ? e.payload : e;
    ws.on("framesent", (evento) => registrar("enviado", brutoDoEvento(evento)));
    ws.on("framereceived", (evento) => registrar("recebido", brutoDoEvento(evento)));
  });
}

test.describe("inbox em tempo real", () => {
  test.describe.configure({ timeout: 120_000 });

  let c: E2ECreds;
  let fila: NonNullable<E2ECreds["queue"]>;

  test.beforeAll(() => {
    c = creds();
    fila = semearConversa();
  });

  test("mensagem que chega aparece na conversa aberta, sem recarregar", async ({ page }) => {
    const console_: string[] = [];
    page.on("console", (m) => console_.push(`${m.type()}: ${m.text()}`.slice(0, 300)));
    page.on("pageerror", (e) => console_.push(`pageerror: ${e.message}`.slice(0, 300)));

    const frames: FrameDeSocket[] = [];
    escutarSockets(page, frames);

    await login(page, c.users.manager!.email, c.password);

    const conversationId = fila.conversation_id;
    await page.goto(`/app/inbox?id=${conversationId}&filter=all`);

    await expect(
      page.getByRole("heading", { level: 2, name: fila.contact_name }),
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
      .poll(() => joins.filter((j) => tokensDoTexto(j.payload).length > 0).length, {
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
            .flatMap((f) => tokensDoTexto(f.payload))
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
      tokensDoTexto(j.payload).some((claims) => claims.role === "anon"),
    );
    expect(
      anonimos.map((j) => j.topico),
      "canal assinando como ANÔNIMO — é o defeito do #327 (a varredura de joins viu estas roles: " +
        JSON.stringify(frames.flatMap((f) => tokensDoTexto(f.payload).map((c) => c.role))) +
        ")",
    ).toHaveLength(0);

    const corpo = `chegou em tempo real ${Date.now()}`;
    await chegarMensagem(conversationId, corpo);

    const bolhas = thread.locator("p.whitespace-pre-wrap");

    try {
      await expect
        .poll(
          () =>
            frames.filter(
              (f) =>
                f.direcao === "recebido" &&
                f.evento === "postgres_changes" &&
                f.payload.includes(corpo),
            ).length,
          {
            timeout: 25_000,
            message: `o servidor não empurrou a mensagem pelo socket (corpo: ${corpo})`,
          },
        )
        .toBeGreaterThan(0);

      // ⚠️ 2) SEM reload. O SINTOMA, no valor: a bolha com este corpo existe —
      // uma vez só.
      await expect(bolhas.filter({ hasText: corpo })).toHaveCount(1, { timeout: 25_000 });

      // ⚠️ 3) E é a ÚLTIMA da fila — ordem, não presença.
      await expect(bolhas.last()).toContainText(corpo);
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
        rolesVistasNosTokens: frames.flatMap((f) => tokensDoTexto(f.payload).map((t) => t.role)),
        framesDoSocket: frames
          .slice(-25)
          .map((f) => `${f.direcao}:${f.evento}:${f.topico}`.slice(0, 160)),
        framesDeMensagemRecebidos: frames.filter(
          (f) => f.direcao === "recebido" && f.evento === "postgres_changes",
        ).length,
        conversationId,
        corpoEsperado: corpo,
      };
      console.info("[diag] estado dos canais:", JSON.stringify(diag));
      console.info("[diag] console do browser:", JSON.stringify(console_.slice(-40)));
      throw err;
    }

    // E entregou pelo CANAL, não pela rede de segurança: `divergencias` conta as
    // vezes em que o refetch trouxe novidade que o canal não tinha trazido.
    await expect(page.locator("[data-refetch-divergencias]")).toHaveAttribute(
      "data-refetch-divergencias",
      "0",
    );
    await expect(thread).toHaveAttribute("data-refetch-divergencias-mensagens", "0");

    console.info(
      "[inbox-tempo-real] prova do caminho:",
      JSON.stringify({
        rolesDosTokens: frames.flatMap((f) => tokensDoTexto(f.payload).map((t) => t.role)),
        framesDeMensagemRecebidos: frames.filter(
          (f) => f.direcao === "recebido" && f.evento === "postgres_changes",
        ).length,
      }),
    );

    // A evidência vai para `evidence/`, que é VERSIONADO — `.superpowers/` é
    // ignorado pelo git, e prova citada que ninguém consegue abrir não é prova.
    await page.screenshot({
      path: "evidence/inbox-tempo-real/mensagem-sem-reload.png",
      fullPage: true,
    });

    const primeiro = page.locator("[data-conversation-id]").first();
    await expect(primeiro).toHaveAttribute("data-conversation-id", conversationId, {
      timeout: 25_000,
    });
    await expect(primeiro).toContainText(corpo, { timeout: 25_000 });
  });
});
