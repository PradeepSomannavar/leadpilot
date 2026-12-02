import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { expect, type Page, type TestInfo } from "./test";

import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { PONTO_TRANSCRICAO_DE_AUDIO } from "@/lib/ai/pontos/registro";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";

export async function provarTranscricaoOpenRouter(page: Page, info: TestInfo): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(new URL(url).hostname);
  expect(Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)).toBe(true);
  for (const name of ["OPENAI_API_KEY", "TRANSCRIPTION_API_KEY"]) {
    expect(Boolean(process.env[name]), `${name} deve estar ausente no rig sintético`).toBe(false);
  }
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const suffix = randomUUID();
  const email = `stt-3408-${suffix}@example.com`;
  const password = `E2e-3408-${randomUUID()}!`;
  const evidence = path.join(process.cwd(), "evidence", "openrouter-stt-3408-01a178b3");
  fs.mkdirSync(evidence, { recursive: true });
  let user = "";
  let orgId = "";
  try {
    const { data: created, error: eUser } = await admin.auth.admin.createUser({
      email, password: password, email_confirm: true,
    });
    if (eUser || !created.user) throw new Error("fixture_stt_usuario");
    user = created.user.id;
    const { data: org, error: eOrg } = await admin.from("organizations").insert({
      slug: `e2e-stt-3408-${suffix}`, display_name: "Empresa de áudio sintético",
      legal_name: "Empresa de áudio sintético", status: "active", created_by: user,
      onboarded_at: new Date().toISOString(), locale: "pt-BR",
      settings: {
        llm: { provider: "openrouter", default_model: "google/gemini-2.5-flash" },
        ai_dispatch_mode: "external",
      },
    }).select("id").single();
    if (eOrg || !org) throw new Error("fixture_stt_organizacao");
    orgId = org.id;
    const { error: eBond } = await admin.from("user_organizations").insert({
      organization_id: orgId, user_id: user, role: "manager", accepted_at: new Date().toISOString(),
    });
    if (eBond) throw new Error("fixture_stt_vinculo_manager");
    const encrypted = encryptKey("e2e-openrouter-sem-provedor-pago-3408");
    const { error: eCredential } = await admin.from("ai_provider_credentials").insert({
      organization_id: orgId, provider: "openrouter", label: "Fornecedor sintético de áudio",
      api_key_encrypted: bufToBytea(encrypted.ciphertext), api_key_iv: bufToBytea(encrypted.iv),
      api_key_tag: bufToBytea(encrypted.tag), api_key_last4: encrypted.last4,
      is_active: true, created_by: user, validated_at: new Date().toISOString(),
    });
    if (eCredential) throw new Error("fixture_stt_credencial");
    const { data: channel, error: eChannel } = await admin.from("channel_sessions").insert({
      organization_id: orgId, waha_session_name: `e2e-stt-3408-${suffix}`,
      display_name: "Canal sintético de áudio", status: "WORKING", webhook_secret_encrypted: "\\x00",
    }).select("id").single();
    if (eChannel || !channel) throw new Error("fixture_stt_canal");

    const ogg = execFileSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
      "-c:a", "libopus", "-f", "ogg", "pipe:1",
    ]);
    const file = info.outputPath("entrada-valida.ogg");
    fs.writeFileSync(file, ogg);
    const receipt = info.outputPath("transcricao-observada.json");
    await new Promise<void>((resolves, reject) => {
      const child = spawn(process.execPath, [
        "--import", "tsx", "scripts/e2e-transcricao-openrouter.ts", orgId, channel.id, file, receipt,
      ], { env: process.env, stdio: ["ignore", "inherit", "inherit"], timeout: 60_000 });
      child.once("error", reject);
      child.once("close", (code) => {
        if (fs.existsSync(receipt)) fs.copyFileSync(receipt, path.join(evidence, "transcricao-observada.json"));
        if (code === 0) resolves();
        else reject(new Error("pipeline_stt_real_falhou_consulte_recibo"));
      });
    });
    const observado = JSON.parse(fs.readFileSync(receipt, "utf8"));
    expect(observado).toMatchObject({
      ok: true, processadorReal: true, eventosReais: true, storageReal: true,
      workersReais: true, bytesStorageIguais: true, multipartCorreto: true,
      caminhoAntigoRecusaOggAntesDoHttp: true,
      downloadsDoCanal: 1, chamadasStt: 2, ready: true, custoCents: 0.0508,
      redirectRecusado: true, chamadasDestinoRecusado: 0,
    });
    await info.attach("contrato real com fornecedor sintético", { path: receipt, contentType: "application/json" });

    await page.context().clearCookies();
    await page.goto("/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app\//);
    await page.goto("/app/ai/providers");
    await expect(page.getByTestId("painel-de-provedores")).toBeVisible();
    await page.getByTestId("avancado-perceber").click();
    const card = page.getByTestId(`ponto-${PONTO_TRANSCRICAO_DE_AUDIO}`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("openai/whisper-large-v3");
    await expect(page.getByTestId(`origem-${PONTO_TRANSCRICAO_DE_AUDIO}`)).toContainText(
      "this organization's conversation provider is OpenRouter, which transcribes in its own API with the same key",
    );
    await expect(page.getByTestId(`provider-${PONTO_TRANSCRICAO_DE_AUDIO}`)).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidence, "anuncio-da-transcricao.png") });
  } finally {
    let failedCleanup = false;
    if (orgId) {
      try {
        const { data: messages, error } = await admin.from("messages").select("media_storage_path").eq("organization_id", orgId);
        failedCleanup ||= error !== null;
        const paths = (messages ?? []).map((m) => m.media_storage_path).filter(
          (p): p is string => typeof p === "string" && isMediaPathInOrganization(p, orgId),
        );
        if (paths.length) {
          const removed = await admin.storage.from("whatsapp-media").remove(paths);
          failedCleanup ||= removed.error !== null;
        }
      } catch { failedCleanup = true; }
      try {
        const { error } = await admin.from("organizations").delete().eq("id", orgId);
        failedCleanup ||= error !== null;
      } catch { failedCleanup = true; }
    }
    if (user) {
      try {
        const { error } = await admin.auth.admin.deleteUser(user);
        failedCleanup ||= error !== null;
      } catch { failedCleanup = true; }
    }
    if (failedCleanup) throw new Error("fixture_stt_limpeza_incompleta");
  }
}
