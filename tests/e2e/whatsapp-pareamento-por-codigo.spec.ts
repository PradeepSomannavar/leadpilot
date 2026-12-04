import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const EVIDENCE = "evidence/pareamento-por-codigo";

test.use({ trace: "on" });
test.describe.configure({ timeout: 180_000 });

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

test("the code appears; expiring the QR without pairing releases the space and allows you to resume", async ({ page }) => {
  const receiverUrl = new URL(process.env.WAHA_API_BASE_URL ?? "");
  expect(["127.0.0.1", "localhost", "::1", "[::1]"]).toContain(receiverUrl.hostname);
  expect(receiverUrl.port).toBe("3999");

  const session = `pc-${randomUUID().slice(0, 8)}`;
  let state = "STOPPED";
  const ordersOfCode: { caminho: string; corpo: string }[] = [];
  const upstream = createServer((req, res) => {
    const url = req.url ?? "";
    const metodo = req.method ?? "";
    let body = "";
    req.on("data", (part: Buffer) => (body += part.toString("utf8")));
    req.on("end", () => {
      const json = (status: number, dado: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(dado));
      };
      const ofSession = `/api/sessions/${session}`;
      if (metodo === "GET" && url === ofSession) {
        return json(200, { name: session, status: state, engine: { engine: "NOWEB" }, config: {}, me: null });
      }
      if (metodo === "POST" && url === "/api/sessions") return json(201, { name: session });
      if (metodo === "POST" && url === `${ofSession}/stop`) {
        state = "STOPPED";
        return json(201, { name: session });
      }
      if (metodo === "POST" && url === `${ofSession}/start`) {
        state = "SCAN_QR_CODE";
        return json(201, { name: session });
      }
      if (metodo === "POST" && url === `/api/${session}/auth/request-code`) {
        ordersOfCode.push({ caminho: url, corpo: body });
        return json(201, { code: "abcd1234" });
      }
      if (metodo === "GET" && url === `/api/${session}/auth/qr?format=image`) {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"));
        return;
      }
      if (metodo === "GET" && url === "/api/server/version") return json(200, { engine: "NOWEB" });
      return json(404, { statusCode: 404, error: "Not Found", message: "Not Found" });
    });
  });
  await new Promise<void>((resolves, reject) => {
    upstream.once("error", reject);
    upstream.listen(Number(receiverUrl.port), receiverUrl.hostname, resolves);
  });

  const password = `Local-${randomUUID()}!`;
  const email = `pareamento-${randomUUID()}@invariant.test`;
  let userId = "";
  let org = "";
  try {
    const { data: created, error: errorOfUser } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Dona do Pareamento" },
    });
    if (errorOfUser || !created.user) throw errorOfUser ?? new Error("auth_user_missing");
    userId = created.user.id;

    org = await insert("organizations", {
      slug: `pareamento-${randomUUID()}`,
      display_name: "Pareamento por código",
      legal_name: "Pareamento por código",
      onboarded_at: new Date().toISOString(),
      settings: {},
    });
    await insert("user_organizations", {
      organization_id: org,
      user_id: userId,
      role: "admin",
      accepted_at: new Date().toISOString(),
    });
    const channel = await insert("channel_sessions", {
      organization_id: org,
      waha_session_name: session,
      display_name: "Recepção",
      status: "STOPPED",
      webhook_secret_encrypted: "\\x00",
      metadata: { onboarding: true },
    });

    await page.goto("/login");
    await page.getByLabel(/e-?mail/i).fill(email);
    await page.getByLabel(/senha/i).fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app(?:\/|$)/);

    await page.goto("/app/connections");
    await page.getByRole("button", { name: "Reconnect" }).first().click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("group", { name: "Way to connect" })).toBeVisible({
      timeout: 30_000,
    });
    await dialog.getByRole("button", { name: "Connect by code" }).click();
    await dialog.getByLabel("Phone number with country code and area code").fill("+55 (11) 99999-1234");
    await dialog.getByRole("button", { name: "Generate code" }).click();

    await expect(dialog.getByLabel("Pairing code")).toHaveText("ABCD-1234", {
      timeout: 30_000,
    });
    mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: `${EVIDENCE}/codigo-na-tela.png`, fullPage: true });

    expect(ordersOfCode).toEqual([
      {
        caminho: `/api/${session}/auth/request-code`,
        corpo: JSON.stringify({ phoneNumber: "5511999991234" }),
      },
    ]);

    await expect
      .poll(
        async () => {
          const { count } = await db
            .from("api_audit_log")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", org)
            .eq("action", "channel.pairing_code_requested")
            .eq("resource_id", channel);
          return count ?? 0;
        },
        { timeout: 15_000 },
      )
      .toBe(1);

    await dialog.getByRole("button", { name: "QR Code", exact: true }).click();
    const image = dialog.getByAltText("QR code to connect WhatsApp");
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: `${EVIDENCE}/qr-aberto-sem-parear.png`, fullPage: true });
    const reading = await db.from("channel_sessions").select("webhook_path_token")
      .eq("organization_id", org).eq("id", channel).single();
    expect(reading.error).toBeNull();
    state = "FAILED";
    const expired = await page.request.post(`/api/v1/webhooks/waha/${reading.data!.webhook_path_token}`, {
      data: { event: "session.status", session: session, payload: { status: "FAILED" } },
    });
    expect(expired.status(), await expired.text()).toBe(200);
    const readChannel = async () => {
      const r = await db.from("channel_sessions").select("id,status,phone_number,archived_at")
        .eq("organization_id", org).eq("id", channel).single();
      expect(r.error).toBeNull();
      return r.data;
    };
    await expect.poll(readChannel).toMatchObject({ id: channel, status: "STOPPED", phone_number: null, archived_at: expect.any(String) });
    const active = await db.from("channel_sessions").select("id", { count: "exact", head: true })
      .eq("organization_id", org).is("archived_at", null);
    expect(active.error).toBeNull();
    expect(active.count).toBe(0);
    const reopened = await page.request.get("/api/v1/onboarding/whatsapp/session");
    expect(reopened.status()).toBe(200);
    expect((await reopened.json()).data.status).toBe("NOT_STARTED");
    const listAfterExpire = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/channel-sessions" && r.request().method() === "GET");
    await page.goto("/app/connections");
    expect((await listAfterExpire).status()).toBe(200);
    await expect(page.getByText("Loading connections…", { exact: true })).toBeHidden();
    await expect(page.getByRole("main").getByText("Connect your first WhatsApp number to start handling conversations.", { exact: true })).toBeVisible();
    await expect(page.getByText("Recepção", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/expiracao-nao-deixa-canal-caido.png`, fullPage: true });

    const resume = await page.request.post("/api/v1/onboarding/whatsapp/session", {
      headers: { "Idempotency-Key": randomUUID() },
    });
    expect(resume.status(), await resume.text()).toBe(200);
    expect((await resume.json()).data.channel_session_id).toBe(channel);
    expect(await readChannel()).toMatchObject({ id: channel, archived_at: null, status: "SCAN_QR_CODE" });
    const listAfterResume = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/channel-sessions" && r.request().method() === "GET");
    await page.reload();
    expect((await listAfterResume).status()).toBe(200);
    await expect(page.getByText("Loading connections…", { exact: true })).toBeHidden();
    await expect(page.getByRole("main").getByText("Recepção", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/mesmo-canal-retomado.png`, fullPage: true });
  } finally {
    await new Promise<void>((resolves) => upstream.close(() => resolves()));
    if (org) {
      await db.from("channel_sessions").delete().eq("organization_id", org);
      await db.from("user_organizations").delete().eq("organization_id", org);
      await db.from("organizations").delete().eq("id", org);
    }
    if (userId) await db.auth.admin.deleteUser(userId);
  }
});
