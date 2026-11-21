import { describe, expect, it } from "vitest";

import { desfechoDoEnvio } from "@/lib/automation/desfecho-do-envio";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";

describe("desfechoDoEnvio — o run conta o que aconteceu com a mensagem", () => {
  it("mensagem enviada vira sucesso", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "sent" });
    expect(d.status).toBe("success");
  });

  it.each(["delivered", "read"])("mensagem %s também é sucesso (o adapter já confirmou)", (s) => {
    expect(desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: s }).status).toBe("success");
  });

  it("O DEFEITO: mensagem em falha NÃO vira sucesso", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "waha_error",
      error_message: "fetch failed",
    });
    expect(d.status).toBe("failed");
  });

  it("a falha chega com frase de gente, não com o código do adapter", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "waha_error",
      error_message: "fetch failed",
    });
    // Quem lê a aba Atividade é quem montou a automação, não quem escreveu o adapter.
    expect(d.error).toContain("We couldn't reach the WhatsApp service.");
    expect(d.error).not.toBe("fetch failed");
  });

  it("erro SEM tradução conhecida ainda diz alguma coisa — nunca fica mudo", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "failed",
      error_code: "codigo_que_ninguem_mapeou",
      error_message: "explosão inesperada",
    });
    expect(d.status).toBe("failed");
    expect(d.error).toBe("explosão inesperada");
  });

  it("mensagem na fila vira ADIADO, não falha — ela ainda pode sair", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", {
      id: "m1",
      status: "queued",
      metadata: { queued_reason: "channel_session_not_working" },
    });
    // `failed` faria quem lê desistir de uma mensagem que o watchdog resgata
    // quando o número reconectar.
    expect(d.status).toBe("postponed");
    expect(String(d.detail?.explicacao)).toContain("The chosen number isn't connected right now.");
  });

  it("fila SEM motivo declarado ainda explica a espera", () => {
    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "queued" });
    expect(d.status).toBe("postponed");
    expect(d.detail?.reason).toBe("aguardando_o_canal");
    expect(String(d.detail?.explicacao)).not.toBe("");
  });

  it("estado DESCONHECIDO falha aberto na informação — nunca vira sucesso por omissão", () => {
    // Um status novo em `messages` (hoje inexistente) não pode ser lido como
    // "deu certo" só porque não é `failed`.
    const d = desfechoDoEnvio("send_whatsapp_message", { id: "m1", status: "status_do_futuro" });
    expect(d.status).toBe("failed");
  });

  it("o id da mensagem viaja no detalhe em todos os desfechos", () => {
    for (const status of ["sent", "failed", "queued", "status_do_futuro"]) {
      const d = desfechoDoEnvio("x", { id: "m-abc", status });
      expect(d.detail?.message_id).toBe("m-abc");
    }
  });

  it("o tipo da ação é preservado — a tela rotula por ele", () => {
    expect(desfechoDoEnvio("send_ai_message", { id: "m1", status: "sent" }).type).toBe(
      "send_ai_message",
    );
  });

  it("a tradução devolve null para código desconhecido — quem chama decide o texto de reserva", () => {
    // Uma frase genérica inventada no lugar do `null` apagaria a mensagem
    // original do provedor, que às vezes é a única pista real.
    expect(fraseDaFalhaDeCanal("nao_existe")).toBeNull();
    expect(fraseDaFalhaDeCanal(null)).toBeNull();
    expect(fraseDaFalhaDeCanal("channel_archived")).toContain("This number was removed from the Connections Center.");
  });
});

describe("as duas ações de envio usam o MESMO tradutor", () => {
  it("nenhuma ação de automação deriva o desfecho de conta própria", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");

    const dir = join(process.cwd(), "lib", "automation", "actions");
    const acoes = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

    // Guarda de vacuidade: se a varredura parar de achar arquivos, ela não
    // estaria provando nada.
    expect(acoes.length).toBeGreaterThan(3);

    const culpadas: string[] = [];
    for (const arquivo of acoes) {
      const src = readFileSync(join(dir, arquivo), "utf8");
      if (/\bsendMessageHandler\s*\(/.test(src) && !/\breportarEnvio\s*\(/.test(src)) {
        culpadas.push(arquivo);
      }
    }
    expect(culpadas).toEqual([]);
  });
});

describe("o agregador do run também diz a verdade", () => {
  /** Espelha a regra do motor. Mantida em sincronia pelo caso final deste bloco. */
  function statusDoRun(statuses: string[]): string {
    const failed = statuses.filter((s) => s === "failed").length;
    const adiados = statuses.filter((s) => s === "postponed").length;
    return failed > 0
      ? failed === statuses.length
        ? "failed"
        : "partial"
      : adiados > 0
        ? "adiado"
        : "success";
  }

  it("O DEFEITO: uma ação adiada NÃO vira run de sucesso", () => {
    expect(statusDoRun(["postponed"])).toBe("adiado");
  });

  it("sucesso + adiada = adiado — algo ainda não chegou ao cliente", () => {
    // "success" mentiria (nem tudo chegou) e "partial" mentiria ao contrário
    // (nada falhou). O honesto é dizer que ainda há coisa a caminho.
    expect(statusDoRun(["success", "postponed"])).toBe("adiado");
  });

  it("falha VENCE adiamento — quem lê precisa saber que algo quebrou", () => {
    expect(statusDoRun(["failed", "postponed"])).toBe("partial");
  });

  it("tudo falhou continua sendo failed", () => {
    expect(statusDoRun(["failed", "failed"])).toBe("failed");
  });

  it("tudo funcionou continua sendo success", () => {
    expect(statusDoRun(["success", "success"])).toBe("success");
  });

  it("pular não é adiar: uma ação `skipped` não segura o run em adiado", () => {
    expect(statusDoRun(["success", "skipped"])).toBe("success");
  });

  it("a regra do motor e a deste teste são a MESMA — senão a rede vigia outra coisa", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fonte = readFileSync(join(process.cwd(), "lib", "automation", "engine.ts"), "utf8");

    // Não compara texto formatado (o prettier reescreveria e daria falso
    // vermelho): compara os PEDAÇOS que carregam a decisão.
    expect(fonte).toContain('results.filter((r) => r.status === "postponed")');
    expect(fonte).toContain('adiados > 0');
    // E o que NÃO pode voltar: o ternário antigo, que ignorava o adiamento.
    expect(fonte).not.toContain('const status = failed === 0 ? "success"');
  });

  it("o SEGUNDO agregador — o do reenvio manual — só pode usar o ternário antigo enquanto nada que ele executa souber adiar", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const rota = readFileSync(
      join(process.cwd(), "app", "api", "v1", "automation-rules", "runs", "[runId]", "resend", "route.ts"),
      "utf8",
    );

    const usaTernarioAntigo = rota.includes('const status = failed === 0 ? "success"');
    if (!usaTernarioAntigo) return; // já trata adiamento — nada a cobrar.

    // Então TODO tipo de ação que a rota executa tem de ser incapaz de adiar.
    const tipos = [...rota.matchAll(/action\.type === "([a-z_]+)"/g)]
      .map((m) => m[1])
      .filter((x): x is string => typeof x === "string");
    expect(tipos.length).toBeGreaterThan(0); // o filtro sumiu = a premissa caiu

    const ARQUIVO_DA_ACAO: Record<string, string> = {
      call_webhook: "call-webhook.ts",
      send_whatsapp_message: "send-whatsapp.ts",
      send_ai_message: "send-ai-message.ts",
    };
    for (const tipo of tipos) {
      const arquivo = ARQUIVO_DA_ACAO[tipo];
      if (arquivo === undefined) {
        throw new Error(`a rota executa "${tipo}", que este teste não mapeia — acrescente-o a ARQUIVO_DA_ACAO`);
      }
      const fonteDaAcao = readFileSync(join(process.cwd(), "lib", "automation", "actions", arquivo), "utf8");
      expect(
        fonteDaAcao.includes("postponeUntil"),
        `"${tipo}" sabe adiar, e o reenvio ainda decide com \`failed === 0\` — ele vai gravar "Sucesso" para mensagem que não chegou`,
      ).toBe(false);
    }
  });
});
