#!/usr/bin/env -S tsx




import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export interface Options {
  storeDir: string;
  wahaUrl: string;
  apiKey: string;
  container: string;
  pid: string;
  maxChats: number;
  maxMsgsPorChat: number;
}


interface MeasurementRecord {
  falhas: string[];
  avisos: string[];
}

export type { MeasurementRecord as Record };

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Options {
  const opts: Options = {
    storeDir: env.WAHA_STORE_DIR || "/app/.sessions",
    wahaUrl: (env.WAHA_API_BASE_URL || "").replace(/\/+$/, ""),
    apiKey: env.WAHA_API_KEY || "",
    container: env.WAHA_CONTAINER || "",
    pid: env.WAHA_PID || "",
    maxChats: 10000,
    maxMsgsPorChat: 100000,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--store-dir") { opts.storeDir = argv[++i] ?? opts.storeDir; continue; }
    if (a === "--container") { opts.container = argv[++i] ?? opts.container; continue; }
    if (a === "--pid") { opts.pid = argv[++i] ?? opts.pid; continue; }
    if (a === "--max-chats") { opts.maxChats = Number(argv[++i] ?? opts.maxChats); continue; }
    if (a === "--max-msgs-por-chat") { opts.maxMsgsPorChat = Number(argv[++i] ?? opts.maxMsgsPorChat); continue; }
    if (a === "--json") continue;
    if (a.startsWith("--")) throw new Error(`opção desconhecida: ${a}`);
    positional.push(a);
  }
  if (positional[0]) opts.storeDir = positional[0];
  return opts;
}

function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const causeLocal = (error as Error & { cause?: { code?: string } }).cause?.code;
  return causeLocal ? `${error.message} (${causeLocal})` : error.message;
}

export function measureDirectory(dir: string, reg: MeasurementRecord): { diretorio: string; arquivos: number; bytes: number } | null {
  const target = path.resolve(dir);
  if (!fs.existsSync(target)) {
    reg.falhas.push(`a pasta do store não existe: ${target} — o disco não foi medido`);
    return null;
  }
  let files = 0;
  let bytes = 0;
  const stack: string[] = [target];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (errorLocal) {
      reg.falhas.push(`não li a pasta ${current}: ${messageOf(errorLocal)}`);
      continue;
    }
    for (const e of entries) {
      const full = path.join(current, e.name);
      if (e.isDirectory()) {
        stack.push(full);
      } else if (e.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch (errorLocal2) {
          reg.falhas.push(`não li o arquivo ${full}: ${messageOf(errorLocal2)}`);
        }
      }
    }
  }
  return { diretorio: target, arquivos: files, bytes };
}

const UNITS: Record<string, number> = {
  B: 1,
  KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4,
  kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12,
};


export function dockerBytes(textLocal: string): number | null {
  const m = /^([\d.]+)\s*([A-Za-z]+)$/.exec(textLocal.trim());
  const factor = m ? UNITS[m[2] ?? ""] : undefined;
  if (!m || factor === undefined) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.round(n * factor) : null;
}

function docker(args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

type Memory = { origem: string; bytes: number; limiteBytes: number | null };

function measureMemory(opts: Options, reg: MeasurementRecord): Memory | null {
  if (opts.pid) {
    try {
      const statm = fs.readFileSync(`/proc/${Number(opts.pid)}/statm`, "utf8").trim().split(/\s+/);
      return { origem: `processo ${opts.pid}`, bytes: Number(statm[1] ?? 0) * 4096, limiteBytes: null };
    } catch (errorLocal3) {
      reg.falhas.push(`não li a memória do processo ${opts.pid}: ${messageOf(errorLocal3)}`);
      return null;
    }
  }
  let targetLocal = opts.container;
  if (!targetLocal) {


    let ids: string[];
    try {
      ids = docker(["ps", "-q", "--filter", "label=com.docker.compose.service=waha"]).split(/\s+/).filter(Boolean);
    } catch (errorLocal4) {
      reg.avisos.push(`docker indisponível aqui (${messageOf(errorLocal4)}): memória do WAHA NÃO medida — meça no host com docker stats`);
      return null;
    }
    if (ids.length !== 1) {
      reg.avisos.push(`${ids.length} contêineres do WAHA rodando: memória NÃO medida — diga qual em WAHA_CONTAINER`);
      return null;
    }
    targetLocal = ids[0] ?? "";
  }
  try {
    const [usage = "", limitLocal = ""] = docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", targetLocal]).split("/");
    const bytes = dockerBytes(usage);
    if (bytes === null) throw new Error(`MemUsage ilegível: ${usage}`);
    return { origem: `contêiner ${targetLocal}`, bytes, limiteBytes: dockerBytes(limitLocal) };
  } catch (errorLocal5) {
    reg.falhas.push(`não li a memória do contêiner ${targetLocal}: ${messageOf(errorLocal5)}`);
    return null;
  }
}

function asObject(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  const data = asObject(v)?.data;
  return Array.isArray(data) ? data : [];
}

function asText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

function extractVersion(v: unknown): string | null {
  if (typeof v === "string") return v;
  const obj = asObject(v);
  return asText(obj?.version) || asText(asObject(obj?.waha)?.version) || null;
}

function extractChatId(c: unknown): string {
  const obj = asObject(c);
  const direct = asText(obj?.id);
  if (direct) return direct;
  const id = asObject(obj?.id);
  return asText(id?._serialized) || asText(id?.id);
}

async function getJson(url: string, apiKey: string): Promise<unknown> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers["X-Api-Key"] = apiKey;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(body ? `HTTP ${res.status}: ${body}` : `HTTP ${res.status}`);
  }
  return res.json();
}


async function paginate(url: string, apiKey: string, cap: number): Promise<{ itens: unknown[]; atingiuTeto: boolean }> {
  const limit = 100;
  let items: unknown[] = [];
  for (let offset = 0; items.length < cap; offset += limit) {
    const sep = url.includes("?") ? "&" : "?";
    const batch = asList(await getJson(`${url}${sep}limit=${limit}&offset=${offset}`, apiKey));
    items = items.concat(batch);
    if (batch.length < limit) return { itens: items, atingiuTeto: false };
  }
  return { itens: items.slice(0, cap), atingiuTeto: true };
}

export interface WahaMeasurement {
  url: string;
  versao: string | null;
  sessoes: number;
  mensagens: number;
  atingiuTeto: boolean;
  porSessao: Array<{ nome: string; status: string; chats: number; mensagens: number }>;
}

export async function measureWaha(opts: Options, reg: MeasurementRecord): Promise<WahaMeasurement | null> {
  const base = opts.wahaUrl;
  if (!base) {
    reg.avisos.push("sem WAHA_API_BASE_URL: medindo só o disco");
    return null;
  }
  let versionLocal: string | null;
  try {
    versionLocal = extractVersion(await getJson(`${base}/api/server/version`, opts.apiKey));
  } catch (errorLocal6) {
    reg.falhas.push(`WAHA não respondeu em ${base} (${messageOf(errorLocal6)}): nada do WAHA foi medido`);
    return null;
  }
  let list: unknown[];
  try {
    list = asList(await getJson(`${base}/api/sessions`, opts.apiKey));
  } catch (errorLocal7) {
    reg.falhas.push(`GET /api/sessions: ${messageOf(errorLocal7)}`);
    return null;
  }
  const measurement: WahaMeasurement = { url: base, versao: versionLocal, sessoes: list.length, mensagens: 0, atingiuTeto: false, porSessao: [] };
  for (const s of list) {
    const sessionLocal = asObject(s);
    const nameLocal = asText(sessionLocal?.name) || asText(sessionLocal?.session);
    if (!nameLocal) {
      reg.falhas.push("uma sessão veio sem nome em /api/sessions: não foi contada");
      continue;
    }
    const sessionUrl = `${base}/api/${encodeURIComponent(nameLocal)}`;
    let chats: unknown[];
    try {
      const r = await paginate(`${sessionUrl}/chats`, opts.apiKey, opts.maxChats);
      chats = r.itens;
      measurement.atingiuTeto ||= r.atingiuTeto;
    } catch (errorLocal8) {
      reg.falhas.push(`GET /api/${nameLocal}/chats: ${messageOf(errorLocal8)}`);
      continue;
    }
    let messages = 0;
    for (const c of chats) {
      const chatId = extractChatId(c);
      if (!chatId) {
        reg.falhas.push(`um chat da sessão ${nameLocal} veio sem id: não foi contado`);
        continue;
      }
      try {
        const r = await paginate(
          `${sessionUrl}/chats/${encodeURIComponent(chatId)}/messages?downloadMedia=false`,
          opts.apiKey,
          opts.maxMsgsPorChat,
        );
        messages += r.itens.length;
        measurement.atingiuTeto ||= r.atingiuTeto;
      } catch (errorLocal9) {
        reg.falhas.push(`GET /api/${nameLocal}/chats/${chatId}/messages: ${messageOf(errorLocal9)}`);
      }
    }
    measurement.mensagens += messages;
    measurement.porSessao.push({ nome: nameLocal, status: asText(sessionLocal?.status), chats: chats.length, mensagens: messages });
  }
  if (measurement.atingiuTeto) reg.avisos.push("a contagem parou no teto de --max-chats/--max-msgs-por-chat: é um piso, não o total");
  return measurement;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const opts = parseArgs(argv);
  const reg: MeasurementRecord = { falhas: [], avisos: [] };
  const store = measureDirectory(opts.storeDir, reg);
  const memory = measureMemory(opts, reg);
  const waha = await measureWaha(opts, reg);

  const messagesLocal = waha?.mensagens ?? 0;
  const by1000 = (bytes: number | undefined) =>
    bytes !== undefined && messagesLocal > 0 ? Math.round((bytes / messagesLocal) * 1000) : null;

  const result = {
    medidoEm: new Date().toISOString(),
    completa: reg.falhas.length === 0,
    falhas: reg.falhas,
    store,
    memoria: memory,
    waha,
    crescimentoPor1000Mensagens: { bytes: by1000(store?.bytes), memoriaBytes: by1000(memory?.bytes) },
  };
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");

  for (const a of reg.avisos) process.stderr.write(`aviso: ${a}\n`);
  for (const f of reg.falhas) process.stderr.write(`FALHA: ${f}\n`);
  process.stderr.write(
    [
      store ? `store: ${store.arquivos} arquivo(s), ${store.bytes} bytes` : "store: NÃO medido",
      waha ? `waha ${waha.versao ?? "?"}: ${waha.sessoes} sessão(ões) · ${waha.mensagens} mensagem(ns)` : "waha: NÃO medido",
      memory ? `memória: ${memory.bytes} bytes (${memory.origem})` : "memória: NÃO medida",
    ].join(" | ") + "\n",
  );
  if (reg.falhas.length > 0) {
    process.stderr.write(`contagem INCOMPLETA: ${reg.falhas.length} consulta(s) falharam\n`);
    return 1;
  }
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((errorLocal10) => {
      process.stderr.write(`${messageOf(errorLocal10)}\n`);
      process.exit(1);
    });
}
