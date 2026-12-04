import { randomUUID } from "node:crypto";

export type OperacaoDaCadeia = "select" | "insert" | "update" | "upsert" | "delete";

export type CadeiaRegistrada = {
  tabela: string;
  operacao: OperacaoDaCadeia;
  filtros: Array<[coluna: string, valor: unknown]>;
  payload?: unknown;
};

export type RpcRegistrada = { nome: string; args: Record<string, unknown> };

export type ArquivoRegistrado = { bucket: string; caminho: string; operacao: string };

export type OpcoesDoFalso = {
  orgDona: string;
  linhas?: Record<string, Record<string, unknown>[]>;

  rpc?: Record<string, unknown>;

  tabelasSemOrganizacao?: readonly string[];
};

type Row = Record<string, unknown>;
type Condition = (row: Row) => boolean;
type Result = { data: unknown; error: unknown; count: number | null; status: number };

type Context = {
  linhas: Record<string, Row[]>;
  semOrganizacao: ReadonlySet<string>;
  cadeias: CadeiaRegistrada[];
  rpcs: RpcRegistrada[];
  uploads: ArquivoRegistrado[];
  rpc: Record<string, unknown>;
};

const ERROR_OF_ONE_ROW = {
  code: "PGRST116",
  message: "a consulta não devolveu exatamente uma linha (cliente falso)",
};

const KEYS_OF_INSPECTION = new Set([
  "then",
  "toJSON",
  "asymmetricMatch",
  "$$typeof",
  "nodeType",
  "tagName",
  "constructor",
  "inspect",
  "@@__IMMUTABLE_ITERABLE__@@",
  "@@__IMMUTABLE_RECORD__@@",
  "_isMockFunction",
]);


function blindar<T extends object>(target: T, where: string): T {
  return new Proxy(target, {
    get(obj, prop, receptor) {
      if (typeof prop === "symbol" || prop in obj) return Reflect.get(obj, prop, receptor);
      if (KEYS_OF_INSPECTION.has(prop)) return undefined;
      return () => {
        throw new Error(`método ${prop} não suportado pelo cliente falso (${where})`);
      };
    },
  });
}

function igual(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b);
}

function compare(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

class Chain {
  private readonly condicoes: Condition[] = [];
  private operacao: OperacaoDaCadeia | null = null;
  private payload: unknown = undefined;
  private devolveLinhas = false;
  private contagem: { head: boolean } | null = null;
  private modo: "lista" | "single" | "maybeSingle" = "lista";
  private limite: number | null = null;
  private intervalo: [number, number] | null = null;
  private filtraOrganizacao = false;
  private resultado: Promise<Result> | null = null;

  constructor(
    private readonly ctx: Context,
    private readonly tabela: string,
    private readonly registro: CadeiaRegistrada,
  ) {}

  private definir(operation: OperacaoDaCadeia, payload?: unknown): this {
    if (this.operacao === null) {
      this.operacao = operation;
      this.registro.operacao = operation;
      if (payload !== undefined) {
        this.payload = payload;
        this.registro.payload = payload;
      }
    } else {
      this.devolveLinhas = true;
    }
    return this;
  }

  select(columns?: string, options?: { count?: string; head?: boolean }): this {
    if (options?.count) this.contagem = { head: options.head === true };
    return this.definir("select");
  }
  insert(payload: unknown, optionsLocal?: unknown): this {
    return this.definir("insert", payload);
  }
  upsert(payload: unknown, optionsLocal?: unknown): this {
    return this.definir("upsert", payload);
  }
  update(payload: unknown, optionsLocal?: unknown): this {
    return this.definir("update", payload);
  }
  delete(optionsLocal?: unknown): this {
    return this.definir("delete");
  }

  private filtrar(column: string, value: unknown, condition: Condition | null): this {
    this.registro.filtros.push([column, value]);
    if (condition) this.condicoes.push(condition);
    return this;
  }

  eq(column: string, value: unknown): this {
    if (column === "organization_id" || (this.tabela === "organizations" && column === "id")) {
      this.filtraOrganizacao = true;
    }
    return this.filtrar(column, value, (l) => igual(l[column], value));
  }
  neq(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) => !igual(l[column], value));
  }
  in(column: string, values: readonly unknown[]): this {
    return this.filtrar(column, values, (l) => values.some((v) => igual(l[column], v)));
  }
  is(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) =>
      value === null ? l[column] === null || l[column] === undefined : l[column] === value,
    );
  }
  match(values: Record<string, unknown>): this {
    for (const [column, value] of Object.entries(values)) this.eq(column, value);
    return this;
  }
  gt(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) => (compare(l[column], value) ?? 0) > 0 && l[column] != null);
  }
  gte(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) => l[column] != null && (compare(l[column], value) ?? -1) >= 0);
  }
  lt(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) => l[column] != null && (compare(l[column], value) ?? 0) < 0);
  }
  lte(column: string, value: unknown): this {
    return this.filtrar(column, value, (l) => l[column] != null && (compare(l[column], value) ?? 1) <= 0);
  }



  like(column: string, value: unknown): this {
    return this.filtrar(column, value, null);
  }
  ilike(column: string, value: unknown): this {
    return this.filtrar(column, value, null);
  }
  contains(column: string, value: unknown): this {
    return this.filtrar(column, value, null);
  }
  containedBy(column: string, value: unknown): this {
    return this.filtrar(column, value, null);
  }
  overlaps(column: string, value: unknown): this {
    return this.filtrar(column, value, null);
  }
  textSearch(column: string, value: unknown, optionsLocal?: unknown): this {
    return this.filtrar(column, value, null);
  }
  filter(column: string, operador: string, value: unknown): this {
    return this.filtrar(column, `${operador}.${String(value)}`, null);
  }
  not(column: string, operador: string, value: unknown): this {
    return this.filtrar(column, { not: [operador, value] }, null);
  }
  or(expression: string, optionsLocal?: unknown): this {
    return this.filtrar("or", expression, null);
  }

  order(columnLocal?: string, optionsLocal?: unknown): this {
    return this;
  }
  returns(): this {
    return this;
  }
  overrideTypes(): this {
    return this;
  }
  abortSignal(sign?: unknown): this {
    return this;
  }
  throwOnError(): this {
    return this;
  }
  limit(n: number, optionsLocal?: unknown): this {
    this.limite = n;
    return this;
  }
  range(ofValue: number, until: number, optionsLocal?: unknown): this {
    this.intervalo = [ofValue, until];
    return this;
  }
  single(): this {
    this.modo = "single";
    return this;
  }
  maybeSingle(): this {
    this.modo = "maybeSingle";
    return this;
  }

  then<A = Result, B = never>(
    toFulfill?: ((value: Result) => A | PromiseLike<A>) | null,
    toFail?: ((motivo: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.resultado ??= Promise.resolve().then(() => this.executar());
    return this.resultado.then(toFulfill, toFail);
  }

  private tabelaViva(): Row[] {
    return (this.ctx.linhas[this.tabela] ??= []);
  }


  private alcancadas(): Row[] {
    if (!this.ctx.semOrganizacao.has(this.tabela) && !this.filtraOrganizacao) return [];
    return this.tabelaViva().filter((l) => this.condicoes.every((c) => c(l)));
  }

  private gravar(replace: boolean): Row[] {
    const payloads = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
    const live = this.tabelaViva();
    return payloads.map((p) => {
      const existing = replace && p.id != null ? live.find((l) => igual(l.id, p.id)) : undefined;
      if (existing) return Object.assign(existing, p);
      const row: Row = { ...p, id: p.id ?? randomUUID(), created_at: p.created_at ?? new Date().toISOString() };
      live.push(row);
      return row;
    });
  }

  private executar(): Result {
    let rows: Row[] = [];
    let total = 0;
    switch (this.operacao ?? "select") {
      case "select": {
        rows = this.alcancadas();
        total = rows.length;
        if (this.intervalo) rows = rows.slice(this.intervalo[0], this.intervalo[1] + 1);
        if (this.limite !== null) rows = rows.slice(0, this.limite);
        if (this.contagem?.head) return { data: null, error: null, count: total, status: 200 };
        this.devolveLinhas = true;
        break;
      }
      case "insert":
        rows = this.gravar(false);
        break;
      case "upsert":
        rows = this.gravar(true);
        break;
      case "update":
        rows = this.alcancadas().map((l) => Object.assign(l, this.payload as Row));
        break;
      case "delete": {
        rows = this.alcancadas();
        const live = this.tabelaViva();
        for (const l of rows) live.splice(live.indexOf(l), 1);
        break;
      }
    }
    if (this.operacao !== "select" && this.operacao !== null) total = rows.length;
    const copias = rows.map((l) => ({ ...l }));
    const count = this.contagem ? total : null;
    if (this.modo === "lista") {
      return { data: this.devolveLinhas ? copias : null, error: null, count, status: 200 };
    }
    if (copias.length === 1) return { data: copias[0], error: null, count, status: 200 };
    if (copias.length === 0 && this.modo === "maybeSingle") return { data: null, error: null, count, status: 200 };
    return { data: null, error: ERROR_OF_ONE_ROW, count, status: 406 };
  }
}

class CallRpc {
  private resultado: Promise<Result> | null = null;
  constructor(
    private readonly ctx: Context,
    private readonly nome: string,
    private readonly args: Record<string, unknown>,
  ) {}

  select(): this {
    return this;
  }
  eq(): this {
    return this;
  }
  order(): this {
    return this;
  }
  limit(): this {
    return this;
  }
  returns(): this {
    return this;
  }
  overrideTypes(): this {
    return this;
  }
  abortSignal(): this {
    return this;
  }
  throwOnError(): this {
    return this;
  }
  single(): this {
    return this;
  }
  maybeSingle(): this {
    return this;
  }

  then<A = Result, B = never>(
    toFulfill?: ((value: Result) => A | PromiseLike<A>) | null,
    toFail?: ((motivo: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.resultado ??= Promise.resolve().then(() => {
      const value = this.ctx.rpc[this.nome];
      if (typeof value === "function") {
        const r = (value as (args: Record<string, unknown>) => { data?: unknown; error?: unknown })(this.args);
        return { data: r?.data ?? null, error: r?.error ?? null, count: null, status: r?.error ? 400 : 200 };
      }
      return { data: value ?? null, error: null, count: null, status: 200 };
    });
    return this.resultado.then(toFulfill, toFail);
  }
}

function bucketLocal(ctx: Context, bucket: string) {
  const record = (pathLocal: string, operation: string) =>
    ctx.uploads.push({ bucket, caminho: pathLocal, operacao: operation });
  const url = (pathLocal: string) => `https://falso.local/${bucket}/${pathLocal}`;
  return blindar(
    {
      async upload(pathLocal: string, body?: unknown, optionsLocal?: unknown) {
        record(pathLocal, "upload");
        return { data: { path: pathLocal, id: randomUUID(), fullPath: `${bucket}/${pathLocal}` }, error: null };
      },
      async download(pathLocal: string, optionsLocal?: unknown) {
        record(pathLocal, "download");
        return { data: new Blob([new Uint8Array([1, 2, 3])]), error: null };
      },
      async remove(paths: string[]) {
        for (const c of paths) record(c, "remove");
        return { data: paths.map((name) => ({ name })), error: null };
      },
      async createSignedUrl(pathLocal: string, seconds?: number, optionsLocal?: unknown) {
        record(pathLocal, "createSignedUrl");
        return { data: { signedUrl: url(pathLocal) }, error: null };
      },
      async createSignedUrls(paths: string[], seconds?: number, optionsLocal?: unknown) {
        for (const c of paths) record(c, "createSignedUrls");
        return { data: paths.map((path) => ({ path, signedUrl: url(path), error: null })), error: null };
      },
      async createSignedUploadUrl(pathLocal: string, optionsLocal?: unknown) {
        record(pathLocal, "createSignedUploadUrl");
        return { data: { signedUrl: url(pathLocal), token: "falso", path: pathLocal }, error: null };
      },
      getPublicUrl(pathLocal: string, optionsLocal?: unknown) {
        record(pathLocal, "getPublicUrl");
        return { data: { publicUrl: url(pathLocal) } };
      },
      async list(prefix?: string, optionsLocal?: unknown) {
        record(prefix ?? "", "list");
        return { data: [], error: null };
      },
      async move(origin: string, destination: string) {
        record(origin, "move");
        record(destination, "move");
        return { data: { message: "ok" }, error: null };
      },
      async copy(origin: string, destination: string) {
        record(origin, "copy");
        record(destination, "copy");
        return { data: { path: destination }, error: null };
      },
    },
    `storage.from("${bucket}")`,
  );
}

export function criarClienteAdminFalso(opts: OpcoesDoFalso): {
  cliente: unknown;
  cadeias: CadeiaRegistrada[];
  rpcs: RpcRegistrada[];
  uploads: ArquivoRegistrado[];

  linhas: Record<string, Record<string, unknown>[]>;
} {
  const rows: Record<string, Row[]> = {};
  for (const [table, list] of Object.entries(opts.linhas ?? {})) rows[table] = list.map((l) => ({ ...l }));
  const ctx: Context = {
    linhas: rows,
    semOrganizacao: new Set(opts.tabelasSemOrganizacao ?? []),
    cadeias: [],
    rpcs: [],
    uploads: [],
    rpc: opts.rpc ?? {},
  };
  const customer = blindar(
    {
      from(table: string) {
        const recordLocal: CadeiaRegistrada = { tabela: table, operacao: "select", filtros: [] };
        ctx.cadeias.push(recordLocal);
        return blindar(new Chain(ctx, table, recordLocal), `from("${table}")`);
      },
      rpc(nameLocal: string, args: Record<string, unknown> = {}, optionsLocal?: unknown) {
        ctx.rpcs.push({ nome: nameLocal, args: { ...args } });
        return blindar(new CallRpc(ctx, nameLocal, args), `rpc("${nameLocal}")`);
      },
      storage: blindar({ from: (bucket: string) => bucketLocal(ctx, bucket) }, "storage"),
      auth: blindar({ admin: blindar({}, "auth.admin") }, "auth"),
    },
    "cliente",
  );
  return { cliente: customer, cadeias: ctx.cadeias, rpcs: ctx.rpcs, uploads: ctx.uploads, linhas: rows };
}

export function cadeiasForaDaOrganizacao(
  cadeias: CadeiaRegistrada[],
  org: string,
  options?: { tabelasSemOrganizacao?: readonly string[] },
): CadeiaRegistrada[] {
  const withoutOrganization = new Set(options?.tabelasSemOrganizacao ?? []);
  const filters = (c: CadeiaRegistrada, column: string) =>
    c.filtros.some(([col, value]) => col === column && igual(value, org));
  return cadeias.filter((c) => {
    if (withoutOrganization.has(c.tabela)) return false;
    if (c.operacao === "insert" || c.operacao === "upsert") {
      const payloads = (Array.isArray(c.payload) ? c.payload : [c.payload]) as Row[];
      return payloads.some((p) => !p || !igual(p.organization_id, org));
    }
    if (c.operacao === "update") {
      const p = c.payload as Row | undefined;
      if (p && "organization_id" in p && !igual(p.organization_id, org)) return true;
    }
    return !filters(c, c.tabela === "organizations" ? "id" : "organization_id");
  });
}

export function cadeiasDeEscrita(cadeias: CadeiaRegistrada[]): CadeiaRegistrada[] {
  return cadeias.filter((c) => c.operacao !== "select");
}

const KEYS_OF_ORGANIZATION = ["p_org", "p_org_id", "p_organization_id", "organization_id"];


export function rpcsForaDaOrganizacao(rpcs: RpcRegistrada[], org: string): string[] {
  return rpcs
    .filter((r) =>
      KEYS_OF_ORGANIZATION.some((k) => r.args[k] !== undefined && r.args[k] !== null && !igual(r.args[k], org)),
    )
    .map((r) => r.nome);
}


export function arquivosForaDaOrganizacao(uploads: ArquivoRegistrado[], org: string): ArquivoRegistrado[] {
  return uploads.filter((u) => !u.caminho.split("/").includes(org));
}
