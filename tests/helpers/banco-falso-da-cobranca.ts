export interface Passo {
  metodo: string;
  args: unknown[];
}
export interface Cadeia {
  tabela: string;
  passos: Passo[];
}
export interface Resposta {
  data?: unknown;
  error?: { code?: string; message: string } | null;
  count?: number | null;
}

const ENCADEIAM = ["select", "insert", "update", "delete", "upsert", "eq", "neq", "is", "in", "or", "not", "gte", "lte", "order", "limit", "range"] as const;
const WRITES = new Set(["insert", "update", "delete", "upsert"]);
const FILTERS = new Set(["eq", "neq", "is", "in", "or", "not"]);

export function bancoFalso(
  responder: (chain: Cadeia) => Resposta = () => ({}),
  responderRpc: (name: string, args: Record<string, unknown>, chain: Cadeia) => Resposta = () => ({}),
) {
  const cadeias: Cadeia[] = [];
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const resolves = (chain: Cadeia) =>
    Promise.resolve({ data: null, error: null, count: null, ...responder(chain) });

  const customer = {
    from(table: string) {
      const chain: Cadeia = { tabela: table, passos: [] };
      cadeias.push(chain);
      const builder: Record<string, unknown> = {};
      for (const metodo of ENCADEIAM) {
        builder[metodo] = (...args: unknown[]) => {
          chain.passos.push({ metodo, args });
          return builder;
        };
      }
      for (const end of ["maybeSingle", "single"]) {
        builder[end] = () => {
          chain.passos.push({ metodo: end, args: [] });
          return resolves(chain);
        };
      }
      builder.then = (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
        resolves(chain).then(ok, error);
      return builder;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ nome: name, args });
      const chain: Cadeia = { tabela: name, passos: [] };
      const builder: Record<string, unknown> = {};
      for (const metodo of ENCADEIAM) {
        builder[metodo] = (...values: unknown[]) => {
          chain.passos.push({ metodo, args: values });
          return builder;
        };
      }
      builder.then = (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null, ...responderRpc(name, args, chain) }).then(ok, error);
      return builder;
    },
  };
  return { cliente: customer, cadeias, rpcs };
}
export type BancoFalso = ReturnType<typeof bancoFalso>;

export function operacao(chain: Cadeia): string {
  return chain.passos.find((p) => WRITES.has(p.metodo))?.metodo ?? "select";
}
export function argumentos(chain: Cadeia, metodo: string): unknown[] | undefined {
  return chain.passos.find((p) => p.metodo === metodo)?.args;
}
export function valorDoFiltro(chain: Cadeia, metodo: string, column: string): unknown {
  return chain.passos.find((p) => p.metodo === metodo && p.args[0] === column)?.args[1];
}
export function filtros(chain: Cadeia): unknown[][] {
  return chain.passos.filter((p) => FILTERS.has(p.metodo)).map((p) => [p.metodo, ...p.args]);
}
