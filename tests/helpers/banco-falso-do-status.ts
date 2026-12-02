import type { SupabaseClient } from "@supabase/supabase-js";

export type Linha = Record<string, unknown>;
type Filter = [string, unknown];

export function bancoFalso(
  options: {
    sessao?: Linha | null;
    idem?: Map<string, Linha>;
    contatos?: Linha[];
    telefonesExtras?: Linha[];
    erroEmContatos?: { message: string };
    apagados?: string[];
    respostaDaMarca?: { data: unknown; error: { message: string } | null };
  } = {},
) {
  const same = options.idem ?? new Map<string, Linha>();
  const count = { escritasEmCanais: 0 };

  const home = (l: Linha, filters: Filter[]) => filters.every(([c, v]) => l[c] === v);
  const keyOf = (l: Linha) => `${String(l.endpoint)}|${String(l.key)}`;

  const selectionSame = () => {
    const filters: Filter[] = [];
    let insideOfWindow: Filter | null = null;
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return b;
      },
      gt: (c: string, v: unknown) => {
        insideOfWindow = [c, v];
        return b;
      },
      maybeSingle: async () => {
        const found = [...same.values()].find(
          (l) =>
            home(l, filters) &&
            (insideOfWindow === null ||
              String(l[insideOfWindow[0]]) > String(insideOfWindow[1])),
        );
        return { data: found ?? null, error: null };
      },
    };
    return b;
  };

  const insertionSame = (row: Linha) => {
    const write = async () => {
      if (same.has(keyOf(row))) {
        return { data: null, error: { code: "23505", message: "duplicate key value" } };
      }
      same.set(keyOf(row), { ...row, id: `idem-${same.size + 1}` });
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      maybeSingle: write,
      then: (r?: (v: unknown) => unknown) => write().then(r ?? ((v: unknown) => v)),
    };
    return b;
  };

  const updateSame = (patch: Linha) => {
    const filters: Filter[] = [];
    const apply = () => {
      const alvos = [...same.values()].filter((l) => home(l, filters));
      for (const target of alvos) Object.assign(target, patch);
      return alvos;
    };
    const b: Record<string, unknown> = {
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return b;
      },
      select: () => b,
      maybeSingle: async () => {
        const alvos = apply();
        return { data: alvos[0] ? { id: alvos[0].id } : null, error: null };
      },
      then: (r?: (v: unknown) => unknown) => {
        apply();
        return Promise.resolve({ data: null, error: null }).then(r ?? ((v: unknown) => v));
      },
    };
    return b;
  };

  const selectionSession = () => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      maybeSingle: async () => ({ data: options.sessao ?? null, error: null }),
    };
    return b;
  };

  const writeForbidden = () => {
    count.escritasEmCanais += 1;
    const result = { data: null, error: null };
    return {
      select: () => ({ maybeSingle: async () => result }),
      maybeSingle: async () => result,
      then: (r?: (v: unknown) => unknown) => Promise.resolve(result).then(r ?? ((v: unknown) => v)),
    };
  };

  const projetar = (row: Linha, columns: string): Linha => {
    const embed = /(\w+):\w+\(([^)]*)\)/.exec(columns);
    const names = (list: string) => list.split(",").map((c) => c.trim()).filter(Boolean);
    const saida: Linha = {};
    for (const column of names(columns.replace(embed?.[0] ?? "", ""))) saida[column] = row[column];
    if (embed) {
      const ficha = row[embed[1] as string] as Linha | null | undefined;
      saida[embed[1] as string] = ficha
        ? Object.fromEntries(names(embed[2] as string).map((c) => [c, ficha[c]]))
        : null;
    }
    return saida;
  };

  const readingOfContacts = (rows: Linha[], error: { message: string } | null) => (columns: string) => {
    let spellings: unknown[] = [];
    const b: Record<string, unknown> = {
      eq: () => b,
      in: (columnLocal: string, values: unknown[]) => {
        spellings = values;
        return b;
      },
      then: (r?: (v: unknown) => unknown) => {
        const date = rows.filter((l) => spellings.includes(l.phone_number)).map((l) => projetar(l, columns));
        return Promise.resolve(error ? { data: null, error: error } : { data: date, error: null }).then(
          r ?? ((v: unknown) => v),
        );
      },
    };
    return b;
  };

  const db = {
    rpc: async (functionValue: string, args: { p_org: string; p_telefone: string; p_lid: null }) => {
      if (functionValue !== "fn_titular_apagado_a_pedido") throw new Error(`rpc inesperada: ${functionValue}`);
      return (
        options.respostaDaMarca ?? {
          data: (options.apagados ?? []).includes(args.p_telefone),
          error: null,
        }
      );
    },
    from: (table: string) =>
      table === "contacts"
        ? { select: readingOfContacts(options.contatos ?? [], options.erroEmContatos ?? null) }
        : table === "contact_phones"
          ? { select: readingOfContacts(options.telefonesExtras ?? [], null) }
          : table === "idempotency_keys"
            ? {
                select: () => selectionSame(),
                insert: (row: Linha) => insertionSame(row),
                update: (patch: Linha) => updateSame(patch),
              }
            : {
                select: () => selectionSession(),
                insert: writeForbidden,
                update: writeForbidden,
              },
  };

  return { db: db as unknown as SupabaseClient, contagem: count, idem: same };
}
