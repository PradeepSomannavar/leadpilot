import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ler = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const seam = ler("lib/agent-engine/edge/llm/run-model-call.ts");
const turno = ler("lib/agent-engine/agent/inbound-turn.ts");

describe("seam: finishReason chega nos dois ramos", () => {
  it("o tipo do seam EXIGE finishReason (tirar vira erro de tipo na hora)", () => {
    expect(seam).toMatch(
      /'text' \| 'usage' \| 'response' \| 'responseMessages' \| 'steps' \| 'toolCalls' \| 'finishReason'/,
    );
  });

  it("o ramo de assinatura captura streamed.finishReason no Promise.all e o repassa no resultado", () => {
    // Sem isto o campo FALTARIA no runtime só nesse ramo — a detecção cegaria
    // exatamente onde o resultado é montado à mão (lição da #2657).
    expect(seam).toMatch(/\[text, usage, response, steps, responseMessages, toolCalls, finishReason\] = await Promise\.all\(\[/);
    expect(seam).toMatch(/streamed\.finishReason,/);
    expect(seam).toMatch(/toolCalls,\s*\n\s*finishReason,\s*\n\s*\} satisfies ResultadoDoModeloDoSeam/);
  });
});

describe("turno: detecção, retry limitado e falha terminal visível", () => {
  it("detecta truncamento pelo finishReason === 'length' com log distinto", () => {
    expect(turno).toContain("const saidaTruncada = turn.result.finishReason === 'length';");
    expect(turno).toMatch(/runLog\.warn\('output_truncated — resposta do modelo cortada no teto de tokens'/);
  });

  it("a falha terminal exige truncamento SEM nenhuma mensagem despachada", () => {
    const i = turno.indexOf("output_truncated_recovered_failed");
    expect(i).toBeGreaterThan(-1);
    const bloco = turno.slice(i - 700, i);
    expect(bloco).toContain("saidaTruncada");
    expect(bloco).toContain("outcomes.length === 0");
    expect(bloco).toContain("seq === 0");
    expect(bloco).toContain("!vetoIrrevogavel");
  });

  it("isenta toda razão LEGÍTIMA de silêncio — só o trucamento sobra", () => {
    const i = turno.indexOf("output_truncated_recovered_failed");
    const bloco = turno.slice(i - 900, i);
    expect(bloco).toContain("!turnoDescartado");
    expect(bloco).toContain("!passouParaAEquipe");
    expect(bloco).toContain("!capDeEnvioAtingido()");
    // Só o veto IRREVOGÁVEL (opt-out, contato interno, LGPD) isenta: o veto de
    // ensino não entregou nada ao cliente (turno-mudo.ts, 2026-10-25).
    expect(bloco).toContain("!vetoIrrevogavel");
    // Preview nunca abre caso humano real.
    expect(bloco).toContain("!preview");
  });

  it("o desfecho terminal abre caso humano visível com causa própria", () => {
    // A condição única de escala vem logo acima do desfecho.
    expect(turno).toContain(
      "if (silencioSemRazaoLegitima && (saidaTruncada || correcaoTruncou || correcaoTentouEnviar || tetoNaCorrecao)) {",
    );
    const i = turno.indexOf("output_truncated_recovered_failed");
    // Até o marco seguinte, não um número de caracteres: cada causa nova traz o
    // próprio texto para a tela do time, e a janela fixa deixava `kind` de fora.
    const fim = turno.indexOf("ROTEIRO: a pergunta pendente", i);
    expect(fim).toBeGreaterThan(i);
    const bloco = turno.slice(i, fim);
    expect(bloco).toContain("openCase(");
    // `kind` vem de TIPOS_DE_CASO ('problema') — senão a tela do time mostra "Outro".
    expect(bloco).toContain("kind: 'problema'");
    // blocker/summary são exibidos ao time ("Por que a IA travou"/"O que o
    // cliente precisa") — português simples, sem código de máquina neles.
    expect(bloco).not.toContain("saida_truncada");
    expect(bloco).not.toContain("finish_reason=length");
    expect(bloco).toContain("source: 'guardrail_autofallback'");
    // Falha do openCase também fica visível (não engole o erro).
    expect(turno).toContain("`${desfechoTerminal} — openCase lançou`");
  });

  it("o retry é a UMA correção do turno mudo — não há segundo loop de recuperação", () => {
    // O único retry é o bloco existente do turno mudo (UMA correção). O bloco
    // terminal não re-tenta envio: só registra e abre caso.
    const i = turno.indexOf("output_truncated_recovered_failed");
    const bloco = turno.slice(i, i + 1600);
    expect(bloco).not.toContain("runModelCall");
    expect(bloco).not.toContain("runBeforeSend");
  });
});

describe("nunca parcial: o schema barra corpo/argumento cortado antes de executar", () => {
  it("send_message exige corpo não-vazio (min(1)) — tool arg cortado nem executa", async () => {
    const { AGENT_TOOL_DEFS } = await import("@/lib/agent-engine/agent/inbound-turn");
    const corpo = AGENT_TOOL_DEFS.send_message.inputSchema.safeParse({ body: "" });
    expect(corpo.success).toBe(false);
    const ok = AGENT_TOOL_DEFS.send_message.inputSchema.safeParse({ body: "oi" });
    expect(ok.success).toBe(true);
    // O import de inbound-turn é pesado (pg/AI SDK/supabase no grafo) — timeout
    // folgado porque o boot do arquivo sob carga concorrente passa de 15s.
  }, 120000);
});
