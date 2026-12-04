import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync("hooks/realtime/useRealtimeChannel.ts", "utf8");

describe("the channel returns alone", () => {
  it("a failure SCHEDULES a new attempt — previously it only noted the status", () => {
    expect(SOURCE).toMatch(/CHANNEL_ERROR" \|\| s === "TIMED_OUT" \|\| s === "CLOSED"/);
    expect(SOURCE, "a falha não agenda retomada").toMatch(/retomada = setTimeout\(/);
  });

  it("with exponential recoil and CEILING — blast against dropped socket makes everything worse", () => {
    expect(SOURCE).toMatch(/Math\.min\(30_000, 1_000 \* 2 \*\* tentativas\)/);
  });

  it("Create a NEW channel with each attempt", () => {
    expect(SOURCE).toMatch(/const velho = active;\s*\n\s*active = null;\s*\n\s*if \(velho\) supabase\.removeChannel\(velho\);\s*\n\s*montar\(\);/);
    expect(SOURCE).toMatch(/supabase\.channel\(`\$\{channelName\}#\$\{tentativas\}`\)/);
  });

  it("when you return, FORCE a search — what happened doesn’t arrive alone", () => {


    expect(SOURCE).toMatch(/handler\(\{ tipo: "reassinado" \}\)/);
  });

  it("only strength when it COMES from a fall — the first signature is not sought for nothing", () => {
    expect(SOURCE).toMatch(/if \(tentativas > 0\) \{/);
  });

  it("discard the old channel that responds late", () => {
    expect(SOURCE).toMatch(/novo\.subscribe\(\(s\) => \{\s*\n\s*if \(cancelado \|\| active !== novo\) return;/);
  });

  it("the timer is canceled on exit — otherwise it restarts the closed screen channel", () => {
    expect(SOURCE).toMatch(/cancelado = true;\s*\n\s*if \(retomada\) clearTimeout\(retomada\);/);
  });
});

describe("the first join waits for shared authentication", () => {
  it("does not invent auth timeout or sign anon on failure", () => {
    expect(SOURCE).not.toMatch(/AUTH_TIMEOUT_MS/);
    expect(SOURCE).toMatch(/await prepareRealtimeAuthentication\(\)/);
    expect(SOURCE).toMatch(/if \(cancelado\) return;/);
  });
});

describe("the inbox safety net", () => {
  it("the conversation list has a network, and returns the loss signal", () => {
    const source = readFileSync("hooks/inbox/useConversationsRealtime.ts", "utf8");
    expect(source, "a lista ficou sem rede de segurança").toMatch(/useRefetchDeSeguranca</);
    expect(source, "o sinal de perda não sai do hook").toMatch(/return \{[^}]*\bseguranca\b[^}]*\}/);
  });

  it("open conversation too", () => {
    const source = readFileSync("hooks/inbox/useMessagesRealtime.ts", "utf8");
    expect(source, "a conversa aberta ficou sem rede de segurança").toMatch(/useRefetchDeSeguranca</);
    expect(source, "o sinal de perda não sai do hook").toMatch(/return \{[^}]*\bseguranca\b[^}]*\}/);
  });

  it("the status of the channel reaches the SCREEN — otherwise his death remains invisible", () => {
    const screen = readFileSync("components/inbox/InboxLayout.tsx", "utf8");
    expect(screen, "o inbox não publica o estado do canal").toMatch(
      /data-realtime-status=\{listQ\.realtimeStatus\}/,
    );
    expect(screen, "o inbox não publica a contagem de perdas").toMatch(
      /data-refetch-divergencias=\{listQ\.seguranca/,
    );
  });

  it("the network consumes the channel's delivery stamp — otherwise it only knows how to fail", () => {


    for (const f of ["hooks/inbox/useConversationsRealtime.ts", "hooks/inbox/useMessagesRealtime.ts"]) {
      const source = readFileSync(f, "utf8");
      expect(source, `${f} não passa ultimaEntrega para a rede`).toMatch(
        /const \{[^}]*\bultimaEntrega\b[^}]*\} = useRealtimeChannel\(/,
      );
    }
  });
});

describe("the second network: return to tab", () => {
  it("message hilo resyncs on focus", () => {
    const source = readFileSync("hooks/inbox/useMessagesRealtime.ts", "utf8");
    expect(source).toMatch(/refetchOnWindowFocus: true/);
  });

  it("the conversation list too", () => {
    const source = readFileSync("hooks/inbox/useConversationsRealtime.ts", "utf8");
    expect(source).toMatch(/refetchOnWindowFocus: true/);
  });

  it("useConversationsRealtime mounts ONCE in inbox tree — duplicate doubles refetch", () => {
    const layout = readFileSync("components/inbox/InboxLayout.tsx", "utf8");
    const list = readFileSync("components/inbox/ConversationList.tsx", "utf8");
    expect(layout.match(/useConversationsRealtime\(/g)?.length).toBe(1);
    expect(list).not.toMatch(/useConversationsRealtime\(/);
    expect(list).toMatch(/listQuery/);
  });

  it("and the GLOBAL default remains off — this is an exception, not a key change", () => {


    const source = readFileSync("lib/query/client.ts", "utf8");
    expect(source).toMatch(/refetchOnWindowFocus: false/);
  });
});
