
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { destinoEhLocal } from "../../scripts/lib/env-de-teste";


function pdfWithText(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  return Buffer.from(`${pdf}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

const textLocal = "PDF SINTETICO DA ORGANIZACAO A";
const textB = "PDF SINTETICO DA ORGANIZACAO B";
const bytes = pdfWithText(textLocal);
const bytesB = pdfWithText(textB);
let phase = "precondicoes";

async function main(): Promise<void> {
  if (process.argv.includes("--validar-fixtures")) {
    const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
    assert.equal((await extractPdfText(bytes)).trim(), textLocal);
    assert.equal((await extractPdfText(bytesB)).trim(), textB);
    process.stdout.write("PDFs sintéticos validados pelo extrator real; nenhum banco acessado.\n");
    return;
  }


  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const dbUrl = process.env.SUPABASE_DB_URL ?? "";
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  assert(url && dbUrl && anon && serviceRole, "faltam credenciais locais explícitas");
  assert(destinoEhLocal(url) && destinoEhLocal(dbUrl), "a prova exige destinos locais");
  const server = process.env.SUPABASE_SERVER_URL || url;
  assert(destinoEhLocal(server), "o transporte Supabase precisa ser local");



  process.env.OPENAI_API_KEY = "sk-sintetica-prova-sem-provedor";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const origens = new Set([new URL(url).origin, new URL(server).origin]);
  const fetchReal = globalThis.fetch;
  const calls: Array<{ metodo: string; caminho: string; filtros?: { id: string | null; organization_id: string | null } }> = [];
  let observing = false;
  let networkExternal = 0;
  globalThis.fetch = async (input, init) => {
    const destination = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!origens.has(destination.origin)) {
      networkExternal++;
      throw new Error("rede externa proibida nesta prova");
    }
    const metodo = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (observing) calls.push({ metodo, caminho: destination.pathname,
      ...(metodo === "PATCH" && destination.pathname === "/rest/v1/messages" ? {
        filtros: { id: destination.searchParams.get("id"), organization_id: destination.searchParams.get("organization_id") },
      } : {}),
    });

    return fetchReal(input, init);
  };
  const admin = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
  const session = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const organizations: string[] = [];
  const objects: string[] = [];
  let user = "";
  const marcador = randomUUID().replaceAll("-", "");
  const password = `Prova-${randomUUID()}!`;
  const insert = async (table: string, values: Record<string, unknown>): Promise<string> => {
    phase = `fixture-${table}`;
    const { data: date, error } = await admin.from(table).insert(values).select("id").single();
    assert.equal(error, null, `fixture recusada: ${table}`);
    return (date as { id: string }).id;
  };
  const readMessage = async (id: string, org: string) => {
    const { data: date, error } = await admin.from("messages").select("*").eq("id", id).eq("organization_id", org).single();
    assert.equal(error, null, "leitura de controle recusada");
    return date as Record<string, unknown>;
  };

  try {
    phase = "fixtures-reais";
    for (const side of ["a", "b"]) organizations.push(await insert("organizations", {
      slug: `md-${side}-${marcador}`,
      legal_name: `Prova de derivacao ${side}`,
      display_name: `Prova de derivacao ${side}`,
      settings: { visibility_mode: "own", llm: { provider: "openai", default_model: "gpt-4.1-mini" } },
    }));
    const orgLocal = organizations[0]!;
    const orgB = organizations[1]!;
    const email = `media-derive-${marcador}@invariant.test`;
    phase = "fixture-usuario-auth";
    const created = await admin.auth.admin.createUser({ email, password: password, email_confirm: true });
    assert.equal(created.error, null, "usuário sintético recusado");
    user = created.data.user!.id;
    await insert("user_organizations", { user_id: user, organization_id: orgLocal, role: "agent", accepted_at: new Date().toISOString() });
    const messages: string[] = [];
    for (const [index, org] of organizations.entries()) {
      const channel = await insert("channel_sessions", {
        organization_id: org, waha_session_name: `derivacao-${marcador}-${index}`,
        status: "WORKING", webhook_secret_encrypted: "\\x00",
      });
      const contact = await insert("contacts", { organization_id: org, name: "Contato sintético da derivação" });
      const conversation = await insert("conversations", {
        organization_id: org, contact_id: contact, channel_session_id: channel,
        ...(index === 0 ? { assigned_to_user_id: user, assignee_kind: "user", bot_silenced_until: "infinity" } : {}),
        status: "open",
      });
      const object = `${org}/${conversation}/prova.pdf`;
      phase = "fixture-upload";
      const upload = await admin.storage.from("whatsapp-media").upload(object, index === 0 ? bytes : bytesB, { contentType: "application/pdf" });
      assert.equal(upload.error, null, "upload sintético recusado");
      objects.push(object);
      messages.push(await insert("messages", {
        organization_id: org, contact_id: contact, conversation_id: conversation,
        channel_session_id: channel, direction: "outbound", type: "document", status: "sent",
        sent_via: "user", media_mime: "application/pdf", media_storage_path: object,
      }));
    }
    const msg = messages[0]!;
    const msgB = messages[1]!;
    const controlB = await readMessage(msgB, orgB);
    phase = "autenticacao-jwt";
    const access = await session.auth.signInWithPassword({ email, password: password });
    assert.equal(access.error, null, "login sintético recusado");
    assert.equal(access.data.user?.id, user);
    phase = "leituras-jwt";
    const own = await session.from("messages").select("id,organization_id")
      .eq("id", msg).eq("organization_id", orgLocal).single();
    assert.equal(own.error, null, "JWT próprio precisa ler a mensagem própria");
    assert.deepEqual(own.data, { id: msg, organization_id: orgLocal });
    const alheia = await session.from("messages").select("id").eq("id", msgB).eq("organization_id", orgB);
    assert.equal(alheia.error, null);
    assert.deepEqual(alheia.data, [], "JWT próprio não pode ler a mensagem B");
    phase = "storage-direto-jwt";
    for (const object of objects) {
      const prohibited = await session.storage.from("whatsapp-media").download(object);
      assert(prohibited.error && !prohibited.data, "JWT não baixa objeto diretamente do bucket privado");
    }
    phase = "storage-controle-admin";
    const controlObject = await admin.storage.from("whatsapp-media").download(objects[0]!);
    assert.equal(controlObject.error, null);
    assert.deepEqual(Buffer.from(await controlObject.data!.arrayBuffer()), bytes);
    const controlObjectB = await admin.storage.from("whatsapp-media").download(objects[1]!);
    assert.equal(controlObjectB.error, null);
    assert.deepEqual(Buffer.from(await controlObjectB.data!.arrayBuffer()), bytesB);
    const eventId = await insert("event_log", {
      organization_id: orgLocal, event_type: "media.derive_requested", entity_kind: "message",
      entity_id: msg, payload: { message_id: msg, organization_id: orgB }, status: "done",
    });
    const event = await admin.from("event_log").select("*").eq("id", eventId).eq("organization_id", orgLocal).single();
    assert.equal(event.error, null);
    const { deriveMessageMedia: deriveMessageAverage } = await import("@/workers/media-derive-worker");
    const switchPath = async (pathLocal: string) => {
      const change = await session.from("messages").update({ media_storage_path: pathLocal, media_derived_status: null })
        .eq("id", msg).eq("organization_id", orgLocal).select("id").single();
      assert.equal(change.error, null, "JWT próprio precisa alterar só a linha própria");
      assert.equal(change.data?.id, msg);
    };
    phase = "negativos-sem-efeitos";
    for (const pathLocal of [objects[1]!, `${orgLocal}/../${objects[1]}`, `${orgLocal}/%2e%2e/${objects[1]}`]) {
      await switchPath(pathLocal);
      const before = await readMessage(msg, orgLocal);
      calls.length = 0;
      observing = true;
      const result = await deriveMessageAverage(event.data as EventRow);
      observing = false;
      assert.deepEqual(result, { consumer_key: "media_derive_v1", status: "skipped", detail: "invalid_media_path" });
      assert.deepEqual(calls, [
        { metodo: "GET", caminho: "/rest/v1/messages" },
        { metodo: "PATCH", caminho: "/rest/v1/messages", filtros: { id: `eq.${msg}`, organization_id: `eq.${orgLocal}` } },
      ], "o negativo só pode ler e marcar a mensagem própria, sem Storage ou conversão");
      const after = await readMessage(msg, orgLocal);
      assert.equal(after.media_derived_status, "skipped", "a recusa precisa liberar a espera por derivação");

      assert(Date.parse(String(after.updated_at)) >= Date.parse(String(before.updated_at)));
      assert.deepEqual({ ...after, media_derived_status: before.media_derived_status, updated_at: before.updated_at }, before, "negativo alterou outro campo da linha própria");
      assert.deepEqual(await readMessage(msgB, orgB), controlB, "negativo alterou a outra organização");
    }
    phase = "positivo-real";
    await switchPath(objects[0]!);
    calls.length = 0;
    observing = true;
    const positive = await deriveMessageAverage(event.data as EventRow);
    observing = false;
    assert.equal(positive.status, "ok", "PDF próprio precisa derivar com o handler real");
    const downloads = calls.filter((call) => call.caminho.startsWith("/storage/v1/object/") && call.metodo === "GET");
    assert.equal(downloads.length, 1, "o positivo precisa baixar exatamente um objeto real");
    const derivada = await readMessage(msg, orgLocal);
    assert.equal(derivada.media_derived_status, "ready");
    assert.equal(String(derivada.media_derived_text).trim(), textLocal);
    assert.deepEqual(await readMessage(msgB, orgB), controlB);
    assert.equal(networkExternal, 0, "nenhum provedor externo pode ter sido acionado");
    const folder = path.join(process.cwd(), "evidence/media-derive-isolamento");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "recibo.json"), JSON.stringify({
      head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      run_id: process.env.GITHUB_RUN_ID ?? null,
      banco_e_storage: "reais locais", handler: "deriveMessageMedia real sobre EventRow persistido",
      jwt_proprio: { mensagem_a: "permitida", mensagem_b: "negada", storage_direto_a: "negado", storage_direto_b: "negado", alteracao_linha_a: "permitida" },
      negativos: 3, downloads_negativos: 0, marcas_skipped_negativas: 3, outras_escritas_negativas: 0,
      positivo: { downloads: 1, status: "ready", texto: textLocal, extrator: "PDF real" },
      controle_b_inalterado: true, chamadas_provedor_externo: networkExternal,
      limite: "não mede navegador, cron ou fila; mede o handler e serviços reais sem dublê de SQL",
    }, null, 2));
  } finally {
    observing = false;
    const phasePrevious = phase;
    phase = "limpeza";
    const failures: string[] = [];
    if (objects.length && (await admin.storage.from("whatsapp-media").remove(objects)).error) failures.push("objetos");
    for (const id of organizations) if ((await admin.from("organizations").delete().eq("id", id)).error) failures.push("organização");
    if (user && (await admin.auth.admin.deleteUser(user)).error) failures.push("usuário");
    globalThis.fetch = fetchReal;
    assert.deepEqual(failures, [], "a prova precisa limpar seus recursos sintéticos");
    phase = phasePrevious;
  }
}

main().then(() => process.exit(0), () => {
  process.stderr.write(`Falhou a prova real de isolamento da derivação (fase: ${phase}).\n`);
  process.exit(1);
});
