export interface Step {
  metodo: string;
  args: unknown[];
}
export interface Chain {
  tabela: string;
  passos: Step[];
}
export interface Answer {
  data?: unknown;
  error?: { code?: string; message: string } | null;
  count?: number | null;
}

const ENCADEIAM = ["select", "insert", "update", "delete", "upsert", "eq", "neq", "is", "in", "or", "not", "gte", "lte", "order", "limit", "range"] as const;
const WRITES = new Set(["insert", "update", "delete", "upsert"]);
const FILTERS = new Set(["eq", "neq", "is", "in", "or", "not"]);

export function fakeDb(
  responder: (chain: Chain) => Answer = () => ({}),
  responderRpc: (name: string, args: Record<string, unknown>, chain: Chain) => Answer = () => ({}),
) {
  const cadeias: Chain[] = [];
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const resolves = (chain: Chain) =>
    Promise.resolve({ data: null, error: null, count: null, ...responder(chain) });

  const customer = {
    from(table: string) {
      const chain: Chain = { tabela: table, passos: [] };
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
      const chain: Chain = { tabela: name, passos: [] };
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
export type FakeDb = ReturnType<typeof fakeDb>;

export function operation(chain: Chain): string {
  return chain.passos.find((p) => WRITES.has(p.metodo))?.metodo ?? "select";
}
export function args(chain: Chain, metodo: string): unknown[] | undefined {
  return chain.passos.find((p) => p.metodo === metodo)?.args;
}
export function filterValue(chain: Chain, metodo: string, column: string): unknown {
  return chain.passos.find((p) => p.metodo === metodo && p.args[0] === column)?.args[1];
}
export function filters(chain: Chain): unknown[][] {
  return chain.passos.filter((p) => FILTERS.has(p.metodo)).map((p) => [p.metodo, ...p.args]);
}
