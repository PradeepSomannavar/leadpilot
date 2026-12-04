import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { decidirElegibilidadeDaConversaViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const password = `Local-${randomUUID()}!`;
const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/suspensao-administrativa";

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

async function createPerson(label: string): Promise<{ id: string; email: string }> {
  const email = `susp-${label}-${suffix}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (error || !date.user) throw error ?? new Error(`não criou ${label}`);
  return { id: date.user.id, email };
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });
}

async function stateOfOrg(id: string): Promise<{ status: string; suspended_kind: string | null }> {
  const { data: date, error } = await db.from("organizations").select("status, suspended_kind").eq("id", id).single();
  if (error) throw error;
  return date as { status: string; suspended_kind: string | null };
}

async function exitsOf(org: string): Promise<{ llm: number; outbound: number }> {
  const llm = await db.from("llm_calls").select("id", { count: "exact", head: true }).eq("organization_id", org);
  if (llm.error) throw llm.error;
  const outbound = await db
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org)
    .eq("direction", "outbound")
    .neq("status", "failed");
  if (outbound.error) throw outbound.error;
  return { llm: llm.count ?? -1, outbound: outbound.count ?? -1 };
}

function secretInternal(): string {
  const secret = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
  if (!secret) throw new Error("sem INTERNAL_CRON_SECRET/INTERNAL_SECRET no ambiente do e2e");
  return secret;
}

test("suspend cala B by the screen; the hub serves those who stayed behind; reactivating does not release burst", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(20_000);
  mkdirSync(EVIDENCE, { recursive: true });
  const people: string[] = [];
  const orgs: string[] = [];
  const contexts: BrowserContext[] = [];
  let failureOfScenario: unknown;

  try {
    const owner = await createPerson("dono");
    const reading = await createPerson("leitura");
    const adminB = await createPerson("admin-b");
    const attendantB = await createPerson("atendente-b");
    people.push(owner.id, reading.id, adminB.id, attendantB.id);

    const now = new Date().toISOString();
    const orgB = await insert("organizations", {
      slug: `susp-b-${suffix}`, display_name: `Suspensa B ${suffix}`, legal_name: "Suspensa B", onboarded_at: now,
    });
    const orgC = await insert("organizations", {
      slug: `susp-c-${suffix}`, display_name: `Ativa C ${suffix}`, legal_name: "Ativa C", onboarded_at: now,
    });
    orgs.push(orgB, orgC);

    const links = await db.from("user_organizations").insert([
      { organization_id: orgB, user_id: adminB.id, role: "admin", accepted_at: new Date(Date.now() - 60_000).toISOString() },
      { organization_id: orgC, user_id: adminB.id, role: "admin", accepted_at: now },
      { organization_id: orgB, user_id: attendantB.id, role: "agent", accepted_at: now },
      { organization_id: orgC, user_id: owner.id, role: "admin", accepted_at: now },
      { organization_id: orgC, user_id: reading.id, role: "viewer", accepted_at: now },
    ]);
    if (links.error) throw links.error;
    const admins = await db.from("platform_admins").insert([
      { user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E suspensão" },
      { user_id: reading.id, granted_by: owner.id, scope: "support_readonly", mfa_required: false, reason: "E2E suspensão leitura" },
    ]);
    if (admins.error) throw admins.error;

    const channel = await insert("channel_sessions", {
      organization_id: orgB, waha_session_name: `susp-${randomUUID()}`, display_name: "Canal B", status: "STOPPED", webhook_secret_encrypted: "\\x00",
    });
    const contact = await insert("contacts", {
      organization_id: orgB, name: `Cliente B ${suffix}`, display_name: `Cliente B ${suffix}`,
    });
    const conversation = await insert("conversations", {
      organization_id: orgB, contact_id: contact, channel_session_id: channel, status: "open",
    });
    const pipeline = await insert("crm_pipelines", { organization_id: orgB, name: "Funil B", slug: `susp-${suffix}` });
    const stage = await insert("crm_stages", { organization_id: orgB, pipeline_id: pipeline, name: "Income", slug: "entrada", position: 1 });
    const pathToken = `susp_${randomBytes(16).toString("hex")}`;
    await insert("webhook_sources", {
      organization_id: orgB, name: `Captação B ${suffix}`, path_token: pathToken, default_pipeline_id: pipeline, default_stage_id: stage,
    });
    const orderLgpd = await insert("lgpd_requests", {
      organization_id: orgB, request_type: "data_request", source: "manual", contact_id: contact,
      due_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
    const jobPending = await insert("job_queue", {
      organization_id: orgB, contact_id: contact, kind: "inbound_turn", run_after: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const msgInQueue = await insert("messages", {
      organization_id: orgB, conversation_id: conversation, channel_session_id: channel, contact_id: contact,
      direction: "outbound", type: "text", body: "Não deve sair", status: "queued",
    });
    const tokenPlan = `dsk_${randomBytes(4).toString("hex")}_${randomBytes(32).toString("base64url")}`;
    await insert("api_tokens", {
      organization_id: orgB, created_by: adminB.id, name: `Token B ${suffix}`, prefix: tokenPlan.slice(0, 12),
      token_hash: `\\x${createHash("sha256").update(tokenPlan).digest("hex")}`, scopes: ["mcp:read", "role:admin"],
    });
    const withToken = { headers: { authorization: `Bearer ${tokenPlan}` } };
    const gateOfB = () =>
      decidirElegibilidadeDaConversaViaSupabase(db, {
        organizationId: orgB, conversationId: conversation, agora: new Date(), ttlMs: 86_400_000,
      });

    const before = await request.get("/api/v1/contacts", withToken);
    expect(before.status(), await before.text()).toBe(200);
    expect((await gateOfB())?.motivo).not.toBe("org_nao_operante");

    const ctxReading = await browser.newContext();
    ctxReading.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxReading);
    const pReading = await ctxReading.newPage();
    await signIn(pReading, reading.email);
    await pReading.goto(`/admin/tenants/${orgB}`);
    await pReading.getByRole("button", { name: "Suspend tenant" }).click();
    await pReading.locator("#suspend-reason").fill("Tentativa de quem só tem leitura");
    const [refusal] = await Promise.all([
      pReading.waitForResponse((r) => r.url().endsWith(`/api/v1/admin/tenants/${orgB}/suspend`) && r.request().method() === "POST"),
      pReading.getByRole("button", { name: "Confirm suspension" }).click(),
    ]);
    expect(refusal.status()).toBe(403);
    expect(((await refusal.json()) as { error: { code: string } }).error.code).toBe("forbidden_scope");
    await expect(pReading.getByText("Error suspending tenant")).toBeVisible();
    expect((await stateOfOrg(orgB)).status).toBe("active");
    await pReading.screenshot({ path: `${EVIDENCE}/leitura-recusada.png` });

    await signIn(page, owner.email);
    await page.goto(`/admin/tenants/${orgB}`);
    await page.getByRole("button", { name: "Suspend tenant" }).click();
    await page.locator("#suspend-reason").fill("Suspensão administrativa de teste E2E");
    await page.getByRole("button", { name: "Confirm suspension" }).click();
    await expect.poll(async () => (await stateOfOrg(orgB)).status).toBe("suspended");
    expect((await stateOfOrg(orgB)).suspended_kind).toBe("administrativa");
    const job = await db.from("job_queue").select("status, last_error").eq("id", jobPending).single();
    expect(job.data).toEqual({ status: "failed", last_error: "org_nao_operante" });
    const msg = await db.from("messages").select("status, error_code").eq("id", msgInQueue).single();
    expect(msg.data).toEqual({ status: "failed", error_code: "org_suspensa" });
    expect((await gateOfB())?.motivo).toBe("org_nao_operante");

    const ctxAdminB = await browser.newContext();
    ctxAdminB.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxAdminB);
    await ctxAdminB.addCookies([{ name: "active_org", value: orgB, url: test.info().project.use.baseURL! }]);
    const pAdminB = await ctxAdminB.newPage();
    pAdminB.setDefaultTimeout(20_000);
    await signIn(pAdminB, adminB.email);
    await pAdminB.waitForURL("**/account-suspended");
    await expect(pAdminB.getByRole("heading", { name: "Account suspended" })).toBeVisible();
    await expect(pAdminB.getByRole("heading", { name: "LGPD requests" })).toBeVisible();
    await expect(pAdminB.getByTestId("sair-do-onboarding")).toContainText(`Ativa C ${suffix}`);
    expect(await pAdminB.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await expect(pAdminB.getByRole("link", { name: "View" })).toBeVisible();
    await pAdminB.screenshot({ path: `${EVIDENCE}/hub-admin.png`, fullPage: true });
    await pAdminB.getByRole("link", { name: "View" }).click();
    await pAdminB.waitForURL(new RegExp(`/account-suspended\\?pedido=${orderLgpd}$`));
    await expect(pAdminB.getByText(`#${orderLgpd.slice(0, 8)}`)).toBeVisible();
    await expect(pAdminB.getByRole("link", { name: "Requests", exact: true })).toHaveAttribute("href", "/account-suspended");
    await pAdminB.screenshot({ path: `${EVIDENCE}/hub-pedido-lgpd.png`, fullPage: true });

    await pAdminB.goto("/app/inbox");
    await pAdminB.waitForURL("**/account-suspended");
    const after = await request.get("/api/v1/contacts", withToken);
    expect(after.status(), await after.text()).toBe(403);
    expect(((await after.json()) as { error: { code: string } }).error.code).toBe("org_suspended");
    await pAdminB.getByTestId("sair-do-onboarding").click();
    await pAdminB.waitForURL("**/app/inbox");
    expect((await ctxAdminB.cookies()).find((c) => c.name === "active_org")?.value).toBe(orgC);

    const capture = await request.post(`/api/v1/webhooks/in/${pathToken}`, {
      data: { nome: `Lead na suspensão ${suffix}`, telefone: "11955550000" },
    });
    expect(capture.status(), await capture.text()).toBe(200);
    const leadId = ((await capture.json()) as { data: { lead_id: string } }).data.lead_id;
    const lead = await db.from("crm_leads").select("organization_id").eq("id", leadId).single();
    expect(lead.data?.organization_id).toBe(orgB);
    const brand = await db.rpc("fn_mark_conversation_message", {
      p_conv: conversation, p_direction: "inbound", p_preview: "Oi, tem alguém aí?", p_at: new Date().toISOString(),
    });
    if (brand.error) throw brand.error;
    const dreno = await request.post("/api/v1/cron/event-log-drain", { headers: { authorization: `Bearer ${secretInternal()}` } });
    expect(dreno.status(), await dreno.text()).toBe(200);
    expect(await exitsOf(orgB)).toEqual({ llm: 0, outbound: 0 });

    const ctxAttendant = await browser.newContext();
    ctxAttendant.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxAttendant);
    const pAttendant = await ctxAttendant.newPage();
    await signIn(pAttendant, attendantB.email);
    await pAttendant.waitForURL("**/account-suspended");
    await expect(pAttendant.getByText("Your account is suspended. Let your company's administrator know.")).toBeVisible();
    await expect(pAttendant.getByRole("heading", { name: "LGPD requests" })).toHaveCount(0);
    await pAttendant.screenshot({ path: `${EVIDENCE}/hub-atendente.png`, fullPage: true });
    await pAttendant.getByRole("button", { name: "Log out" }).click();
    await pAttendant.waitForURL(/\/login/);
    await pAttendant.goto("/app");
    await expect(pAttendant).toHaveURL(/\/login/);

    await page.goto(`/admin/tenants/${orgB}`);
    await page.getByRole("button", { name: "Reactivate tenant" }).click();
    await page.locator("#reactivate-reason").fill("Reativação administrativa de teste E2E");
    await page.getByRole("button", { name: "Confirm reactivation" }).click();
    await expect.poll(async () => (await stateOfOrg(orgB)).status).toBe("active");
    expect((await db.from("job_queue").select("status").eq("id", jobPending).single()).data?.status).toBe("failed");
    expect((await db.from("messages").select("status").eq("id", msgInQueue).single()).data?.status).toBe("failed");
    expect(await exitsOf(orgB)).toEqual({ llm: 0, outbound: 0 });
    const items = await db
      .from("agent_inbox_items")
      .select("severity, ref_kind, ref_id")
      .eq("organization_id", orgB)
      .eq("kind", "org_reativada");
    if (items.error) throw items.error;
    expect(items.data).toEqual([{ severity: "warn", ref_kind: null, ref_id: null }]);

    await ctxAdminB.addCookies([{ name: "active_org", value: orgB, url: test.info().project.use.baseURL! }]);
    await pAdminB.goto("/app/inbox");
    await expect(pAdminB).toHaveURL(/\/app\/inbox/);
    await pAdminB.goto("/app/ai/inbox");
    const item = pAdminB.getByTestId("inbox-item").filter({ hasText: "enquanto a conta estava suspensa" });
    await expect(item).toHaveCount(1);
    await expect(item.getByRole("link", { name: "Open the Inbox" })).toHaveAttribute("href", "/app/inbox");
    await pAdminB.screenshot({ path: `${EVIDENCE}/central-apos-reativar.png`, fullPage: true });
  } catch (errorLocal) {
    failureOfScenario = errorLocal;
    throw errorLocal;
  } finally {
    try {
      const fechamentos = await Promise.allSettled(contexts.map((c) => c.close()));
      const failures = fechamentos.filter((r) => r.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map((r) => r.reason), "falha ao fechar contextos");
      for (const org of orgs) {
        const r = await db.from("organizations").delete().eq("id", org);
        if (r.error) throw r.error;
      }
      const pa = await db.from("platform_admins").delete().in("user_id", people);
      if (pa.error) throw pa.error;
      for (const id of people) {
        const r = await db.auth.admin.deleteUser(id);
        if (r.error) throw r.error;
      }
    } catch (errorOfCleanup) {
      test.info().annotations.push({ type: "cleanup", description: `limpeza incompleta: orgs ${orgs.join(",")}` });
      if (!failureOfScenario) throw errorOfCleanup;
    }
  }
});

const testOfPackage = test.extend({ trace: "off", video: "off" });
testOfPackage.describe(
  "the data subject's manual package leaves Storage through the browser",
  () => {
    testOfPackage(
      "dois downloads reais, isolamento, legado sem JSON e falha parcial",
      async ({ page, browser, request }, testInfo) => {
        testOfPackage.setTimeout(180_000);
        expect(["127.0.0.1", "localhost"]).toContain(
          new URL(credentials.url).hostname,
        );
        const { iniciarFilhoDoPacote: startChildOfPackage } = await import("./helpers/filho-do-pacote-lgpd");
        const { z } = await import("zod");
        const children: ReturnType<typeof startChildOfPackage>[] = [];
        const endOfPreparation = Date.now() + 90_000;
        const people: string[] = [],
          orgs: string[] = [],
          objetos: string[] = [];
        const contexts: BrowserContext[] = [];
        const bucket = db.storage.from("lgpd-exports");
        const stamp = randomUUID().slice(0, 8);
        const hash = (bytes: Buffer) =>
          createHash("sha256").update(bytes).digest("hex");
        let capture: Buffer | undefined;
        const proofs: Record<string, unknown>[] = [];
        let failed = false;

        const create = async (letter: string, user: string) => {
          const org = await insert("organizations", {
            slug: `pacote-${letter.toLowerCase()}-${stamp}`,
            legal_name: `Empresa sintética ${letter}`,
            display_name: `Pacote ${letter} ${stamp}`,
            onboarded_at: new Date().toISOString(),
            country: "BR",
            timezone: "America/Sao_Paulo",
          });
          orgs.push(org);
          const bond = await db.from("user_organizations").insert({
            organization_id: org,
            user_id: user,
            role: "admin",
            accepted_at: new Date().toISOString(),
          });
          expect(bond.error).toBeNull();
          const name = `Titular sintético ${letter} ${stamp}`;
          const contact = await insert("contacts", {
            organization_id: org,
            name: name,
            display_name: name,
            email: null,
          });
          const order = await insert("lgpd_requests", {
            organization_id: org,
            request_type: "data_request",
            source: "manual",
            contact_id: contact,
            status: "received",
            due_at: "2030-01-31",
            request_payload: { customer: { name: name } },
          });
          objetos.push(
            `${org}/${order}/report.pdf`,
            `${org}/${order}/data.json`,
          );
          const deadlineMs = Math.min(30_000, endOfPreparation - Date.now());
          const child = startChildOfPackage(
            [
              "--max-old-space-size=768",
              "--import",
              "tsx",
              "tests/e2e/helpers/gerar-pacote-lgpd-manual.ts",
              "--gerar-pacote-manual",
              JSON.stringify({ org, pedido: order, aprovador: user }),
            ],
            deadlineMs,
          );
          children.push(child);
          const stdout = await child.resultado;
          const marcador = stdout.match(/^LGPD_MANUAL_PROOF=(.+)$/m);
          if (!marcador?.[1])
            throw new Error("A preparação não devolveu seu recibo técnico.");
          expect(JSON.parse(marcador[1])).toEqual({
            status: "ok",
            detail: "pending_review_no_email",
          });
          const generated = await db
            .from("lgpd_requests")
            .select("status, result")
            .eq("organization_id", org)
            .eq("id", order)
            .single();
          expect(generated.error).toBeNull();
          expect(generated.data?.status).toBe("pending_review");
          const result = z
            .object({
              pdf_path: z.string(),
              json_path: z.string(),
              sha256: z.string().regex(/^[a-f0-9]{64}$/),
            })
            .passthrough()
            .parse(generated.data?.result);
          expect(result.pdf_path).toBe(`${org}/${order}/report.pdf`);
          expect(result.json_path).toBe(`${org}/${order}/data.json`);
          return { org, pedido: order, nome: name, result };
        };
        const context = async (email: string) => {
          const ctx = await browser.newContext();
          ctx.on("page", esperarARevelacaoNasCargas);
          contexts.push(ctx);
          const p = await ctx.newPage();
          await signIn(p, email);
          return p;
        };
        const bytesOfCall = async (url: string) => {
          try {
            return await request.get(url, { failOnStatusCode: false });
          } catch {
            throw new Error(
              "Não foi possível ler o objeto assinado do Storage local.",
            );
          }
        };
        const downloadLocal = async (label: string, expected: Buffer, name: string) => {
          const [download] = await Promise.all([
            page.waitForEvent("download", { timeout: 15_000 }),
            page.getByRole("link", { name: label, exact: true }).click(),
          ]);
          expect(download.suggestedFilename()).toBe(name);
          const flow = await download.createReadStream();
          if (!flow)
            throw new Error("O navegador não entregou os bytes do download.");
          const parts: Buffer[] = [];
          for await (const part of flow) parts.push(Buffer.from(part));
          const bytes = Buffer.concat(parts);
          expect(hash(bytes)).toBe(hash(expected));
          expect(bytes.byteLength).toBe(expected.byteLength);
        };

        try {
          const admin = await createPerson(`pacote-admin-a-${stamp}`);
          people.push(admin.id);
          const adminB = await createPerson(`pacote-admin-b-${stamp}`);
          people.push(adminB.id);
          const viewer = await createPerson(`pacote-viewer-${stamp}`);
          people.push(viewer.id);
          const a = await create("A", admin.id),
            b = await create("B", adminB.id);
          const bond = await db.from("user_organizations").insert({
            organization_id: a.org,
            user_id: viewer.id,
            role: "viewer",
            accepted_at: new Date().toISOString(),
          });
          expect(bond.error).toBeNull();
          const metadata = await db.storage.getBucket("lgpd-exports");
          expect(metadata.error).toBeNull();
          expect(metadata.data?.public).toBe(false);

          await signIn(page, admin.email);
          const detalhe = `/api/v1/lgpd/requests/${a.pedido}`;
          const positive = await page.request.get(detalhe);
          expect(positive.status()).toBe(200);
          const date = (await positive.json()).data;
          const pdfUrl = date.signed_pdf_url,
            jsonUrl = date.signed_json_url;
          if (typeof pdfUrl !== "string" || typeof jsonUrl !== "string")
            throw new Error("O pacote não trouxe as duas ligações.");
          if (pdfUrl === jsonUrl)
            throw new Error(
              "As ligações do pacote apontam para o mesmo arquivo.",
            );
          const pdf = await bytesOfCall(pdfUrl),
            json = await bytesOfCall(jsonUrl);
          expect(pdf.status()).toBe(200);
          expect(json.status()).toBe(200);
          expect(pdf.headers()["content-type"]).toContain("application/pdf");
          expect(json.headers()["content-type"]).toContain("application/json");
          const pdfBytes = await pdf.body(),
            jsonBytes = await json.body();
          expect(pdfBytes.subarray(0, 5).toString()).toBe("%PDF-");
          expect(hash(pdfBytes)).toBe(a.result.sha256);
          const file = JSON.parse(jsonBytes.toString("utf8"));
          expect(file.contact.name).toBe(a.nome);
          expect(file.organization_id).toBe(a.org);
          expect(jsonBytes.toString("utf8")).not.toContain(b.nome);

          for (const [type, url, path, bytes] of [
            ["pdf", pdfUrl, a.result.pdf_path, pdfBytes],
            ["json", jsonUrl, a.result.json_path, jsonBytes],
          ] as const) {
            const name = type === "pdf" ? "report.pdf" : "data.json";
            const response = type === "pdf" ? pdf : json;
            const layout = response.headers()["content-disposition"];
            expect(layout).toMatch(/^attachment(?:;|$)/i);
            expect(layout).toContain(name);
            const uri = new URL(url),
              token = uri.searchParams.get("token");
            expect(uri.searchParams.get("download")).toBe(name);
            const parts = token?.split(".");
            if (!parts || parts.length !== 3 || !parts[1] || !parts[2])
              throw new Error("A ligação não contém o JWT esperado.");
            const claims = JSON.parse(
              Buffer.from(parts[1], "base64url").toString("utf8"),
            );
            expect(claims.url).toBe(`lgpd-exports/${path}`);
            expect(claims.exp - claims.iat).toBe(72 * 60 * 60);
            const signature = parts[2];
            uri.searchParams.set(
              "token",
              `${parts[0]}.${parts[1]}.${signature.startsWith("a") ? "b" : "a"}${signature.slice(1)}`,
            );
            const adulterada = await bytesOfCall(uri.toString());
            expect(adulterada.status()).toBeGreaterThanOrEqual(400);
            expect(adulterada.status()).toBeLessThan(500);
            const publicResponse = await request.get(
              `${credentials.url}/storage/v1/object/public/lgpd-exports/${path}`,
            );
            expect(publicResponse.status()).toBeGreaterThanOrEqual(400);
            expect(publicResponse.status()).toBeLessThan(500);
            proofs.push({
              tipo: type,
              bytes: bytes.byteLength,
              sha256: hash(bytes),
              jwt_validade_segundos: claims.exp - claims.iat,
              anexo: name,
              jwt_adulterado: adulterada.status(),
              sem_assinatura: publicResponse.status(),
            });
          }
          expect(
            (
              await page.request.get(`/api/v1/lgpd/requests/${b.pedido}`)
            ).status(),
          ).toBe(404);
          const pB = await context(adminB.email);
          expect(
            (
              await pB.request.get(`/api/v1/lgpd/requests/${b.pedido}`)
            ).status(),
          ).toBe(200);
          expect((await pB.request.get(detalhe)).status()).toBe(404);
          const pViewer = await context(viewer.email);
          expect((await pViewer.request.get(detalhe)).status()).toBe(403);

          // dispensa-da-espera: this anonymous context only makes API requests; it never opens a page.
          const anonimo = await browser.newContext();
          contexts.push(anonimo);
          expect(
            (
              await anonimo.request.get(new URL(detalhe, page.url()).href)
            ).status(),
          ).toBe(401);

          await page.goto(`/app/lgpd/requests/${a.pedido}`);
          const header = page
            .getByRole("heading", {
              name: `#${a.pedido.slice(0, 8)}`,
              exact: true,
            })
            .locator("..");
          await expect(
            header.getByText("Pending review", { exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("link", { name: "Download PDF", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("link", {
              name: "Download data file (data.json)",
              exact: true,
            }),
          ).toBeVisible();
          await downloadLocal("Download PDF", pdfBytes, "report.pdf");
          await downloadLocal("Download data file (data.json)", jsonBytes, "data.json");
          capture = await page.screenshot({ fullPage: true });

          const update = async (result: Record<string, unknown>) => {
            const r = await db
              .from("lgpd_requests")
              .update({ result })
              .eq("organization_id", a.org)
              .eq("id", a.pedido);
            expect(r.error).toBeNull();
          };
          await update({ ...a.result, json_path: b.result.json_path });
          const contained = await page.request.get(detalhe);
          expect(contained.status()).toBe(200);
          expect((await contained.json()).data.signed_json_url).toBeNull();
          const { json_path: without_Json, ...legacy } = a.result;
          await update(legacy);
          await page.reload();
          await expect(
            page.getByRole("link", { name: "Download PDF", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("link", {
              name: "Download data file (data.json)",
              exact: true,
            }),
          ).toHaveCount(0);
          await update(a.result);
          expect((await bucket.remove([a.result.json_path])).error).toBeNull();
          await page.reload();
          await expect(
            page.getByRole("link", { name: "Download PDF", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("link", {
              name: "Download data file (data.json)",
              exact: true,
            }),
          ).toHaveCount(0);
          await downloadLocal("Download PDF", pdfBytes, "report.pdf");
        } catch (errorLocal) {
          failed = true;
          throw errorLocal;
        } finally {
          for (const child of children) await child.encerrar();
          const errors: string[] = [];
          for (const ctx of contexts)
            try {
              await ctx.close();
            } catch {
              errors.push("contexto");
            }
          const clean = async (
            label: string,
            task: () => PromiseLike<{ error: unknown }>,
          ) => {
            try {
              if ((await task()).error) errors.push(label);
            } catch {
              errors.push(label);
            }
          };
          if (objetos.length)
            await clean("objetos próprios", () => bucket.remove(objetos));
          for (const id of orgs)
            await clean("organização própria", () =>
              db.from("organizations").delete().eq("id", id),
            );
          for (const id of people)
            await clean("usuário próprio", () => db.auth.admin.deleteUser(id));
          if (errors.length) {
            if (failed)
              testInfo.annotations.push({
                type: "cleanup",
                description: errors.join(", "),
              });
            else throw new Error("A limpeza da prova não foi concluída.");
          }
        }
        if (!capture)
          throw new Error("A prova não produziu captura após os downloads.");
        mkdirSync("evidence/lgpd-pacote-manual", { recursive: true });
        writeFileSync(
          "evidence/lgpd-pacote-manual/pacote-disponivel.png",
          capture,
        );
        writeFileSync(
          "evidence/lgpd-pacote-manual/recibo.json",
          JSON.stringify(
            {
              escopo:
                "worker, DB, Storage, JWT e downloads reais; aprovação é fixture; sem SMTP",
              isolamento_http: "PASS",
              viewer_http: 403,
              anonimo_http: 401,
              legado: "PASS",
              falha_parcial: "PASS",
              artefatos: proofs,
            },
            null,
            2,
          ) + "\n",
        );
      },
    );
  },
);
