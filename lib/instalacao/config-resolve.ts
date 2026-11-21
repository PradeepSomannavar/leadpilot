/** Quem vence entre o BANCO e o `.env`, e quando o `.env` promove. */

/** O que o banco tem a dizer sobre uma chave, já em claro. */
export type EstadoDaLinha = {
  readonly valor: string | null;
  /**
   * `true` = o valor entrou por semeadura automática do `.env` e pode ser
   * re-semeado.
   */
  readonly semeadoDoEnv: boolean;
} | null;

export type Fonte = "banco" | "ambiente" | "ausente";

export interface ValorResolvido {
  readonly valor: string | null;
  readonly fonte: Fonte;
}

/**
 * Texto que vale como valor. Espaço em branco não conta: o `.env` de uma VPS
 * real tem `CHAVE=` sobrando de pergunta pulada na entrevista do instalador, e …
 */
function texto(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t.length > 0 ? t : null;
}

export function resolver(linha: EstadoDaLinha, doAmbiente: string | null): ValorResolvido {
  if (linha) return { valor: texto(linha.valor), fonte: "banco" };
  const doEnv = texto(doAmbiente);
  return doEnv === null ? { valor: null, fonte: "ausente" } : { valor: doEnv, fonte: "ambiente" };
}

export type Semeadura = "inserir" | "atualizar" | "nao";

/**
 * `semeadoDoEnv` NÃO é enfeite de proveniência — é o que impede a semeadura de
 * desfazer uma escolha humana.
 */
export function precisaSemear(linha: EstadoDaLinha, doAmbiente: string | null): Semeadura {
  const doEnv = texto(doAmbiente);
  if (doEnv === null) return "nao";
  if (!linha) return "inserir";
  if (!linha.semeadoDoEnv) return "nao";
  return texto(linha.valor) === doEnv ? "nao" : "atualizar";
}
