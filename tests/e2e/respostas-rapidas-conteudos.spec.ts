import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { Pool, type PoolClient } from "pg";

import { test, expect, esperarARevelacao } from "./helpers/test";
import { finalizarProvaComEvidencia } from "./helpers/finalizar-prova-com-evidencia";
import { destinoEhLocal } from "../../scripts/lib/env-de-teste";
import { doesMediaBelongToTemplate, type TemplateMedia } from "../../lib/templates/midias";
import { isMediaPathInOrganization, isMediaPathOwnedBy } from "../../lib/messaging/media/upload-validation";

test.use({ trace: "off", video: "off", viewport: { width: 1280, height: 960 } });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

function audioSintetico(frequency = 440): Buffer {
  const amostras = 2000;
  const wav = Buffer.alloc(44 + amostras * 2);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(amostras * 2, 40);
  for (let i = 0; i < amostras; i++) wav.writeInt16LE(Math.round(1200 * Math.sin(i * Math.PI * 2 * frequency / 8000)), 44 + i * 2);
  return wav;
}

interface Template {
  id: string; organization_id: string; title: string; body: string;
  midias: TemplateMedia[]; updated_at: string;
}
const COMBINATIONS = [
  { tipo: "texto", texto: true, imagem: false, audio: false },
  { tipo: "imagem", texto: false, imagem: true, audio: false },
  { tipo: "audio", texto: false, imagem: false, audio: true },
  { tipo: "texto+imagem", texto: true, imagem: true, audio: false },
  { tipo: "texto+audio", texto: true, imagem: false, audio: true },
  { tipo: "imagem+audio", texto: false, imagem: true, audio: true },
  { tipo: "texto+imagem+audio", texto: true, imagem: true, audio: true },
] as const;

test("seven combinations and audio editing in ceiling5 save bytes and snapshot", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(20_000);
  const start = performance.now();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const receptorUrl = process.env.WAHA_API_BASE_URL ?? "";
  const dbUrl = process.env.SUPABASE_DB_URL ?? "";
  expect(Boolean(baseURL && url && anon && serviceRole && receptorUrl && dbUrl), "ambiente explícito incompleto").toBe(true);
  for (const target of [baseURL!, url, receptorUrl, dbUrl, process.env.SUPABASE_SERVER_URL || url]) {
    expect(destinoEhLocal(target), "a prova exige destinos locais").toBe(true);
  }
  let signOfCleanup: AbortSignal | undefined;
  const fetchWithDeadline: typeof fetch = (target, options) => fetch(target, {
    ...options,
    signal: AbortSignal.any([AbortSignal.timeout(10_000),
      ...(options?.signal ? [options.signal] : []), ...(signOfCleanup ? [signOfCleanup] : [])]),
  });
  const options = { auth: { persistSession: false, autoRefreshToken: false },
    db: { timeout: 10_000, retry: false }, global: { fetch: fetchWithDeadline } };
  const admin = createClient(url, serviceRole, options);
  const session = createClient(url, anon, options);
  const suffix = randomUUID().slice(0, 8);
  const nameOfSession = `rr-3538-${suffix}`;
  const email = `rr-3538-${suffix}@invariant.test`;
  const password = `Sintetica-${randomUUID()}!`;
  const wav = audioSintetico();
  const folder = path.join(process.cwd(), "evidence", "respostas-rapidas-3538");
  mkdirSync(folder, { recursive: true });
  const templates = new Map<string, string>();
  const sends: Array<{ tipo: string; texto: string }> = [];
  const origensStorage = new Set([new URL(url).origin, new URL(process.env.SUPABASE_SERVER_URL || url).origin]);
  let org = "", otherOrg = "", user = "", channel = "", contact = "", conversation = "";
  let failureOfReceptor = false;
  const receipt = { fase: "fixtures", postgrestReal: false, seteCadastros: false, seteEnvios: false,
    bytesReais: false, trocaNoTeto: false, trocaComImagemRemovida: false, recusaConservaAnterior: false,
    remocaoReversivel: false, snapshotObsoletoRecusado: false, outroTenantRecusado: false,
    limpezaRestritaAoRecurso: false, jsonbMalformadoRecusado: false,
    limpeza: false, falhasDeLimpeza: 0, limpezaInterrompida: false,
    estadoDaLimpeza: "pendente", falhaNaCaptura: false,
    preparoMs: 0, execucaoMs: 0, limpezaMs: 0,
    fornecedor: "HTTP local sintético; não mede conversão/entrega do WhatsApp público" };

  async function capturar(name: string) {
    const file = path.join(folder, name);
    await page.screenshot({ path: file, fullPage: true, timeout: 5_000 });
    await testInfo.attach(name, { path: file, contentType: "image/png" });
  }
  async function storeReceipt(name: string) {
    const body = Buffer.from(JSON.stringify(receipt, null, 2));
    const file = path.join(folder, name);
    writeFileSync(file, body);
    await testInfo.attach(name, { path: file, contentType: "application/json" });
  }

  const receptor = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(Buffer.isBuffer(part) ? part : Buffer.from(part));
      const bodyLocal = JSON.parse(Buffer.concat(parts).toString() || "{}") as {
        session?: string; text?: string; caption?: string; convert?: boolean;
        file?: { url?: string };
      };
      const route = new URL(req.url || "/", receptorUrl).pathname;
      if (["/api/sendText", "/api/sendImage", "/api/sendVoice"].includes(route)) {
        if (bodyLocal.session !== nameOfSession) throw new Error("sessao_sintetica_incorreta");
        const type = route === "/api/sendText" ? "text" : route === "/api/sendImage" ? "image" : "audio";
        if (type !== "text") {
          if (!bodyLocal.file?.url) throw new Error("arquivo_ausente");
          const object = new URL(bodyLocal.file.url);
          if (!origensStorage.has(object.origin) || !object.pathname.startsWith("/storage/v1/object/sign/whatsapp-media/")) throw new Error("storage_nao_local");
          const downloaded = await fetch(object, { signal: AbortSignal.timeout(10_000) });
          if (!downloaded.ok) throw new Error("bytes_indisponiveis");
          const bytes = Buffer.from(await downloaded.arrayBuffer());
          if (!bytes.equals(type === "image" ? PNG : wav)) throw new Error("bytes_divergentes");
          if (type === "audio" && (bodyLocal.caption !== undefined || bodyLocal.convert !== true)) throw new Error("contrato_audio_divergente");
        }
        sends.push({ tipo: type, texto: type === "text" ? bodyLocal.text || "" : bodyLocal.caption || "" });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(route.endsWith("/sessions")
        ? [{ name: nameOfSession, status: "WORKING" }]
        : route.includes("check-exists")
          ? { numberExists: true, chatId: "5511999903538@c.us" }
          : { id: `rr-${randomUUID()}`, name: nameOfSession, status: "WORKING" }));
    })().catch(() => {
      failureOfReceptor = true;
      if (!res.destroyed && !res.writableEnded) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end('{"error":"contrato_sintetico_recusado"}');
      }
    });
  });
  receptor.requestTimeout = 10_000;
  receptor.headersTimeout = 5_000;
  receptor.setTimeout(10_000);

  async function insert(table: string, date: Record<string, unknown>): Promise<string> {
    const r = await admin.from(table).insert(date).select("id").single();
    expect(r.error === null && Boolean(r.data), `fixture ${table} recusada`).toBe(true);
    return r.data!.id as string;
  }
  async function read(id: string): Promise<Template> {
    const r = await session.from("message_templates").select("*").eq("id", id).eq("organization_id", org).single();
    expect(r.error === null, "leitura própria recusada").toBe(true);
    return r.data as Template;
  }
  async function browse(destination: string) { await page.goto(destination); await esperarARevelacao(page); }
  const row = (titulo: string) => page.getByRole("listitem").filter({ has: page.getByText(titulo, { exact: true }) });
  async function edit(template: Template) {
    await browse("/app/templates");
    await row(template.title).getByRole("button", { name: "Edit quick reply" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  }
  async function save() {
    const response = page.waitForResponse((r) => r.url().includes("/api/v1/message-templates/") && r.request().method() === "PATCH");
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  async function register(titulo: string, text: string, images: number, audio: boolean): Promise<Template> {
    await browse("/app/templates");
    await page.getByRole("button", { name: "New quick reply", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title", { exact: true }).fill(titulo);
    await dialog.getByLabel("Message", { exact: true }).fill(text);
    if (images) await dialog.locator("#tpl-midias").setInputFiles(Array.from({ length: images }, (_, i) => ({ name: `Imagem sintética ${i + 1}.png`, mimeType: "image/png", buffer: PNG })));
    if (audio) await dialog.locator("#tpl-audio").setInputFiles({ name: "Áudio sintético.wav", mimeType: "audio/wav", buffer: wav });
    const creation = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/message-templates" && r.request().method() === "POST");
    await dialog.getByRole("button", { name: "Create quick reply", exact: true }).click();
    const response = await creation;
    expect(response.status()).toBe(201);
    const created = await response.json() as { data: Template };
    templates.set(created.data.id, org);
    await expect(dialog).toHaveCount(0);
    const template = await read(created.data.id);
    expect(template.midias).toHaveLength(images + Number(audio));
    await expect(row(titulo)).toBeVisible();
    return template;
  }

  try {
    const destination = new URL(receptorUrl);
    await new Promise<void>((resolves, reject) => {
      const opening = new AbortController();
      const timer = setTimeout(() => { opening.abort(); reject(new Error("receiver_listen_timeout")); }, 5_000);
      receptor.once("error", (error) => { clearTimeout(timer); reject(error); });
      receptor.listen({ port: Number(destination.port), host: destination.hostname.replace(/^\[|\]$/g, ""), signal: opening.signal }, () => {
        clearTimeout(timer); resolves();
      });
    });
    const account = await admin.auth.admin.createUser({ email, password: password, email_confirm: true });
    expect(account.error === null && Boolean(account.data.user), "conta sintética recusada").toBe(true);
    user = account.data.user!.id;
    org = await insert("organizations", { slug: `e2e-rr-3538-${suffix}`, display_name: "Respostas sintéticas",
      legal_name: "Empresa sintética", created_by: user, status: "active", locale: "pt-BR",
      onboarded_at: new Date().toISOString(), settings: { visibility_mode: "own", ai_dispatch_mode: "external" },
      interface_settings: { preset: "completa" } });
    await insert("user_organizations", { organization_id: org, user_id: user, role: "manager", accepted_at: new Date().toISOString() });
    const access = await session.auth.signInWithPassword({ email, password: password });
    expect(access.error === null, "login JWT sintético recusado").toBe(true);
    expect((await session.auth.getUser()).data.user?.id).toBe(user);
    channel = await insert("channel_sessions", { organization_id: org, waha_session_name: nameOfSession,
      display_name: "Canal sintético de respostas", status: "WORKING", webhook_secret_encrypted: "\\x00" });
    const knobs = await admin.from("channel_knobs").upsert({ organization_id: org, channel_session_id: channel,
      window_start_hour: 0, window_end_hour: 24, resposta_start_hour: 0, resposta_end_hour: 24, allow_sunday: true });
    expect(knobs.error === null, "janela explícita da fixture recusada").toBe(true);
    contact = await insert("contacts", { organization_id: org, name: "Pessoa sintética", phone_number: "+5511999903538" });
    conversation = await insert("conversations", { organization_id: org, contact_id: contact, channel_session_id: channel,
      assigned_to_user_id: user, assignee_kind: "user", status: "claimed", bot_silenced_until: "infinity", last_inbound_at: new Date().toISOString() });
    await insert("messages", { organization_id: org, contact_id: contact, conversation_id: conversation, channel_session_id: channel,
      direction: "inbound", type: "text", status: "received", body: "Contexto sintético de respostas", sent_via: "external_device" });
    await browse("/login");
    await page.getByLabel(/e-?mail/i).fill(email);
    await page.getByLabel(/senha/i).fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app(\/|$)/);
    receipt.preparoMs = Math.round(performance.now() - start);

    const registered: Template[] = [];
    for (const [i, c] of COMBINATIONS.entries()) registered.push(await register(`RR ${i + 1} ${suffix}`, c.texto ? `Texto sintético ${i + 1}` : "", Number(c.imagem), c.audio));
    receipt.seteCadastros = true;
    await capturar("biblioteca-sete-conteudos.png");

    receipt.fase = "isolamento-das-fixtures";
    otherOrg = await insert("organizations", { slug: `e2e-rr-b-${suffix}`, display_name: "Outra organização sintética",
      legal_name: "Outra empresa sintética", created_by: user, status: "active" });
    const otherId = randomUUID();
    const otherPath = `${otherOrg}/templates/${otherId}/${randomUUID()}.wav`;
    expect(doesMediaBelongToTemplate(otherPath, otherOrg, otherId)).toBe(true);
    const otherAverage = { storage_path: otherPath, media_mime: "audio/wav", media_size_bytes: wav.length };
    await insert("message_templates", { id: otherId, organization_id: otherOrg, owner_user_id: null,
      title: "Resposta sintética isolada", body: "", midias: [otherAverage], created_by_user_id: user });
    templates.set(otherId, otherOrg);
    expect((await admin.storage.from("whatsapp-media").upload(otherPath, wav, { contentType: "audio/wav", upsert: false })).error === null).toBe(true);
    const invisible = await session.from("message_templates").select("id").eq("id", otherId);
    expect(invisible.error === null).toBe(true);
    expect(invisible.data).toEqual([]);
    const otherUpload = await page.request.post(`/api/v1/message-templates/${otherId}/midias`, {
      timeout: 10_000,
      multipart: { file: { name: "Outro.wav", mimeType: "audio/wav", buffer: wav }, substituir_audio: otherPath },
    });
    expect(otherUpload.status()).toBe(404);
    const targetAlheio = await page.request.post(`/api/v1/message-templates/${registered[2]!.id}/midias`, {
      timeout: 10_000,
      multipart: { file: { name: "Outro.wav", mimeType: "audio/wav", buffer: wav }, substituir_audio: otherPath },
    });
    expect(targetAlheio.status()).toBe(409);
    const otherBytes = await admin.storage.from("whatsapp-media").download(otherPath);
    expect(otherBytes.error === null).toBe(true);
    expect(Buffer.from(await otherBytes.data!.arrayBuffer())).toEqual(wav);
    receipt.outroTenantRecusado = true;

    const toRepair = await register(`Conferência ${suffix}`, "Texto conservado", 1, false);
    const own = toRepair.midias[0]!;
    const ofOtherTemplate = registered[1]!.midias[0]!;
    const alteradas = [own, ofOtherTemplate, otherAverage];
    const writeJwt = await session.from("message_templates").update({ midias: alteradas }, { count: "exact" })
      .eq("id", toRepair.id).eq("organization_id", org).select("midias").single();
    expect(writeJwt.error === null && writeJwt.count === 1).toBe(true);
    expect(writeJwt.data?.midias).toEqual(alteradas);
    const reparo = await page.request.patch(`/api/v1/message-templates/${toRepair.id}`, {
      timeout: 10_000,
      data: { midias: [], midias_esperadas: alteradas },
    });
    expect(reparo.status()).toBe(200);
    expect((await read(toRepair.id)).midias).toEqual([]);
    expect(Boolean((await admin.storage.from("whatsapp-media").download(own.storage_path)).error)).toBe(true);
    for (const [entrada, expected] of [[ofOtherTemplate, PNG], [otherAverage, wav]] as const) {
      const r = await admin.storage.from("whatsapp-media").download(entrada.storage_path);
      expect(r.error === null).toBe(true);
      expect(Buffer.from(await r.data!.arrayBuffer())).toEqual(expected);
    }
    receipt.limpezaRestritaAoRecurso = true;
    for (const entrada of [null, {}, { storage_path: 7 }, "arquivo", ["arquivo"]]) {
      const malformada = [entrada];
      const write = await session.from("message_templates").update({ midias: malformada }, { count: "exact" })
        .eq("id", toRepair.id).eq("organization_id", org).select("midias").single();
      expect(write.error === null && write.count === 1).toBe(true);
      expect(write.data?.midias).toEqual(malformada);
      expect((await page.request.patch(`/api/v1/message-templates/${toRepair.id}`, { timeout: 10_000, data: { midias: [] } })).status()).toBe(409);
      expect((await page.request.post(`/api/v1/message-templates/${toRepair.id}/midias`, {
        timeout: 10_000,
        multipart: { file: { name: "Imagem.png", mimeType: "image/png", buffer: PNG } },
      })).status()).toBe(409);
      const after = await session.from("message_templates").select("midias").eq("id", toRepair.id).single();
      expect(after.error === null).toBe(true);
      expect(after.data?.midias).toEqual(malformada);
    }
    expect((await session.from("message_templates").update({ midias: [] }).eq("id", toRepair.id).eq("organization_id", org)).error === null).toBe(true);
    receipt.jsonbMalformadoRecusado = true;

    receipt.fase = "postgrest-e-cas-real";
    let full = await register(`Teto5 ${suffix}`, "Texto da edição", 4, true);
    const empty = registered[0]!;
    const emptyExactly = await session.from("message_templates").update({ body: empty.body,
      updated_at: "2026-10-27T11:00:00.123456+00:00" }, { count: "exact" })
      .eq("id", empty.id).eq("organization_id", org).eq("midias", JSON.stringify([])).select("id").maybeSingle();
    expect(emptyExactly.error === null).toBe(true);
    expect(emptyExactly.count).toBe(1);
    const bruto = await read(empty.id);
    const micros = await session.from("message_templates").select("id").eq("id", empty.id)
      .eq("organization_id", org).eq("updated_at", bruto.updated_at).single();
    expect(micros.error === null && micros.data?.id === empty.id).toBe(true);
    for (const filter of [session.from("message_templates").select("id").eq("midias", "null"),
      session.from("message_templates").select("id").is("midias", null)]) {
      const r = await filter.eq("id", empty.id).eq("organization_id", org);
      expect(r.error === null).toBe(true);
      expect(r.data).toEqual([]);
    }
    const nulo = await page.request.post(`/api/v1/message-templates/${empty.id}/midias`, {
      timeout: 10_000,
      multipart: { file: { name: "Imagem.png", mimeType: "image/png", buffer: PNG }, midias_esperadas: "null" },
    });
    expect(nulo.status()).toBe(422);
    expect((await read(empty.id)).midias).toEqual([]);

    const snapshot = full.midias;
    const withName = (name: string) => snapshot.map((m, i) => i ? m : { ...m, nome_original: name });
    const candidates = ['Imagem "sintética" + 10% \\ reserva.png', "Outra imagem áéç.png"];
    const disputas = await Promise.all(candidates.map((name) => session.from("message_templates")
      .update({ midias: withName(name) }, { count: "exact" }).eq("id", full.id).eq("organization_id", org)
      .eq("midias", JSON.stringify(snapshot)).select("id").maybeSingle()));
    expect(disputas.every((r) => r.error === null)).toBe(true);
    expect(disputas.map((r) => r.count).sort()).toEqual([0, 1]);
    full = await read(full.id);
    const equality = await session.from("message_templates").select("midias").eq("id", full.id)
      .eq("organization_id", org).eq("midias", JSON.stringify(full.midias)).single();
    expect(equality.error === null).toBe(true);
    expect(equality.data?.midias).toEqual(full.midias);
    const obsoleto = await page.request.patch(`/api/v1/message-templates/${full.id}`, {
      timeout: 10_000,
      data: { midias: snapshot.slice(1), midias_esperadas: snapshot },
    });
    expect(obsoleto.status()).toBe(409);
    expect((await read(full.id)).midias).toEqual(full.midias);
    receipt.snapshotObsoletoRecusado = true;

    const prefix = `${org}/templates/${full.id}`;
    const quantityOfObjetos = async () => {
      const r = await admin.storage.from("whatsapp-media").list(prefix);
      expect(r.error === null, "listagem sintética recusada").toBe(true);
      return r.data?.length ?? 0;
    };
    expect(await quantityOfObjetos()).toBe(5);
    const pool = new Pool({ connectionString: dbUrl, max: 1, connectionTimeoutMillis: 5_000,
      query_timeout: 10_000, statement_timeout: 10_000, lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 45_000 });
    let lock: PoolClient | undefined;
    let transaction = false;
    let order: ReturnType<typeof page.request.post> | undefined;
    try {
      lock = await pool.connect();
      await lock.query("begin"); transaction = true;
      await lock.query("select id from public.message_templates where id=$1 and organization_id=$2 for update", [full.id, org]);
      const audioPrevious = full.midias.find((m) => m.storage_path.endsWith(".wav"))!;
      order = page.request.post(`/api/v1/message-templates/${full.id}/midias`, {
        timeout: 45_000,
        multipart: { file: { name: "Concorrente.wav", mimeType: "audio/wav", buffer: wav },
          substituir_audio: audioPrevious.storage_path, midias_esperadas: JSON.stringify(full.midias) },
      });
      await expect.poll(quantityOfObjetos, { timeout: 30_000 }).toBe(6);
      const competitor = full.midias.map((m, i) => i ? m : { ...m, nome_original: "Concorrente áéç.png" });
      await lock.query("update public.message_templates set midias=$1::jsonb where id=$2 and organization_id=$3", [JSON.stringify(competitor), full.id, org]);
      await lock.query("commit"); transaction = false;
      expect((await order).status()).toBe(409);
      expect(await quantityOfObjetos()).toBe(5);
      expect((await read(full.id)).midias).toEqual(competitor);
      full = await read(full.id);
    } finally {
      try {
        if (transaction && lock) await lock.query("rollback");
      } finally {
        lock?.release(true);
        try {
          await Promise.race([pool.end(), new Promise<never>((_, reject) => {
            const timer = setTimeout(() => reject(new Error("pool_close_timeout")), 3_000);
            timer.unref();
          })]);
        } finally {
          if (order) await order.catch(() => undefined);
        }
      }
    }
    receipt.postgrestReal = true;

    receipt.fase = "edicao-no-teto";
    await edit(full);
    await capturar("edicao-teto5-antes.png");
    const previous = full.midias.find((m) => m.storage_path.endsWith(".wav"))!;
    await page.locator("#tpl-audio").setInputFiles({ name: "Recusado.wav", mimeType: "audio/wav", buffer: Buffer.from("nao e audio") });
    const refused = page.waitForResponse((r) => r.url().endsWith(`/message-templates/${full.id}/midias`) && r.request().method() === "POST");
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    expect((await refused).status()).toBe(415);
    expect((await read(full.id)).midias).toEqual(full.midias);
    const bytesAncient = await admin.storage.from("whatsapp-media").download(previous.storage_path);
    expect(bytesAncient.error === null).toBe(true);
    expect(Buffer.from(await bytesAncient.data!.arrayBuffer())).toEqual(wav);
    receipt.recusaConservaAnterior = true;
    await expect(page.getByRole("dialog").getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    const wavNew = audioSintetico(660);
    await page.locator("#tpl-audio").setInputFiles({ name: "Substituto áéç.wav", mimeType: "audio/wav", buffer: wavNew });
    await save();
    full = await read(full.id);
    expect(full.midias).toHaveLength(5);
    let substitute = full.midias.find((m) => m.storage_path.endsWith(".wav"))!;
    expect(substitute.storage_path === previous.storage_path).toBe(false);
    const bytesNew = await admin.storage.from("whatsapp-media").download(substitute.storage_path);
    expect(bytesNew.error === null).toBe(true);
    expect(Buffer.from(await bytesNew.data!.arrayBuffer())).toEqual(wavNew);
    expect(Boolean((await admin.storage.from("whatsapp-media").download(previous.storage_path)).error)).toBe(true);
    receipt.trocaNoTeto = true;

    await edit(full);
    await page.getByRole("dialog").getByRole("button", { name: "Remove image" }).first().click();
    const secondAudio = audioSintetico(880);
    await page.locator("#tpl-audio").setInputFiles({ name: "Segundo áudio.wav", mimeType: "audio/wav", buffer: secondAudio });
    await save();
    full = await read(full.id);
    expect(full.midias).toHaveLength(4);
    expect(full.midias.filter((m) => m.storage_path.endsWith(".wav"))).toHaveLength(1);
    substitute = full.midias.find((m) => m.storage_path.endsWith(".wav"))!;
    const secondByte = await admin.storage.from("whatsapp-media").download(substitute.storage_path);
    expect(secondByte.error === null).toBe(true);
    expect(Buffer.from(await secondByte.data!.arrayBuffer())).toEqual(secondAudio);
    receipt.trocaComImagemRemovida = true;

    await edit(full);
    await page.getByRole("dialog").getByRole("button", { name: "Remove audio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Undo audio removal" })).toBeVisible();
    await capturar("remocao-pendente.png");
    expect((await read(full.id)).midias).toEqual(full.midias);
    await page.getByRole("button", { name: "Undo audio removal" }).click();
    await expect(page.getByLabel("Quick reply audio")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Remove audio", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    expect((await read(full.id)).midias).toEqual(full.midias);
    await edit(full);
    await expect(page.getByLabel("Quick reply audio")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Remove audio", exact: true }).click();
    await save();
    expect((await read(full.id)).midias).toHaveLength(3);
    expect(Boolean((await admin.storage.from("whatsapp-media").download(substitute.storage_path)).error)).toBe(true);
    receipt.remocaoReversivel = true;

    receipt.fase = "sete-envios-pela-interface";
    await browse(`/app/inbox?id=${conversation}`);
    await expect(page.getByText("Pessoa sintética", { exact: true }).first()).toBeVisible();
    const bar = page.getByRole("toolbar", { name: "Quick replies" });
    await expect(bar).toBeVisible();
    const more = bar.getByRole("button", { name: /^mais \(/ });
    if (await more.count()) await more.click();
    const geometria = await bar.evaluate((el) => ({
      quebra: getComputedStyle(el).flexWrap,
      altura: Math.round(el.getBoundingClientRect().height),
    }));
    expect(geometria.quebra).toBe("nowrap");
    expect(geometria.altura).toBeLessThan(40);
    const expectedLocal: Array<{ tipo: string; texto: string }> = [];
    for (const [i, c] of COMBINATIONS.entries()) {
      const template = registered[i]!;
      const button = bar.locator(`[data-recurso-id="${template.id}"]`);
      await expect(button).toHaveAttribute("data-recurso-tipo", c.tipo);
      await expect(button).toBeEnabled();
      await button.click();
      const attachments = Number(c.imagem) + Number(c.audio);
      const field = page.getByLabel("Message", { exact: true });
      if (attachments) {
        const preview = page.getByRole("dialog");
        await expect(preview.getByRole("heading", { name: "Send attachment" })).toBeVisible();
        await expect(preview.getByRole("button", { name: "Remove image" })).toHaveCount(attachments);
        if (c.imagem) {
          await expect(preview.getByLabel("Caption", { exact: true })).toHaveValue(template.body);
          await expect(field).toHaveValue("");
        } else {
          await expect(preview.getByLabel("Caption", { exact: true })).toHaveCount(0);
          await expect(field).toHaveValue(template.body);
        }
        if (i === 6) await capturar("preparar-texto-imagem-audio.png");
        await preview.getByRole("button", { name: "Send", exact: true }).click();
        if (c.imagem) expectedLocal.push({ tipo: "image", texto: template.body });
        if (c.audio) expectedLocal.push({ tipo: "audio", texto: "" });
        await expect(preview).toHaveCount(0);
        await expect.poll(() => sends.length).toBe(expectedLocal.length);
      }
      if (c.texto && !c.imagem) {
        await expect(field).toHaveValue(template.body);
        await page.getByRole("button", { name: "Send", exact: true }).click();
        expectedLocal.push({ tipo: "text", texto: template.body });
        await expect(field).toHaveValue("");
        await expect.poll(() => sends.length).toBe(expectedLocal.length);
      }
      expect(sends).toEqual(expectedLocal);
    }
    expect(sends).toHaveLength(10);
    const persistidos = await admin.from("messages").select("type,body,status,external_id,media_storage_path")
      .eq("organization_id", org).eq("conversation_id", conversation).eq("direction", "outbound").order("created_at");
    expect(persistidos.error === null).toBe(true);
    expect(persistidos.data).toHaveLength(10);
    expect(persistidos.data!.map((m) => ({ tipo: m.type, texto: m.body || "" }))).toEqual(expectedLocal);
    expect(persistidos.data!.every((m) => m.status === "sent" && Boolean(m.external_id))).toBe(true);
    for (const m of persistidos.data!) {
      if (m.type === "text") continue;
      expect(typeof m.media_storage_path === "string" && m.media_storage_path.startsWith(`${org}/${conversation}/`)).toBe(true);
      const r = await admin.storage.from("whatsapp-media").download(m.media_storage_path!);
      expect(r.error === null).toBe(true);
      expect(Buffer.from(await r.data!.arrayBuffer())).toEqual(m.type === "image" ? PNG : wav);
    }
    receipt.seteEnvios = true;
    receipt.bytesReais = true;

    const textAudio = registered[4]!;
    await edit(textAudio);
    await page.getByRole("dialog").getByRole("button", { name: "Remove audio", exact: true }).click();
    await save();
    expect((await read(textAudio.id)).midias).toEqual([]);
    await expect(row(textAudio.title).getByText("Audio", { exact: true })).toHaveCount(0);
    await capturar("edicao-final.png");
    receipt.fase = "concluido";
  } finally {
    const completed = receipt.fase === "concluido";
    if (!completed) await capturar("falha-antes-da-limpeza.png").catch(() => { receipt.falhaNaCaptura = true; });
    const startCleanup = performance.now();
    receipt.execucaoMs = Math.round(startCleanup - start - receipt.preparoMs);
    await finalizarProvaComEvidencia(
      () => storeReceipt("recibo-antes-da-limpeza.json"),
      async () => {
        signOfCleanup = AbortSignal.timeout(20_000);
        const clean = async (task: () => PromiseLike<{ error: unknown }>) => {
          if (signOfCleanup!.aborted) { receipt.limpezaInterrompida = true; return; }
          try { if ((await task()).error) receipt.falhasDeLimpeza++; }
          catch { receipt.falhasDeLimpeza++; }
        };
        const cleanObjetos = async (prefix: string, belongs: (pathLocal: string) => boolean) => {
          if (signOfCleanup!.aborted) { receipt.limpezaInterrompida = true; return; }
          try {
            const r = await admin.storage.from("whatsapp-media").list(prefix, { limit: 100 });
            if (r.error) { receipt.falhasDeLimpeza++; return; }
            const paths = (r.data ?? []).map((m) => `${prefix}/${m.name}`);
            if (!paths.every(belongs)) { receipt.falhasDeLimpeza++; return; }
            if (paths.length) await clean(() => admin.storage.from("whatsapp-media").remove(paths));
          } catch { receipt.falhasDeLimpeza++; }
        };
        for (const [id, owner] of templates) {
          if (signOfCleanup.aborted) { receipt.limpezaInterrompida = true; break; }
          if (owner === org) {
            const remaining = Math.max(1, 20_000 - (performance.now() - startCleanup));
            const r = await page.request.delete(`/api/v1/message-templates/${id}`, { timeout: Math.min(5_000, remaining) }).catch(() => null);
            if (!r || r.status() !== 204) receipt.falhasDeLimpeza++;
          }
          await clean(() => admin.from("message_templates").delete().eq("id", id).eq("organization_id", owner));
          await cleanObjetos(`${owner}/templates/${id}`, (c) => doesMediaBelongToTemplate(c, owner, id));
        }
        if (conversation) {
          await clean(() => admin.from("conversations").delete().eq("id", conversation).eq("organization_id", org));
          await cleanObjetos(`${org}/${conversation}`, (c) => isMediaPathInOrganization(c, org) && isMediaPathOwnedBy(c, org, conversation));
        }
        if (contact) await clean(() => admin.from("contacts").delete().eq("id", contact).eq("organization_id", org));
        if (channel) await clean(() => admin.from("channel_sessions").delete().eq("id", channel).eq("organization_id", org));
        for (const id of [org, otherOrg].filter(Boolean)) await clean(() => admin.from("organizations").delete().eq("id", id));
        if (user) await clean(() => admin.auth.admin.deleteUser(user));
        if (receptor.listening) await new Promise<void>((resolves) => {
          const timer = setTimeout(() => { receipt.falhasDeLimpeza++; resolves(); }, 3_000);
          receptor.closeAllConnections();
          receptor.close(() => { clearTimeout(timer); resolves(); });
        });
        receipt.limpezaMs = Math.round(performance.now() - startCleanup);
        receipt.limpeza = receipt.falhasDeLimpeza === 0 && !receipt.limpezaInterrompida;
        receipt.estadoDaLimpeza = receipt.limpeza ? "concluida" : "incompleta";
      },
      async () => {
        receipt.limpezaMs = Math.round(performance.now() - startCleanup);
        if (receipt.estadoDaLimpeza === "pendente") receipt.estadoDaLimpeza = "incompleta";
        await storeReceipt("recibo.json");
      },
    );
    if (completed) {
      expect(failureOfReceptor, "receptor sintético recusou o contrato").toBe(false);
      expect(receipt.limpeza, "limpeza das fixtures incompleta").toBe(true);
    }
  }
});
