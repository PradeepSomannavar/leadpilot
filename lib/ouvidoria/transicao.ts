/** OUVIDORIA — A TRANSIÇÃO DE STATUS (#3611, fatia 3). */
import { STATUS_DA_OUVIDORIA, type StatusDaOuvidoria } from "./registro";

/**
 * A ordem das etapas. O número NÃO é exibido em lugar nenhum — ele existe para a
 * régua ser uma comparação só, e não uma tabela de pares que envelhece quando …
 */
export const ORDEM_DO_STATUS: Record<StatusDaOuvidoria, number> = {
  recebida: 0,
  em_analise: 1,
  concluida: 2,
};

/** O piso do motivo de reabertura, em caracteres (depois do `trim`). */
export const MOTIVO_MINIMO = 10;

/** O teto do motivo, o mesmo tamanho de um comentário curto de operação. */
export const MOTIVO_MAXIMO = 500;

export type RecusaDaTransicao =
  | "status_invalido"
  | "mesmo_status"
  | "salto_de_etapa"
  | "motivo_obrigatorio"
  | "motivo_longo_demais";

export type ConferenciaDaTransicao =
  | {
      ok: true;
      de: StatusDaOuvidoria;
      para: StatusDaOuvidoria;
      /** O motivo já normalizado (`trim`), ou `null` quando não é reabertura. */
      motivo: string | null;
      /** `true` quando o movimento é para trás — a trilha registra o porquê. */
      reabertura: boolean;
    }
  | { ok: false; erro: RecusaDaTransicao };

/** O status pedido é um dos três do CHECK? */
export function ehStatusDaOuvidoria(v: unknown): v is StatusDaOuvidoria {
  return STATUS_DA_OUVIDORIA.some((s) => s === v);
}

/** As transições que a TELA oferece a partir de `de` — e só elas. */
export function proximosStatus(
  de: StatusDaOuvidoria,
): Array<{ para: StatusDaOuvidoria; reabertura: boolean }> {
  const degrau = ORDEM_DO_STATUS[de];
  const adiante = STATUS_DA_OUVIDORIA
    .filter((s) => ORDEM_DO_STATUS[s] === degrau + 1)
    .map((para) => ({ para, reabertura: false }));
  const atras = STATUS_DA_OUVIDORIA
    .filter((s) => ORDEM_DO_STATUS[s] < degrau)
    .sort((a, b) => ORDEM_DO_STATUS[b] - ORDEM_DO_STATUS[a])
    .map((para) => ({ para, reabertura: true }));
  return [...adiante, ...atras];
}

/**
 * Confere a transição. `pedido` e `motivo` chegam crus (é o que o servidor
 * recebe de uma Server Action), e a validação que vale é esta.
 */
export function conferirTransicao(
  de: StatusDaOuvidoria,
  pedido: unknown,
  motivoBruto: unknown,
): ConferenciaDaTransicao {
  if (!ehStatusDaOuvidoria(pedido)) return { ok: false, erro: "status_invalido" };
  if (pedido === de) return { ok: false, erro: "mesmo_status" };

  const motivo = typeof motivoBruto === "string" ? motivoBruto.trim() : "";

  // Para trás: reabertura, e o motivo é o controle da issue.
  if (ORDEM_DO_STATUS[pedido] < ORDEM_DO_STATUS[de]) {
    if (motivo.length < MOTIVO_MINIMO) return { ok: false, erro: "motivo_obrigatorio" };
    if (motivo.length > MOTIVO_MAXIMO) return { ok: false, erro: "motivo_longo_demais" };
    return { ok: true, de, para: pedido, motivo, reabertura: true };
  }

  // Para frente: só o degrau seguinte (ver regra 1 no cabeçalho).
  if (ORDEM_DO_STATUS[pedido] > ORDEM_DO_STATUS[de] + 1) {
    return { ok: false, erro: "salto_de_etapa" };
  }

  // Avançar não pede motivo: o motivo de reabertura é sobre DESFAZER um
  // encerramento.
  return { ok: true, de, para: pedido, motivo: null, reabertura: false };
}
