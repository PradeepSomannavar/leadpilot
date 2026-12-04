import fs from "node:fs";
import path from "node:path";

export interface CredenciaisSupabase {
  url: string;
  serviceRole: string;

  anonKey: string;

  appUrl: string;

  dbUrl: string;

  origem: "ambiente" | "arquivo";
}

function readFile(file: string): Record<string, string> {
  const pathLocal = path.join(process.cwd(), file);
  if (!fs.existsSync(pathLocal)) return {};
  const env: Record<string, string> = {};
  for (const row of fs.readFileSync(pathLocal, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(row);
    if (m) env[m[1]!] = (m[2] ?? "").replace(/^"(.*)"$/, "$1").trim();
  }
  return env;
}

/** Resolve URL + service role. `process.env` primeiro; `.env.local` depois. */
export function credenciaisSupabaseDeTeste(): CredenciaisSupabase {
  const ofEnvironment = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  };
  if (ofEnvironment.url !== "" && ofEnvironment.serviceRole !== "") {
    return {
      ...ofEnvironment,
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
      dbUrl: process.env.SUPABASE_DB_URL ?? readFile(".env.local").SUPABASE_DB_URL ?? "",
      origem: "ambiente",
    };
  }

  const fileLocal = readFile(".env.local");
  const url = fileLocal.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRole = fileLocal.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (url === "" || serviceRole === "") {
    throw new Error(
      "Sem credenciais do Supabase: defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY " +
        "no ambiente (ex.: `set -a; . ./.env.e2e; set +a`) ou no .env.local.",
    );
  }
  return {
    url,
    serviceRole,
    anonKey: fileLocal.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    appUrl: fileLocal.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    dbUrl: fileLocal.SUPABASE_DB_URL ?? "",
    origem: "arquivo",
  };
}

/** O host de um destino, sem a senha — `dbUrl` carrega credencial e não vai a log. */
function hostOf(target: string): string {
  if (target === "") return "(vazio)";
  try {
    const u = new URL(target);
    return u.port === "" ? u.hostname : `${u.hostname}:${u.port}`;
  } catch {
    return "(ilegível)";
  }
}


export function destinoEhLocal(targetLocal: string): boolean {
  if (targetLocal === "") return true;
  let hostname: string;
  try {
    hostname = new URL(targetLocal).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === "localhost" || hostname === "[::1]" || isIpv4OfLoopback(hostname);
}


function isIpv4OfLoopback(hostname: string): boolean {
  const octets = hostname.split(".");
  return (
    octets.length === 4 &&
    octets[0] === "127" &&
    octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)
  );
}


export function anunciarDestino(script: string, c: CredenciaisSupabase): void {
  const apiLocal = destinoEhLocal(c.url);
  const databaseLocal = destinoEhLocal(c.dbUrl);



  if (apiLocal && databaseLocal) {
    console.info(`[${script}] escrevendo em LOCAL: ${c.url} (origem: ${c.origem})`);
    return;
  }
  if (!apiLocal && !databaseLocal) {
    console.warn(`[${script}] escrevendo em ⚠️  REMOTO: ${c.url} (origem: ${c.origem})`);
    return;
  }
  console.warn(
    `[${script}] ⚠️  DESTINO MISTO — a API vai para ${apiLocal ? "LOCAL" : "REMOTO"} ` +
      `(${c.url}) e o Postgres para ${databaseLocal ? "LOCAL" : "REMOTO"} (${hostOf(c.dbUrl)}). ` +
      `Quem abre pg.Pool escreve no SEGUNDO. (origem: ${c.origem})`,
  );
}





export function carregarEnvLocal(): Record<string, string> {
  const ofFile = readFile(".env.local");
  for (const [k, v] of Object.entries(ofFile)) {
    if (process.env[k] === undefined || process.env[k] === "") process.env[k] = v;
  }

  const effective: Record<string, string> = { ...ofFile };
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string" && v !== "") effective[k] = v;
  }
  return effective;
}
