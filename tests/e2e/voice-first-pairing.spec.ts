import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

test("the first session shows the QR after accepting and turning on the voice", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  expect(new URL(supabaseUrl).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  const db = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const id = randomUUID();
  const email = `voz-${id}@example.test`;
  const password = `Teste!${randomUUID()}`;
  const token = randomUUID();
  const session = randomUUID();
  const order: string[] = [];
  const ouvintes = new Set<ServerResponse>();
  let created = 0;
  let refused = 0;
  let processLocal: ChildProcess | undefined;
  let userId: string | undefined;

  const upstream = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      refused += 1;
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/api/events") {
      order.push("eventos");
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": conectado\n\n");
      ouvintes.add(res);
      req.on("close", () => ouvintes.delete(res));
      return;
    }
    if (req.method === "GET" && req.url === "/api/sessions") {
      order.push("listar");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ sessions: [] }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/sessions") {
      created += 1;
      order.push("criar");
      for (const ouvinte of ouvintes) {
        ouvinte.write(
          `data: ${JSON.stringify({
            type: "session-list",
            sessions: [{ id: session, name: `org_${id}`, jid: "", state: "qr", paired: false }],
          })}\n\n`,
        );
        ouvinte.write(
          `data: ${JSON.stringify({
            type: "auth-state",
            sessionId: session,
            qr: "qr-sintetico-do-e2e",
            paired: false,
          })}\n\n`,
        );
      }
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: session }));
      return;
    }
    if (req.method === "POST" && req.url === `/api/sessions/${session}/pair`) {
      order.push("parear");
      res.writeHead(405).end();
      return;
    }
    res.writeHead(404).end();
  });

  try {
    const org = await db.from("organizations").insert({
      id,
      slug: `voz-${id}`,
      display_name: "Empresa de teste de voz",
      legal_name: "Empresa de teste de voz",
      timezone: "America/Sao_Paulo",
      locale: "pt-BR",
      onboarded_at: new Date().toISOString(),
    });
    expect(org.error).toBeNull();
    const user = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Administrador de teste" },
    });
    expect(user.error).toBeNull();
    userId = user.data.user!.id;
    const bond = await db.from("user_organizations").insert({
      user_id: userId,
      organization_id: id,
      role: "admin",
      accepted_at: new Date().toISOString(),
    });
    expect(bond.error).toBeNull();

    await new Promise<void>((resolves) => upstream.listen(0, "127.0.0.1", resolves));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    const reserve = createServer();
    await new Promise<void>((resolves) => reserve.listen(0, "127.0.0.1", resolves));
    const port = (reserve.address() as AddressInfo).port;
    await new Promise<void>((resolves) => reserve.close(() => resolves()));
    const url = `http://127.0.0.1:${port}`;
    processLocal = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      {
        env: {
          ...process.env,
          NEXT_PUBLIC_APP_URL: url,
          WACALLS_API_BASE_URL: `http://127.0.0.1:${upstreamPort}`,
          WACALLS_API_TOKEN: token,
        },
        stdio: "ignore",
      },
    );
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(`${url}/login`)).status;
          } catch {
            return 0;
          }
        },
        { timeout: 45_000 },
      )
      .toBe(200);

    await page.goto(`${url}/login`);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: /^entrar$/i }).click();
    await page.waitForURL(/\/app(?:\/|$)/);
    await page.goto(`${url}/app/settings/security`);
    const panel = page.getByTestId("painel-voz");
    await expect(panel.getByRole("button", { name: "Turn on voice calling" })).toBeDisabled();
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: "Turn on voice calling" }).click();
    await expect(
      panel.getByText("On. Your team can make and receive calls through the connected number."),
    ).toBeVisible({ timeout: 20_000 });

    await page.goto(`${url}/app/connections?aba=voz`);
    await expect(page.getByText("Voice calling isn't set up.")).toHaveCount(0);
    await page.getByRole("button", { name: "Pair voice calling" }).click();
    const qr = page.getByAltText("QR code to pair voice calling");
    await expect(qr).toBeVisible({ timeout: 15_000 });
    expect(await qr.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(created).toBe(1);
    expect(refused).toBe(0);
    expect(order).toEqual(["eventos", "listar", "criar"]);
    const channel = await db
      .from("channel_sessions")
      .select("organization_id, provider, wacalls_session_id")
      .eq("organization_id", id)
      .eq("provider", "wacalls")
      .single();
    expect(channel.error).toBeNull();
    expect(channel.data?.wacalls_session_id).toBe(session);
    await page.screenshot({ path: testInfo.outputPath("primeiro-pareamento.png"), fullPage: true });
  } finally {
    for (const res of ouvintes) res.end();
    if (processLocal && processLocal.exitCode === null) {
      processLocal.kill("SIGTERM");
      await new Promise<void>((resolves) => processLocal!.once("exit", () => resolves()));
    }
    upstream.closeAllConnections();
    await new Promise<void>((resolves) => upstream.close(() => resolves()));
    await db.from("organizations").delete().eq("id", id);
    if (userId) await db.auth.admin.deleteUser(userId);
  }
});
