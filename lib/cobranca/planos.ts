/** O LIMITE DO PLANO DERIVA DOS RECURSOS QUE O PLANO DECLARA (#4172, fatia 1). */
import { RECURSOS, RECURSOS_DO_PLANO, type RecursoDoPlano } from "./vocabulario";

/** A coluna de `cobranca_planos` que guarda o teto de algum recurso. */
export type ColunaDeRecurso = (typeof RECURSOS)[RecursoDoPlano]["coluna"];

/** O teto por recurso, como o plano o declara. `null` = sem limite. */
export type RecursosDoPlano = { readonly [R in RecursoDoPlano]: number | null };

/** O plano com os seus recursos declarados — o formato que o app consome. */
export interface PlanoDeclarado {
  readonly id: string;
  readonly nome: string;
  readonly recursos: RecursosDoPlano;
}

/** Recurso que o vocabulário não declara. Recusa, nunca default. */
export class RecursoForaDoVocabulario extends Error {
  constructor(readonly valor: unknown) {
    super(`recurso_do_plano_invalido:${String(valor)}`);
    this.name = "RecursoForaDoVocabulario";
  }
}

/**
 * `true` só para o que `RECURSOS` declara. `Object.hasOwn` (e não `in`) porque
 * `"toString"` e `"constructor"` também respondem a `RECURSOS[valor]` — um …
 */
export function ehRecursoDoPlano(valor: unknown): valor is RecursoDoPlano {
  return typeof valor === "string" && Object.hasOwn(RECURSOS, valor);
}

/** O recurso em runtime, ou a recusa explícita. Entrada de dado passa por aqui. */
export function recursoDoPlanoOuErro(valor: unknown): RecursoDoPlano {
  if (!ehRecursoDoPlano(valor)) throw new RecursoForaDoVocabulario(valor);
  return valor;
}

/** A DERIVAÇÃO: o teto do recurso vem da declaração do plano, não de um `switch`. */
export function limiteDoPlano(plano: PlanoDeclarado, recurso: RecursoDoPlano): number | null {
  return plano.recursos[recursoDoPlanoOuErro(recurso)];
}

/** Todos os tetos do plano, na ordem do vocabulário. */
export function recursosDoPlano(plano: PlanoDeclarado): RecursosDoPlano {
  const recursos = {} as Record<RecursoDoPlano, number | null>;
  for (const recurso of RECURSOS_DO_PLANO) recursos[recurso] = limiteDoPlano(plano, recurso);
  return recursos;
}

/**
 * Os tetos no formato "coluna → teto" que as telas e o painel JÁ consomem
 * (`max_assentos`, `max_canais`, `teto_ia_usd_cents`).
 */
export function limitesDaTela(plano: PlanoDeclarado): Record<ColunaDeRecurso, number | null> {
  const limites = {} as Record<ColunaDeRecurso, number | null>;
  for (const recurso of RECURSOS_DO_PLANO) limites[RECURSOS[recurso].coluna] = limiteDoPlano(plano, recurso);
  return limites;
}

/**
 * Lê a linha de `cobranca_planos` e DECLARA os recursos do plano. Toda coluna do
 * vocabulário tem de estar na linha (SELECT completo):
 */
export function declararPlano<L extends { readonly id: string; readonly nome: string }>(
  linha: L,
): PlanoDeclarado {
  const bruta = linha as unknown as Record<string, unknown>;
  const recursos = {} as Record<RecursoDoPlano, number | null>;
  for (const recurso of RECURSOS_DO_PLANO) {
    const { coluna, minimo } = RECURSOS[recurso];
    if (!Object.hasOwn(bruta, coluna)) {
      throw new Error(
        `plan ${linha.id}: the row didn't bring the column ${coluna} (feature ${recurso}) — a partial SELECT doesn't become 'no limit'`,
      );
    }
    const teto = bruta[coluna];
    if (teto === null) {
      recursos[recurso] = null;
      continue;
    }
    if (typeof teto !== "number" || !Number.isInteger(teto) || teto < minimo) {
      throw new Error(
        `plan ${linha.id}: ${coluna}=${JSON.stringify(teto)} isn't a valid cap for ${recurso} (integer >= ${minimo}, or null)`,
      );
    }
    recursos[recurso] = teto;
  }
  return { id: linha.id, nome: linha.nome, recursos };
}
