
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { setTimeout as esperar } from "node:timers/promises";

import { createClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";

let stage = "precondicoes";
const [, , orgId, channelId, fileOgg, receipt] = process.argv;
const servers: Server[] = [];

async function open(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addressLocal = server.address();
  assert(addressLocal && typeof addressLocal === "object");
  return `http://127.0.0.1:${addressLocal.port}`;
}

async function main(): Promise<void> {
  assert(orgId && channelId && fileOgg && receipt);
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const database = process.env.SUPABASE_DB_URL ?? "";
  for (const destination of [supabase, database, process.env.SUPABASE_SERVER_URL].filter(Boolean) as string[]) {
    assert(["127.0.0.1", "localhost", "[::1]"].includes(new URL(destination).hostname));
  }
  assert(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const admin = createClient(supabase, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const { data: org, error: eOrg } = await admin.from("organizations")
    .select("slug").eq("id", orgId).single();
  assert(!eOrg && org?.slug.startsWith("e2e-stt-3408-"));
  const { data: sessionLocal, error: eSession } = await admin.from("channel_sessions")
    .select("*").eq("id", channelId).eq("organization_id", orgId).single();
  assert(!eSession && sessionLocal);

  const ogg = readFileSync(fileOgg);
  assert.equal(ogg.subarray(0, 4).toString("ascii"), "OggS");
  assert(ogg.includes(Buffer.from("OpusHead")));
  const keyFake = "e2e-openrouter-sem-provedor-pago-3408";
  const textLocal = "Transcrição sintética do transporte local de áudio.";
  let downloadsOfChannel = 0;
  let callsStt = 0;
  let callsDestinationRejected = 0;
  let multipartCorrect = false;
  let redirect = false;
  const outside = await open(createServer((_req, res) => {
    callsDestinationRejected++;
    res.writeHead(500).end();
  }));
  const origin = await open(createServer((req, res) => {
    void (async () => {
      if (req.method === "GET" && req.url === "/audio.ogg") {
        assert.equal(req.headers["x-api-key"], "e2e-canal-sintetico-3408");
        downloadsOfChannel++;
        res.writeHead(200, { "content-type": "audio/ogg; codecs=opus", "content-length": ogg.length });
        res.end(ogg);
        return;
      }
      if (req.method !== "POST" || req.url !== "/api/v1/audio/transcriptions") {
        res.writeHead(404).end();
        return;
      }
      callsStt++;
      assert.equal(req.headers.authorization, `Bearer ${keyFake}`);
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(Buffer.from(part));
      const form = await new Response(Buffer.concat(parts), {
        headers: { "content-type": req.headers["content-type"] ?? "" },
      }).formData();
      const file = form.get("file");
      assert(file instanceof File);
      assert.equal(file.name, "audio.ogg");
      assert.equal(file.type, "audio/ogg");
      assert(Buffer.from(await file.arrayBuffer()).equals(ogg));
      assert.equal(form.get("model"), "openai/whisper-large-v3");
      assert.equal(form.get("language"), "pt");
      multipartCorrect = true;
      if (redirect) {
        res.writeHead(307, { location: `${outside}/nao-recebe-audio` }).end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ text: textLocal, usage: { seconds: 1, cost: 0.000508 } }));
    })().catch(() => res.writeHead(400).end());
  }));


  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "AI_GATEWAY_API_KEY", "TRANSCRIPTION_API_KEY"]) {
    process.env[key] = "";
  }
  process.env.OPENROUTER_BASE_URL = `${origin}/api/v1`;
  process.env.WAHA_API_BASE_URL = origin;
  process.env.WAHA_API_KEY = "e2e-canal-sintetico-3408";
  process.env.EVENT_LOG_WORKER_DRAINS = "true";
  process.env.TRANSCRIPTION_LANGUAGES = "pt";
  const { dispatchWahaEvent } = await import("@/lib/waha/ingest");
  const { persistMessageMedia } = await import("@/workers/media-persist-worker");
  const { deriveMessageMedia } = await import("@/workers/media-derive-worker");



  stage = "controle_do_caminho_antigo";
  const { transcricaoPeloModelo: transcriptionByModel } = await import("@/lib/messaging/media/escada-de-transcricao");
  const { UnsupportedFunctionalityError } = await import("ai");
  const old = transcriptionByModel({
    provider: "openrouter", apiKey: keyFake, modelId: "google/gemini-2.5-flash",
  });
  await assert.rejects(old.transcribe(ogg, "audio/ogg; codecs=opus"), (err: unknown) =>
    UnsupportedFunctionalityError.isInstance(err));
  assert.equal(callsStt, 0);

  stage = "ingestao";
  const externalId = `e2e-stt-3408-${randomUUID()}`;
  await dispatchWahaEvent(admin, sessionLocal, {
    event: "message",
    session: sessionLocal.waha_session_name,
    payload: {
      id: externalId,
      from: `5511${randomInt(100000000, 1000000000)}@c.us`,
      fromMe: false,
      body: "",
      timestamp: Math.floor(Date.now() / 1000),
      type: "ptt",
      hasMedia: true,
      media: { url: `${origin}/audio.ogg`, mimetype: "audio/ogg; codecs=opus", filename: null },
    },
  }, randomUUID());
  const { data: msg, error: eMsg } = await admin.from("messages")
    .select("id, type").eq("organization_id", orgId).eq("external_id", externalId).single();
  assert(!eMsg && msg && msg.type === "audio");
  async function eventLocal(typeLocal: string): Promise<EventRow> {
    for (let i = 0; i < 50; i++) {
      const { data, error } = await admin.from("event_log").select("*")
        .eq("organization_id", orgId).eq("event_type", typeLocal).eq("entity_id", msg!.id).single();
      if (!error && data) return data as EventRow;
      await esperar(100);
    }
    throw new Error("evento_da_propria_mensagem_nao_emitido");
  }
  stage = "persistencia";
  assert.equal((await persistMessageMedia(await eventLocal("media.persist_requested"))).status, "ok");
  const { data: stored, error: eStored } = await admin.from("messages")
    .select("media_storage_path, media_size_bytes").eq("id", msg.id).eq("organization_id", orgId).single();
  assert(!eStored && stored);
  const { isMediaPathInOrganization } = await import("@/lib/messaging/media/upload-validation");
  assert(isMediaPathInOrganization(stored.media_storage_path, orgId));
  assert.equal(stored.media_size_bytes, ogg.length);
  const object = await admin.storage.from("whatsapp-media").download(stored.media_storage_path);
  assert(!object.error && object.data);
  assert(Buffer.from(await object.data.arrayBuffer()).equals(ogg));

  stage = "derivacao";
  assert.equal((await deriveMessageMedia(await eventLocal("media.derive_requested"))).status, "ok");
  const { data: derived, error: eDerived } = await admin.from("messages")
    .select("media_derived_status, media_derived_text").eq("id", msg.id).eq("organization_id", orgId).single();
  assert(!eDerived && derived);
  assert.equal(derived.media_derived_status, "ready");
  assert.equal(derived.media_derived_text, textLocal);
  stage = "custo";
  let costConfirmed = false;
  for (let i = 0; i < 50; i++) {
    const { data: costs, error } = await admin.from("llm_calls")
      .select("provider, model, cost_cents, origem_da_escolha, status")
      .eq("organization_id", orgId).eq("purpose", "transcricao_de_audio");
    if (!error && costs?.length === 1) {
      const costLocal = costs[0]!;
      assert.equal(costLocal.provider, "openrouter");
      assert.equal(costLocal.model, "openai/whisper-large-v3");
      assert.equal(Number(costLocal.cost_cents), 0.0508);
      assert.equal(costLocal.origem_da_escolha, "padrao_openrouter");
      assert.equal(costLocal.status, "ok");
      costConfirmed = true;
      break;
    }
    await esperar(100);
  }
  assert(costConfirmed);
  assert.equal(downloadsOfChannel, 1);
  assert.equal(callsStt, 1);

  stage = "egress";
  redirect = true;
  const { decidirTranscricao: decideTranscription } = await import("@/lib/messaging/media/escada-de-transcricao");
  const { EgressBlockedError } = await import("@/lib/agent-engine/edge/egress");
  const decision = await decideTranscription({
    conversa: { provider: "openrouter", apiKey: keyFake, modelId: "google/gemini-2.5-flash", baseUrl: null },
    chaveOpenai: async () => null,
  });
  assert(decision.transcriber);
  await assert.rejects(decision.transcriber.transcribe(ogg, "audio/ogg; codecs=opus"), EgressBlockedError);
  assert.equal(callsStt, 2);
  assert.equal(callsDestinationRejected, 0);
  writeFileSync(receipt, JSON.stringify({
    ok: true, fornecedor: "HTTP local sintético", audio: "OGG/Opus válido do ffmpeg do CI",
    processadorReal: true, eventosReais: true, storageReal: true, workersReais: true,
    bytesStorageIguais: true, multipartCorreto: multipartCorrect, downloadsDoCanal: downloadsOfChannel, chamadasStt: callsStt,
    caminhoAntigoRecusaOggAntesDoHttp: true,
    ready: true, custoCents: 0.0508, redirectRecusado: true, chamadasDestinoRecusado: callsDestinationRejected,
    limite: "Não mede aceitação/qualidade da OpenRouter pública nem o agendador.",
  }, null, 2));
}

main().then(async () => {
  for (const serverLocal of servers) await new Promise<void>((resolve) => serverLocal.close(() => resolve()));
  // O worker mantém pools lazy privados; todas as escritas alvo foram aguardadas.
  process.exit(0);
}).catch(() => {
  if (receipt) writeFileSync(receipt, JSON.stringify({ ok: false, etapa: stage }));
  console.error(`[e2e-stt-3408] falha em ${stage}; recibo sem chave, URL ou conteúdo.`);
  process.exit(1);
});
