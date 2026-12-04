



import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { rodarUmaRodada } from "../../lib/channels/historico/rodada";
import { WahaClient } from "../../lib/waha/client";
import { credenciaisSupabaseDeTeste, destinoEhLocal } from "../lib/env-de-teste";

const NOTICE = "0@s.whatsapp.net";
const PHONE = "5511900000001@s.whatsapp.net";
const LID = "111111111111111@lid";
const NOW = Math.floor(Date.now() / 1000) - 60;
const KEY_SYNTHETIC = "acervo-sintetico-3519";
const chats = [NOTICE, PHONE, LID].sort();
const messages = new Map(
  chats.map((chat, i) => [
    chat,
    [
      {
        id: `false_${chat}_PROVA3519${i}`,
        from: chat,
        fromMe: false,
        timestamp: NOW,
        body: `Mensagem sintética ${i}`,
        hasMedia: false,
        ...(chat === LID
          ? { _data: { key: { remoteJidAlt: "5511900000002@s.whatsapp.net" } } }
          : {}),
      },
    ],
  ]),
);

async function main() {
  const onlyCollection = process.argv.includes("--validar-acervo");
  assert(
    onlyCollection || process.argv.includes("--executar-banco-local"),
    "Escolha explicitamente o modo da prova.",
  );
  const calls: string[] = [];
  let failMessages = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").map(decodeURIComponent);
    res.setHeader("content-type", "application/json");
    if (
      req.method !== "GET" ||
      req.headers["x-api-key"] !== KEY_SYNTHETIC ||
      parts[1] !== "api" ||
      parts[2] !== "prova-3519"
    ) {
      res.writeHead(403).end("{}");
      return;
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    if (parts[3] === "chats" && parts.length === 4) {
      calls.push("chats");
      if (url.searchParams.get("sortBy") !== "id" || url.searchParams.get("sortOrder") !== "asc") {
        res.writeHead(400).end("{}");
        return;
      }
      res.end(
        JSON.stringify(
          chats.slice(offset, offset + limit).map((id) => ({ id, conversationTimestamp: NOW })),
        ),
      );
    } else if (parts[3] === "chats" && parts[5] === "messages") {
      calls.push("messages");
      if (failMessages) {
        res.writeHead(500).end("{}");
        return;
      }
      const since = Number(url.searchParams.get("filter.timestamp.gte") ?? 0);
      res.end(
        JSON.stringify(
          (messages.get(parts[4] ?? "") ?? [])
            .filter((m) => m.timestamp >= since)
            .slice(offset, offset + limit),
        ),
      );
    } else if (parts[3] === "lids" && parts[4] === LID.split("@")[0]) {
      calls.push("lids");
      res.end(JSON.stringify({ pn: "5511900000002@s.whatsapp.net" }));
    } else {
      res.writeHead(404).end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addressLocal = server.address();
  assert(addressLocal && typeof addressLocal === "object");
  process.env.WAHA_API_BASE_URL = `http://127.0.0.1:${addressLocal.port}`;
  process.env.WAHA_API_KEY = KEY_SYNTHETIC;
  const created: string[] = [];
  let db: SupabaseClient | undefined;
  try {
    if (onlyCollection) {
      const customer = new WahaClient(process.env.WAHA_API_BASE_URL, KEY_SYNTHETIC);
      const page = await customer.paginaDeConversas("prova-3519", { limit: 50, offset: 0 });
      assert.deepEqual(
        page.conversas.map((c) => c.chatId),
        chats,
      );
      assert.equal(
        (
          await customer.paginaDeMensagens("prova-3519", NOTICE, {
            limit: 100,
            offset: 0,
            desde: NOW - 1,
          })
        ).mensagens.length,
        1,
      );
      assert.equal(
        await customer.resolvePhoneForLid("prova-3519", LID.split("@")[0]!, { falhaLanca: true }),
        "+5511900000002",
      );
      failMessages = true;
      await assert.rejects(
        customer.paginaDeMensagens("prova-3519", NOTICE, { limit: 100, offset: 0, desde: NOW - 1 }),
        /waha_messages_500/,
      );
      failMessages = false;
      process.stdout.write(
        `${JSON.stringify({ modo: "somente_acervo_http", chamadas: calls, falha_http_500_propagada: true, banco_executado: false })}\n`,
      );
      return;
    }


    for (const keyLocal of [
      "NEXT_PUBLIC_SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_DB_URL",
    ]) {
      assert(process.env[keyLocal], `Falta ${keyLocal} no ambiente do banco descartável.`);
    }
    const credentials = credenciaisSupabaseDeTeste();
    assert(
      destinoEhLocal(credentials.url) && destinoEhLocal(credentials.dbUrl),
      "Prova restrita ao banco local descartável.",
    );
    db = createClient(credentials.url, credentials.serviceRole, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const customerLocal = db;
    const orgA = randomUUID(),
      orgB = randomUUID(),
      session = randomUUID(),
      sessionB = randomUUID(),
      importValue = randomUUID();
    for (const id of [orgA, orgB]) {
      const { error } = await customerLocal.from("organizations").insert({
        id,
        slug: `h3519-${id.replaceAll("-", "")}`,
        legal_name: "Prova sintética 3519",
        display_name: "Prova sintética 3519",
      });
      assert.ifError(error);
      created.push(id);
    }
    const { error: errorSession } = await customerLocal.from("channel_sessions").insert([
      {
        id: session,
        organization_id: orgA,
        waha_session_name: "prova-3519",
        status: "WORKING",
        webhook_secret_encrypted: "\\x00",
      },
      {
        id: sessionB,
        organization_id: orgB,
        waha_session_name: "prova-3519-controle",
        status: "WORKING",
        webhook_secret_encrypted: "\\x00",
      },
    ]);
    assert.ifError(errorSession);

    // Sobreposição deliberada: mesmo LID, telefone e external_id em B.
    // Isto mede o escopo do processador com service_role; não mede RLS.
    const { data: contactB, error: errorContactB } = await customerLocal.rpc("fn_upsert_wa_contact", {
      p_org: orgB,
      p_kind: "lid",
      p_phone: "+5511900000002",
      p_lid: LID.split("@")[0],
      p_chat_id: LID,
      p_notify: "Controle sintético B",
    });
    assert.ifError(errorContactB);
    assert(typeof contactB === "string");
    const { data: conversationB, error: errorConversationB } = await customerLocal.rpc(
      "fn_upsert_wa_conversation_importada",
      {
        p_org: orgB,
        p_contact: contactB,
        p_session: sessionB,
        p_last_message_at: new Date(NOW * 1000).toISOString(),
      },
    );
    assert.ifError(errorConversationB);
    assert(typeof conversationB === "string");
    const messageOverlapping = messages.get(LID)?.[0];
    assert(messageOverlapping);
    const { error: errorMessageB } = await customerLocal.from("messages").insert({
      organization_id: orgB,
      conversation_id: conversationB,
      channel_session_id: sessionB,
      contact_id: contactB,
      external_id: messageOverlapping.id,
      type: "text",
      direction: "inbound",
      status: "delivered",
      sent_via: "external_device",
      body: "Controle sintético preservado",
      sent_at: new Date(NOW * 1000).toISOString(),
      metadata: { historico_importado: "true" },
    });
    assert.ifError(errorMessageB);
    const readControlB = async () => {
      const snapshot: Record<string, unknown[]> = {};
      for (const table of ["contacts", "conversations", "messages", "channel_sessions"]) {
        const { data, error } = await customerLocal
          .from(table)
          .select("*")
          .eq("organization_id", orgB)
          .order("id");
        assert.ifError(error);
        assert(data);
        snapshot[table] = data;
      }
      return snapshot;
    };
    const controlB = await readControlB();
    assert(Object.values(controlB).every((rows) => rows.length === 1));
    const { error: errorImport } = await customerLocal.from("importacoes_de_historico").insert({
      id: importValue,
      organization_id: orgA,
      channel_session_id: session,
      status: "rodando",
      dias: 30,
      cursor: { indiceConversa: 0, offsetMensagens: 0, desde: NOW - 86_400 },
    });
    assert.ifError(errorImport);

    const { error: control } = await customerLocal.rpc("fn_upsert_wa_contact", {
      p_org: orgA,
      p_kind: "phone",
      p_phone: "+0",
      p_lid: null,
      p_chat_id: NOTICE,
      p_notify: "Aviso sintético",
    });
    assert.equal(control?.code, "23514", "controle: o banco real precisa recusar +0");
    const read = async () => {
      const { data, error } = await customerLocal
        .from("importacoes_de_historico")
        .select("status,cursor,mensagens_gravadas,mensagens_ignoradas,erro")
        .eq("id", importValue)
        .eq("organization_id", orgA)
        .single();
      assert.ifError(error);
      assert(data);
      return data;
    };
    const countLocal = async (tableLocal: string, org: string) => {
      const { count, error } = await customerLocal
        .from(tableLocal)
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org);
      assert.ifError(error);
      return count;
    };
    const first = await rodarUmaRodada(customerLocal, importValue, {
      conversas: 1,
      mensagens: 300,
      chamadas: 100,
    });
    const afterOfNotice = await read();
    assert.equal(first.status, "rodando");
    assert.equal(first.gravadas, 0);
    assert.equal(afterOfNotice.cursor.indiceConversa, 1);
    assert.equal(afterOfNotice.cursor.offsetMensagens, 0);
    assert.equal(afterOfNotice.mensagens_gravadas, 0);
    assert.equal(afterOfNotice.mensagens_ignoradas, 1);
    assert.equal(afterOfNotice.erro, null);
    assert.equal(await countLocal("contacts", orgA), 0);

    const resumption = await rodarUmaRodada(customerLocal, importValue, {
      conversas: 10,
      mensagens: 300,
      chamadas: 100,
    });
    const final = await read();
    assert.equal(resumption.status, "concluida");
    assert.equal(final.mensagens_gravadas, 2);
    assert.equal(final.erro, null);
    assert.equal(await countLocal("contacts", orgA), 2);
    assert.equal(await countLocal("messages", orgA), 2);
    const { data: conversations, error: errorConversations } = await customerLocal
      .from("conversations")
      .select("status,unread_count_for_assignee")
      .eq("organization_id", orgA);
    assert.ifError(errorConversations);
    assert(conversations);
    assert.equal(conversations.length, 2);
    assert(conversations.every((c) => c.status === "closed" && c.unread_count_for_assignee === 0));
    const { data: contacts, error: errorContacts } = await customerLocal
      .from("contacts")
      .select("phone_number,wa_lid")
      .eq("organization_id", orgA);
    assert.ifError(errorContacts);
    assert(contacts?.some((c) => c.phone_number === "+5511900000001"));
    assert(
      contacts?.some((c) => c.phone_number === "+5511900000002" && c.wa_lid === LID.split("@")[0]),
    );

    const { error: errorRepeat } = await customerLocal
      .from("importacoes_de_historico")
      .update({
        status: "rodando",
        cursor: { indiceConversa: 0, offsetMensagens: 0, desde: NOW - 86_400 },
      })
      .eq("id", importValue)
      .eq("organization_id", orgA);
    assert.ifError(errorRepeat);
    assert.equal(
      (await rodarUmaRodada(customerLocal, importValue, { conversas: 10, mensagens: 300, chamadas: 100 }))
        .status,
      "concluida",
    );
    assert.equal(await countLocal("messages", orgA), 2);
    const { error: errorPrepareFailure } = await customerLocal
      .from("importacoes_de_historico")
      .update({
        status: "rodando",
        cursor: { indiceConversa: 1, offsetMensagens: 0, desde: NOW - 86_400 },
      })
      .eq("id", importValue)
      .eq("organization_id", orgA);
    assert.ifError(errorPrepareFailure);
    failMessages = true;
    assert.equal((await rodarUmaRodada(customerLocal, importValue)).status, "erro");
    const failure = await read();
    assert.match(failure.erro, /waha_messages_500/);
    assert.equal(failure.cursor.indiceConversa, 1, "a falha HTTP preserva o último cursor firme");
    failMessages = false;
    const { error: errorResumeFailure } = await customerLocal
      .from("importacoes_de_historico")
      .update({ status: "rodando" })
      .eq("id", importValue)
      .eq("organization_id", orgA);
    assert.ifError(errorResumeFailure);
    assert.equal((await rodarUmaRodada(customerLocal, importValue)).status, "concluida");
    assert.equal((await read()).erro, null);
    assert.equal(await countLocal("messages", orgA), 2);
    assert.deepEqual(
      await readControlB(),
      controlB,
      "as linhas positivas da outra organização ficam intactas",
    );
    process.stdout.write(
      `${JSON.stringify({ modo: "processador_http_banco_reais", source_head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), baseline_sha256: createHash("sha256").update(readFileSync("supabase/baseline.sql")).digest("hex"), controle_23514: true, depois_do_aviso: afterOfNotice, final, mensagens_apos_repetir: 2, falha_http_500_e_retomada: true, outra_organizacao_com_sobreposicao_preservada: true, rls_medida: false, chamadas_http: calls.length, transporte: "acervo_sintetico", pareamento_real: false })}\n`,
    );
  } finally {
    try {
      if (db && created.length) {
        const { error } = await db
          .from("organizations")
          .delete()
          .in("id", created)
          .eq("legal_name", "Prova sintética 3519");
        assert.ifError(error);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
}

void main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Prova integrada recusada"}\n`);
  process.exitCode = 1;
});
