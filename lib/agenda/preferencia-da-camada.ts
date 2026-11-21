/**
 * A ESCOLHA DA CAMADA "DATAS DOS NEGÓCIOS" — leitura, padrão e régua de escrita
 * (#4436, item 1).
 */
import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";

/** Onde a escolha mora no `raw_user_meta_data` da pessoa. */
export const CHAVE_DA_CAMADA = "camada_datas_dos_negocios";

export interface EscolhaDaCamada {
  /** A camada aparece na Agenda. */
  ligada: boolean;
  /** O funil das datas, ou `null` quando a lista que o servidor resolveu decide. */
  funilId: string | null;
  /** A chave do campo de data principal. */
  campo: string | null;
  /** A chave do segundo campo de data (o retorno), quando houver. */
  campoFim: string | null;
}

/** O padrão do produto: desligada, sem funil e sem campo. */
export function escolhaPadraoDaCamada(): EscolhaDaCamada {
  return { ligada: false, funilId: null, campo: null, campoFim: null };
}

/**
 * Uma string utilizável, ou `null`: o metadata é `unknown` até prova em
 * contrário.
 */
function textoOuNulo(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo ? limpo : null;
}

/**
 * Lê a escolha gravada, com tolerância total, contra os funis que a pessoa
 * PODE escolher hoje.
 */
export function lerEscolhaDaCamada(metadata: unknown, funis: FunilComDatas[]): EscolhaDaCamada {
  const padrao = escolhaPadraoDaCamada();
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return padrao;

  const cru = (metadata as Record<string, unknown>)[CHAVE_DA_CAMADA];
  if (typeof cru !== "object" || cru === null || Array.isArray(cru)) return padrao;
  const gravada = cru as Record<string, unknown>;

  // `ligada` é a INTENÇÃO, e sobrevive ao resto: ver o cabeçalho.
  const ligada = typeof gravada.ligada === "boolean" ? gravada.ligada : padrao.ligada;

  const funilIdGravado = textoOuNulo(gravada.funilId);
  const funil = funilIdGravado ? (funis.find((f) => f.id === funilIdGravado) ?? null) : null;
  if (!funil) return { ligada, funilId: null, campo: null, campoFim: null };

  const campoGravado = textoOuNulo(gravada.campo);
  const campo =
    campoGravado && funil.campos.some((c) => c.key === campoGravado) ? campoGravado : null;

  const campoFimGravado = textoOuNulo(gravada.campoFim);
  const campoFim =
    campo &&
    campoFimGravado &&
    // O "segundo campo" é o OUTRO campo: igual ao primeiro não é segundo, e a
    // consulta o descartaria em silêncio.
    campoFimGravado !== campo &&
    funil.campos.some((c) => c.key === campoFimGravado)
      ? campoFimGravado
      : null;

  return { ligada, funilId: funil.id, campo, campoFim };
}
