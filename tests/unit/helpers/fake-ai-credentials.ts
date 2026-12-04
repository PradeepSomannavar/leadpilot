export type Linha = Record<string, unknown>;

type Filter = { col: string; op: "eq" | "lt"; v: unknown };

export class FakeSupabase {
  linha: Linha | null = null;

  operacoes: Array<{ tipo: string; tabela: string; dados?: Record<string, unknown>; filtros: Filter[] }> = [];

  from(table: string) {
    return new Query(this, table, undefined);
  }
  fromComLinha(table: string, row: Linha) {
    this.linha = row;
    return new Query(this, table, undefined);
  }
}

class Query {
  private filtros: Filter[] = [];
  dados?: Record<string, unknown>;
  tipo = "select";
  constructor(
    private db: FakeSupabase,
    private tabela: string,
    date?: Record<string, unknown>,
  ) {
    this.dados = date;
  }

  select(cols?: string) {
    return this;
  }
  eq(col: string, v: unknown) {
    this.filtros.push({ col, op: "eq", v });
    return this;
  }
  lt(col: string, v: unknown) {
    this.filtros.push({ col, op: "lt", v });
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filtros.push({ col, op: "eq", v: vals });
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  update(date: Record<string, unknown>) {
    this.dados = date;
    this.tipo = "update";
    return this;
  }
  insert(date: Record<string, unknown>) {
    this.dados = date;
    this.tipo = "insert";
    return this;
  }
  delete() {
    this.tipo = "delete";
    return this;
  }

  private casa(row: Linha): boolean {
    return this.filtros.every((f) => {
      const value = row[f.col];
      if (f.op === "eq") {
        if (Array.isArray(f.v)) return f.v.includes(value);
        return value === f.v;
      }


      return String(value ?? "") < String(f.v);
    });
  }

  private async resolver(unique: boolean) {
    await Promise.resolve();
    const db = this.db;
    db.operacoes.push({ tipo: this.tipo, tabela: this.tabela, dados: this.dados, filtros: this.filtros });
    if (this.tipo === "insert") {
      db.linha = { id: "cred-1", ...this.dados };
      return { data: { id: db.linha.id }, error: null };
    }
    const current = db.linha;
    if (!current || !this.casa(current)) {

      return { data: null, error: null };
    }
    if (this.tipo === "delete") {
      db.linha = null;
      return { data: null, error: null };
    }
    if (this.tipo === "update") {
      db.linha = { ...current, ...this.dados };
      return { data: unique ? { ...db.linha } : { ...db.linha }, error: null };
    }
    return { data: { ...current }, error: null };
  }

  single() {
    return this.resolver(true);
  }
  maybeSingle() {
    return this.resolver(false);
  }
  then<A, B>(
    onfulfilled?: ((v: { data: unknown; error: null }) => A | Promise<A>) | null,
    onrejected?: ((e: unknown) => B | Promise<B>) | null,
  ): Promise<A | B> {
    return this.resolver(false).then(onfulfilled ?? undefined, onrejected ?? undefined);
  }
}
