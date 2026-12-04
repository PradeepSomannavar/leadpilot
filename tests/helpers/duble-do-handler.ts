import type { SupabaseClient } from "@supabase/supabase-js";

export type LinhaDoDuble = Record<string, unknown>;
export type FiltroDoDuble = { coluna: string; valor: unknown };

export interface CapturasDoDubleDoHandler {
  patches: Record<string, LinhaDoDuble[]>;
  filtros: Record<string, FiltroDoDuble[]>;
  inserts: Record<string, LinhaDoDuble[]>;
  selects: Record<string, string[]>;
  rpcs: { nome: string; args: Record<string, unknown> }[];
}

export interface OpcoesDoDubleDoHandler {
  conversation: LinhaDoDuble;
  channelMetadata?: LinhaDoDuble;
  templateRow?: LinhaDoDuble | null;
  rpcData?: unknown | (() => unknown);
  semColunaArquivada?: boolean;
  projetarConversa?: boolean;
  mensagensIniciais?: LinhaDoDuble[];
  indiceUnicoMensagem?: boolean;
  organizacao?: LinhaDoDuble;
  agenda?: LinhaDoDuble[];
  politicasDeNumero?: LinhaDoDuble[];
  responsaveisDeNumero?: LinhaDoDuble[];
  sessoesDeNumero?: LinhaDoDuble[];
  agente?: LinhaDoDuble | null | (() => LinhaDoDuble | null);
}

export interface RetornoDoDubleDoHandler {
  supabase: SupabaseClient;
  capturas: CapturasDoDubleDoHandler;
  mensagens: LinhaDoDuble[];
}

interface ChainAwaitable extends PromiseLike<{ error: null }> {
  eq: (column: string, value: unknown) => ChainAwaitable;
}

function chainAwaitable(
  table: string,
  capturas: CapturasDoDubleDoHandler,
): ChainAwaitable {
  const chain: ChainAwaitable = {
    eq: (column, value) => {
      capturas.filtros[table]!.push({ coluna: column, valor: value });
      return chain;
    },
    then: (resolves, reject) => Promise.resolve({ error: null }).then(resolves, reject),
  };
  return chain;
}

export function colunasDoSelect(select: string): string[] {
  let depth = 0;
  let current = "";
  const parts: string[] = [];
  for (const ch of select) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts
    .map((p) => p.trim().split("(")[0]!.split(":")[0]!.trim())
    .filter((p) => p.length > 0);
}

export function colunasDoEmbed(select: string, apelido: string): string[] {
  const m = new RegExp(`${apelido}\\s*:[^(]*\\(([^)]*)\\)`).exec(select);
  if (m === null) return [];
  return m[1]!.split(",").map((c) => c.trim()).filter(Boolean);
}

export function projetar(rowLocal: LinhaDoDuble, select: string): LinhaDoDuble {
  const want = new Set(colunasDoSelect(select));
  return Object.fromEntries(Object.entries(rowLocal).filter(([k]) => want.has(k)));
}

export function criarDubleDoHandler(
  options: OpcoesDoDubleDoHandler,
): RetornoDoDubleDoHandler {
  const capturas: CapturasDoDubleDoHandler = {
    patches: { conversations: [], messages: [], contacts: [] },
    filtros: {
      conversations: [],
      messages: [],
      contacts: [],
      meta_templates: [],
      channel_sessions: [],
      organizations: [],
      calendar_appointments: [],
    },
    inserts: { messages: [] },
    selects: {
      conversations: [],
      messages: [],
      meta_templates: [],
      channel_sessions: [],
      organizations: [],
      ai_agents: [],
    },
    rpcs: [],
  };

  const messages: LinhaDoDuble[] = (options.mensagensIniciais ?? []).map((r) => ({ ...r }));
  let counterOfMessages = 0;
  const filterMessages = (
    filters: Array<(r: LinhaDoDuble) => boolean>,
  ): LinhaDoDuble[] => messages.filter((r) => filters.every((f) => f(r)));

  const client = {
    from(table: string) {
      if (table === "conversations") {
        return {
          select: (columns = "") => {
            capturas.selects.conversations!.push(columns);
            const chain = {
              eq: (column: string, value: unknown) => {
                capturas.filtros.conversations!.push({ coluna: column, valor: value });
                return chain;
              },
              maybeSingle: async () => {
                if (options.semColunaArquivada === true && columns.includes("archived_at")) {
                  return {
                    data: null,
                    error: {
                      code: "42703",
                      message: "column channel_sessions_1.archived_at does not exist",
                    },
                  };
                }
                return {
                  data:
                    options.projetarConversa === true
                      ? projetar(options.conversation, columns)
                      : { ...options.conversation },
                  error: null,
                };
              },
            };
            return chain;
          },
          update: (patch: LinhaDoDuble) => {
            capturas.patches.conversations!.push(patch);
            return chainAwaitable("conversations", capturas);
          },
        };
      }

      if (table === "channel_sessions") {
        const session = (options.conversation.channel_sessions ?? {}) as LinhaDoDuble;
        const chain = {
          select: (columns = "") => {
            capturas.selects.channel_sessions!.push(columns);
            return chain;
          },
          eq: (column: string, value: unknown) => {
            capturas.filtros.channel_sessions!.push({ coluna: column, valor: value });
            return chain;
          },
          in: (column: string, values: unknown[]) => ({
            then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
              Promise.resolve({
                data: (options.sessoesDeNumero ?? []).filter((l) => values.includes(l[column])),
                error: null,
              }).then(ok, error),
          }),
          maybeSingle: async () => ({
            data: {
              metadata: options.channelMetadata ?? {},
              provider: session.provider ?? null,
              meta_waba_id: session.meta_waba_id ?? null,
              meta_phone_number_id: session.meta_phone_number_id ?? null,
              zernio_account_id: session.zernio_account_id ?? null,
              status: session.status ?? null,
              archived_at: session.archived_at ?? null,
            },
            error: null,
          }),
        };
        return chain;
      }

      if (table === "meta_templates") {
        const chain = {
          eq: (column: string, value: unknown) => {
            capturas.filtros.meta_templates!.push({ coluna: column, valor: value });
            return chain;
          },
          is: (column: string, value: unknown) => {
            capturas.filtros.meta_templates!.push({ coluna: column, valor: value });
            return chain;
          },
          maybeSingle: async () => ({ data: options.templateRow ?? null, error: null }),
        };
        return {
          select: (columns = "") => {
            capturas.selects.meta_templates!.push(columns);
            return chain;
          },
        };
      }

      if (table === "organizations") {
        const padrao = { settings: {}, status: "active" };
        const chain = {
          select: (columns = "") => {
            capturas.selects.organizations!.push(columns);
            return chain;
          },
          eq: (column: string, value: unknown) => {
            capturas.filtros.organizations!.push({ coluna: column, valor: value });
            return chain;
          },
          maybeSingle: async () => ({ data: options.organizacao ?? padrao, error: null }),
          single: async () => ({ data: options.organizacao ?? padrao, error: null }),
        };
        return chain;
      }

      if (table === "calendar_appointments") {
        const filters: Array<(r: LinhaDoDuble) => boolean> = [];
        const chain: {
          select: (columns?: string) => typeof chain;
          eq: (column: string, value: unknown) => typeof chain;
          in: (column: string, values: unknown[]) => typeof chain;
          order: (...args: unknown[]) => typeof chain;
          limit: (...args: unknown[]) => typeof chain;
          maybeSingle: () => Promise<{ data: LinhaDoDuble | null; error: null }>;
          single: () => Promise<{ data: LinhaDoDuble | null; error: null }>;
          then: (
            resolves: (v: { data: LinhaDoDuble[]; error: null }) => unknown,
            reject?: (e: unknown) => unknown,
          ) => PromiseLike<unknown>;
        } = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push((r) => r[column] === value);
            return chain;
          },
          in: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({
            data: (options.agenda ?? []).find((r) => filters.every((f) => f(r))) ?? null,
            error: null,
          }),
          single: async () => ({
            data: (options.agenda ?? []).find((r) => filters.every((f) => f(r))) ?? null,
            error: null,
          }),
          then: (resolves, reject) =>
            Promise.resolve({ data: [...(options.agenda ?? [])], error: null }).then(
              resolves,
              reject,
            ),
        };
        return chain;
      }

      if (table === "ai_agents") {
        const chain = {
          select: (columns = "") => {
            capturas.selects.ai_agents!.push(columns);
            return chain;
          },
          eq: () => {
            return chain;
          },
          maybeSingle: async () => ({
            data: typeof options.agente === "function" ? options.agente() : (options.agente ?? null),
            error: null,
          }),
        };
        return chain;
      }

      if (table === "contacts") {
        return {
          update: (patch: LinhaDoDuble) => {
            capturas.patches.contacts!.push(patch);
            return chainAwaitable("contacts", capturas);
          },
        };
      }

      if (table === "messages") {
        const resolvesUpdate = (
          patch: LinhaDoDuble,
          filters: Array<(r: LinhaDoDuble) => boolean>,
        ): { data: LinhaDoDuble | null; error: { code: string; message: string } | null } => {
          const alvos = filterMessages(filters);
          const externo = typeof patch.external_id === "string" ? patch.external_id : null;
          if (externo !== null && options.indiceUnicoMensagem === true) {
            const org = alvos[0]?.organization_id;
            const colide = messages.some(
              (r) =>
                !alvos.includes(r) &&
                r.external_id === externo &&
                (org === undefined || r.organization_id === org),
            );
            if (colide) {
              return {
                data: null,
                error: {
                  code: "23505",
                  message:
                    'duplicate key value violates "messages_org_external_id_unique"',
                },
              };
            }
          }
          alvos.forEach((r) => Object.assign(r, patch));
          return { data: alvos[0] ? { ...alvos[0] } : null, error: null };
        };

        return {
          insert: (row: LinhaDoDuble) => {
            counterOfMessages += 1;
            const newValue: LinhaDoDuble = {
              id: `msg-${counterOfMessages}`,
              external_id: null,
              ack: null,
              error_code: null,
              error_message: null,
              created_at: new Date().toISOString(),
              ...row,
            };
            messages.push(newValue);
            capturas.inserts.messages!.push(row);
            return {
              select: (columns = "") => {
                capturas.selects.messages!.push(columns);
                return { single: async () => ({ data: { ...newValue }, error: null }) };
              },
            };
          },
          update: (patch: LinhaDoDuble) => {
            capturas.patches.messages!.push(patch);
            const filters: Array<(r: LinhaDoDuble) => boolean> = [];
            const chain = {
              eq: (column: string, value: unknown) => {
                filters.push((r) => r[column] === value);
                capturas.filtros.messages!.push({ coluna: column, valor: value });
                return chain;
              },
              select: (columns = "") => {
                capturas.selects.messages!.push(columns);
                return chain;
              },
              maybeSingle: async () => resolvesUpdate(patch, filters),
              single: async () => resolvesUpdate(patch, filters),
            };
            return chain;
          },
          delete: () => {
            const filters: Array<(r: LinhaDoDuble) => boolean> = [];
            const chain = {
              eq: (column: string, value: unknown) => {
                filters.push((r) => r[column] === value);
                capturas.filtros.messages!.push({ coluna: column, valor: value });
                return chain;
              },
              neq: (column: string, value: unknown) => {
                filters.push((r) => r[column] !== value);
                capturas.filtros.messages!.push({ coluna: column, valor: `neq:${String(value)}` });
                return chain;
              },
              in: (column: string, values: unknown[]) => {
                filters.push((r) => values.includes(r[column]));
                capturas.filtros.messages!.push({ coluna: column, valor: values });
                return chain;
              },
              like: (column: string, padrao: string) => {
                const re = new RegExp(
                  "^" +
                    padrao.replace(/\\_|%|_|[.*+?^${}()|[\]\\]/g, (t) =>
                      t === "\\_" ? "_" : t === "%" ? ".*" : t === "_" ? "." : `\\${t}`,
                    ) +
                    "$",
                );
                filters.push((r) => typeof r[column] === "string" && re.test(r[column] as string));
                capturas.filtros.messages!.push({ coluna: column, valor: `like:${padrao}` });
                return chain;
              },
              then: (
                resolves: (v: { error: null }) => unknown,
                reject?: (e: unknown) => unknown,
              ) => {
                for (const target of filterMessages(filters)) {
                  const i = messages.indexOf(target);
                  if (i >= 0) messages.splice(i, 1);
                }
                return Promise.resolve({ error: null }).then(resolves, reject);
              },
            };
            return chain;
          },
          select: (columns = "") => {
            capturas.selects.messages!.push(columns);
            const filters: Array<(r: LinhaDoDuble) => boolean> = [];
            const chain = {
              eq: (column: string, value: unknown) => {
                filters.push((r) => r[column] === value);
                capturas.filtros.messages!.push({ coluna: column, valor: value });
                return chain;
              },
              neq: (column: string, value: unknown) => {
                filters.push((r) => r[column] !== value);
                capturas.filtros.messages!.push({ coluna: column, valor: `neq:${String(value)}` });
                return chain;
              },
              in: (column: string, values: unknown[]) => {
                filters.push((r) => values.includes(r[column]));
                capturas.filtros.messages!.push({ coluna: column, valor: values });
                return chain;
              },
              order: () => chain,
              limit: () => chain,
              then: (
                resolves: (v: { data: LinhaDoDuble[]; error: null }) => unknown,
                reject?: (e: unknown) => unknown,
              ) =>
                Promise.resolve({
                  data: messages.map((r) => ({ ...r })),
                  error: null,
                }).then(resolves, reject),
              maybeSingle: async () => {
                const alvos = filterMessages(filters);
                return { data: alvos[0] ? { ...alvos[0] } : null, error: null };
              },
              single: async () => {
                const alvos = filterMessages(filters);
                return { data: alvos[0] ? { ...alvos[0] } : null, error: null };
              },
            };
            return chain;
          },
        };
      }

      if (
        table === "channel_routing_policies" ||
        table === "channel_routing_responsibles"
      ) {
        const rows =
          table === "channel_routing_policies"
            ? options.politicasDeNumero ?? []
            : options.responsaveisDeNumero ?? [];
        const filters: Array<[string, unknown]> = [];
        const lists: Array<[string, unknown[]]> = [];
        const home = (l: LinhaDoDuble) =>
          filters.every(([c, v]) => l[c] === v) &&
          lists.every(([c, vs]) => vs.includes(l[c]));
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return chain;
          },
          in: (column: string, values: unknown[]) => {
            lists.push([column, values]);
            return chain;
          },
          maybeSingle: async () => ({
            data: rows.find(home) ?? null,
            error: null,
          }),
          then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
            Promise.resolve({
              data: rows.filter(home),
              error: null,
            }).then(ok, error),
        };
        return chain;
      }

      throw new Error(`duble-do-handler: tabela inesperada '${table}'`);
    },
    rpc: async (name: string, args?: Record<string, unknown>) => {
      capturas.rpcs.push({ nome: name, args: args ?? {} });
      return {
        data: typeof options.rpcData === "function" ? options.rpcData() : options.rpcData,
        error: null,
      };
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    capturas,
    mensagens: messages,
  };
}
