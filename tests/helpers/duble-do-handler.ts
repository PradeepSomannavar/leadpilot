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
  /** Linhas que já estavam em `messages` antes deste envio (eco do webhook). */
  mensagensIniciais?: LinhaDoDuble[];
  indiceUnicoMensagem?: boolean;
  /** Linha de `organizations` lida pelo aviso ao lead, pela guarda de agenda e pelo assert de org operante. Padrão: `{ settings: {}, status: "active" }`. */
  organizacao?: LinhaDoDuble;
  /** Linhas de `calendar_appointments` lidas pela guarda de agenda. Padrão: `[]`. */
  agenda?: LinhaDoDuble[];
  politicasDeNumero?: LinhaDoDuble[];
  responsaveisDeNumero?: LinhaDoDuble[];
  sessoesDeNumero?: LinhaDoDuble[];
  agente?: LinhaDoDuble | null | (() => LinhaDoDuble | null);
}

export interface RetornoDoDubleDoHandler {
  supabase: SupabaseClient;
  capturas: CapturasDoDubleDoHandler;
  /** A tabela `messages` VIVA: o teste lê o que sobrou depois do envio. */
  mensagens: LinhaDoDuble[];
}

interface CadeiaAguardavel extends PromiseLike<{ error: null }> {
  eq: (coluna: string, valor: unknown) => CadeiaAguardavel;
}

function cadeiaAguardavel(
  tabela: string,
  capturas: CapturasDoDubleDoHandler,
): CadeiaAguardavel {
  const cadeia: CadeiaAguardavel = {
    eq: (coluna, valor) => {
      capturas.filtros[tabela]!.push({ coluna, valor });
      return cadeia;
    },
    then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
  };
  return cadeia;
}

export function colunasDoSelect(select: string): string[] {
  let profundidade = 0;
  let atual = "";
  const partes: string[] = [];
  for (const ch of select) {
    if (ch === "(") profundidade++;
    else if (ch === ")") profundidade--;
    if (ch === "," && profundidade === 0) {
      partes.push(atual);
      atual = "";
      continue;
    }
    atual += ch;
  }
  partes.push(atual);
  return partes
    .map((p) => p.trim().split("(")[0]!.split(":")[0]!.trim())
    .filter((p) => p.length > 0);
}

export function colunasDoEmbed(select: string, apelido: string): string[] {
  const m = new RegExp(`${apelido}\\s*:[^(]*\\(([^)]*)\\)`).exec(select);
  if (m === null) return [];
  return m[1]!.split(",").map((c) => c.trim()).filter(Boolean);
}

/** A linha como o PostgREST a devolveria: só o que o `select` pediu. */
export function projetar(linha: LinhaDoDuble, select: string): LinhaDoDuble {
  const querem = new Set(colunasDoSelect(select));
  return Object.fromEntries(Object.entries(linha).filter(([k]) => querem.has(k)));
}

export function criarDubleDoHandler(
  opcoes: OpcoesDoDubleDoHandler,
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

  const mensagens: LinhaDoDuble[] = (opcoes.mensagensIniciais ?? []).map((r) => ({ ...r }));
  let contadorDeMensagens = 0;
  const filtrarMensagens = (
    filtros: Array<(r: LinhaDoDuble) => boolean>,
  ): LinhaDoDuble[] => mensagens.filter((r) => filtros.every((f) => f(r)));

  const client = {
    from(tabela: string) {
      if (tabela === "conversations") {
        return {
          select: (colunas = "") => {
            capturas.selects.conversations!.push(colunas);
            const cadeia = {
              eq: (coluna: string, valor: unknown) => {
                capturas.filtros.conversations!.push({ coluna, valor });
                return cadeia;
              },
              maybeSingle: async () => {
                if (opcoes.semColunaArquivada === true && colunas.includes("archived_at")) {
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
                    opcoes.projetarConversa === true
                      ? projetar(opcoes.conversation, colunas)
                      : { ...opcoes.conversation },
                  error: null,
                };
              },
            };
            return cadeia;
          },
          update: (patch: LinhaDoDuble) => {
            capturas.patches.conversations!.push(patch);
            return cadeiaAguardavel("conversations", capturas);
          },
        };
      }

      if (tabela === "channel_sessions") {
        const sessao = (opcoes.conversation.channel_sessions ?? {}) as LinhaDoDuble;
        const cadeia = {
          select: (colunas = "") => {
            capturas.selects.channel_sessions!.push(colunas);
            return cadeia;
          },
          eq: (coluna: string, valor: unknown) => {
            capturas.filtros.channel_sessions!.push({ coluna, valor });
            return cadeia;
          },
          in: (coluna: string, valores: unknown[]) => ({
            then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
              Promise.resolve({
                data: (opcoes.sessoesDeNumero ?? []).filter((l) => valores.includes(l[coluna])),
                error: null,
              }).then(ok, erro),
          }),
          maybeSingle: async () => ({
            data: {
              metadata: opcoes.channelMetadata ?? {},
              provider: sessao.provider ?? null,
              meta_waba_id: sessao.meta_waba_id ?? null,
              meta_phone_number_id: sessao.meta_phone_number_id ?? null,
              zernio_account_id: sessao.zernio_account_id ?? null,
              status: sessao.status ?? null,
              archived_at: sessao.archived_at ?? null,
            },
            error: null,
          }),
        };
        return cadeia;
      }

      if (tabela === "meta_templates") {
        const cadeia = {
          eq: (coluna: string, valor: unknown) => {
            capturas.filtros.meta_templates!.push({ coluna, valor });
            return cadeia;
          },
          is: (coluna: string, valor: unknown) => {
            capturas.filtros.meta_templates!.push({ coluna, valor });
            return cadeia;
          },
          maybeSingle: async () => ({ data: opcoes.templateRow ?? null, error: null }),
        };
        return {
          select: (colunas = "") => {
            capturas.selects.meta_templates!.push(colunas);
            return cadeia;
          },
        };
      }

      if (tabela === "organizations") {
        const padrao = { settings: {}, status: "active" };
        const cadeia = {
          select: (colunas = "") => {
            capturas.selects.organizations!.push(colunas);
            return cadeia;
          },
          eq: (coluna: string, valor: unknown) => {
            capturas.filtros.organizations!.push({ coluna, valor });
            return cadeia;
          },
          maybeSingle: async () => ({ data: opcoes.organizacao ?? padrao, error: null }),
          single: async () => ({ data: opcoes.organizacao ?? padrao, error: null }),
        };
        return cadeia;
      }

      if (tabela === "calendar_appointments") {
        const filtros: Array<(r: LinhaDoDuble) => boolean> = [];
        const cadeia: {
          select: (colunas?: string) => typeof cadeia;
          eq: (coluna: string, valor: unknown) => typeof cadeia;
          in: (coluna: string, valores: unknown[]) => typeof cadeia;
          order: (...args: unknown[]) => typeof cadeia;
          limit: (...args: unknown[]) => typeof cadeia;
          maybeSingle: () => Promise<{ data: LinhaDoDuble | null; error: null }>;
          single: () => Promise<{ data: LinhaDoDuble | null; error: null }>;
          then: (
            resolve: (v: { data: LinhaDoDuble[]; error: null }) => unknown,
            reject?: (e: unknown) => unknown,
          ) => PromiseLike<unknown>;
        } = {
          select: () => cadeia,
          eq: (coluna: string, valor: unknown) => {
            filtros.push((r) => r[coluna] === valor);
            return cadeia;
          },
          in: () => cadeia,
          order: () => cadeia,
          limit: () => cadeia,
          maybeSingle: async () => ({
            data: (opcoes.agenda ?? []).find((r) => filtros.every((f) => f(r))) ?? null,
            error: null,
          }),
          single: async () => ({
            data: (opcoes.agenda ?? []).find((r) => filtros.every((f) => f(r))) ?? null,
            error: null,
          }),
          then: (resolve, reject) =>
            Promise.resolve({ data: [...(opcoes.agenda ?? [])], error: null }).then(
              resolve,
              reject,
            ),
        };
        return cadeia;
      }

      if (tabela === "ai_agents") {
        const cadeia = {
          select: (colunas = "") => {
            capturas.selects.ai_agents!.push(colunas);
            return cadeia;
          },
          eq: () => {
            return cadeia;
          },
          maybeSingle: async () => ({
            data: typeof opcoes.agente === "function" ? opcoes.agente() : (opcoes.agente ?? null),
            error: null,
          }),
        };
        return cadeia;
      }

      if (tabela === "contacts") {
        return {
          update: (patch: LinhaDoDuble) => {
            capturas.patches.contacts!.push(patch);
            return cadeiaAguardavel("contacts", capturas);
          },
        };
      }

      if (tabela === "messages") {
        const resolverUpdate = (
          patch: LinhaDoDuble,
          filtros: Array<(r: LinhaDoDuble) => boolean>,
        ): { data: LinhaDoDuble | null; error: { code: string; message: string } | null } => {
          const alvos = filtrarMensagens(filtros);
          const externo = typeof patch.external_id === "string" ? patch.external_id : null;
          if (externo !== null && opcoes.indiceUnicoMensagem === true) {
            const org = alvos[0]?.organization_id;
            const colide = mensagens.some(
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
            contadorDeMensagens += 1;
            const nova: LinhaDoDuble = {
              id: `msg-${contadorDeMensagens}`,
              external_id: null,
              ack: null,
              error_code: null,
              error_message: null,
              created_at: new Date().toISOString(),
              ...row,
            };
            mensagens.push(nova);
            capturas.inserts.messages!.push(row);
            return {
              select: (colunas = "") => {
                capturas.selects.messages!.push(colunas);
                return { single: async () => ({ data: { ...nova }, error: null }) };
              },
            };
          },
          update: (patch: LinhaDoDuble) => {
            capturas.patches.messages!.push(patch);
            const filtros: Array<(r: LinhaDoDuble) => boolean> = [];
            const cadeia = {
              eq: (coluna: string, valor: unknown) => {
                filtros.push((r) => r[coluna] === valor);
                capturas.filtros.messages!.push({ coluna, valor });
                return cadeia;
              },
              select: (colunas = "") => {
                capturas.selects.messages!.push(colunas);
                return cadeia;
              },
              maybeSingle: async () => resolverUpdate(patch, filtros),
              single: async () => resolverUpdate(patch, filtros),
            };
            return cadeia;
          },
          delete: () => {
            const filtros: Array<(r: LinhaDoDuble) => boolean> = [];
            const cadeia = {
              eq: (coluna: string, valor: unknown) => {
                filtros.push((r) => r[coluna] === valor);
                capturas.filtros.messages!.push({ coluna, valor });
                return cadeia;
              },
              neq: (coluna: string, valor: unknown) => {
                filtros.push((r) => r[coluna] !== valor);
                capturas.filtros.messages!.push({ coluna, valor: `neq:${String(valor)}` });
                return cadeia;
              },
              in: (coluna: string, valores: unknown[]) => {
                filtros.push((r) => valores.includes(r[coluna]));
                capturas.filtros.messages!.push({ coluna, valor: valores });
                return cadeia;
              },
              like: (coluna: string, padrao: string) => {
                const re = new RegExp(
                  "^" +
                    padrao.replace(/\\_|%|_|[.*+?^${}()|[\]\\]/g, (t) =>
                      t === "\\_" ? "_" : t === "%" ? ".*" : t === "_" ? "." : `\\${t}`,
                    ) +
                    "$",
                );
                filtros.push((r) => typeof r[coluna] === "string" && re.test(r[coluna] as string));
                capturas.filtros.messages!.push({ coluna, valor: `like:${padrao}` });
                return cadeia;
              },
              then: (
                resolve: (v: { error: null }) => unknown,
                reject?: (e: unknown) => unknown,
              ) => {
                for (const alvo of filtrarMensagens(filtros)) {
                  const i = mensagens.indexOf(alvo);
                  if (i >= 0) mensagens.splice(i, 1);
                }
                return Promise.resolve({ error: null }).then(resolve, reject);
              },
            };
            return cadeia;
          },
          select: (colunas = "") => {
            capturas.selects.messages!.push(colunas);
            const filtros: Array<(r: LinhaDoDuble) => boolean> = [];
            const cadeia = {
              eq: (coluna: string, valor: unknown) => {
                filtros.push((r) => r[coluna] === valor);
                capturas.filtros.messages!.push({ coluna, valor });
                return cadeia;
              },
              neq: (coluna: string, valor: unknown) => {
                filtros.push((r) => r[coluna] !== valor);
                capturas.filtros.messages!.push({ coluna, valor: `neq:${String(valor)}` });
                return cadeia;
              },
              in: (coluna: string, valores: unknown[]) => {
                filtros.push((r) => valores.includes(r[coluna]));
                capturas.filtros.messages!.push({ coluna, valor: valores });
                return cadeia;
              },
              order: () => cadeia,
              limit: () => cadeia,
              then: (
                resolve: (v: { data: LinhaDoDuble[]; error: null }) => unknown,
                reject?: (e: unknown) => unknown,
              ) =>
                Promise.resolve({
                  data: mensagens.map((r) => ({ ...r })),
                  error: null,
                }).then(resolve, reject),
              maybeSingle: async () => {
                const alvos = filtrarMensagens(filtros);
                return { data: alvos[0] ? { ...alvos[0] } : null, error: null };
              },
              single: async () => {
                const alvos = filtrarMensagens(filtros);
                return { data: alvos[0] ? { ...alvos[0] } : null, error: null };
              },
            };
            return cadeia;
          },
        };
      }

      if (
        tabela === "channel_routing_policies" ||
        tabela === "channel_routing_responsibles"
      ) {
        const linhas =
          tabela === "channel_routing_policies"
            ? opcoes.politicasDeNumero ?? []
            : opcoes.responsaveisDeNumero ?? [];
        const filtros: Array<[string, unknown]> = [];
        const listas: Array<[string, unknown[]]> = [];
        const casa = (l: LinhaDoDuble) =>
          filtros.every(([c, v]) => l[c] === v) &&
          listas.every(([c, vs]) => vs.includes(l[c]));
        const cadeia = {
          select: () => cadeia,
          eq: (coluna: string, valor: unknown) => {
            filtros.push([coluna, valor]);
            return cadeia;
          },
          in: (coluna: string, valores: unknown[]) => {
            listas.push([coluna, valores]);
            return cadeia;
          },
          maybeSingle: async () => ({
            data: linhas.find(casa) ?? null,
            error: null,
          }),
          then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
            Promise.resolve({
              data: linhas.filter(casa),
              error: null,
            }).then(ok, erro),
        };
        return cadeia;
      }

      throw new Error(`duble-do-handler: tabela inesperada '${tabela}'`);
    },
    rpc: async (nome: string, args?: Record<string, unknown>) => {
      capturas.rpcs.push({ nome, args: args ?? {} });
      return {
        data: typeof opcoes.rpcData === "function" ? opcoes.rpcData() : opcoes.rpcData,
        error: null,
      };
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    capturas,
    mensagens,
  };
}
