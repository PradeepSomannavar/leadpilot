import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { ExtensionManifest } from "../../../lib/extensions/manifest";
import { credenciaisSupabaseDeTeste } from "../../../scripts/lib/env-de-teste";

type CardsDeclared = NonNullable<ExtensionManifest["contributions"]["crm_cards"]>;

function cardsDeclared(manifest: {
  contributions: { crm_cards?: CardsDeclared };
}): CardsDeclared {
  const cards = manifest.contributions.crm_cards;
  if (!cards) throw new Error("fixture declarativa sem crm_cards — o perfil mudou?");
  return cards;
}

const run = promisify(execFile);
const ORIGEM_CATALOG = "http://127.0.0.1:56331";
const PATH_CLI = "experiments/extensoes/catalog/catalog.py";

export interface AtoresDasExtensoes {
  db: SupabaseClient;
  senha: string;
  organizacaoA: string;
  organizacaoB: string;
  usuarios: {
    owner: { id: string; email: string };
    agentA: { id: string; email: string };
    viewerA: { id: string; email: string };
    adminB: { id: string; email: string };
  };
  limpar(): Promise<void>;
}

export interface CatalogoDeExtensoes {
  diretorio: string;
  banco: string;
  catalogo: string;
  origem: string;
  revisao: number;
  digestCatalogo: string;
  publicadoEm: string;
  buildId: string;
  buildMtimeMs: number;
  manifestoMtimeMs: number;
  pacote: {
    publisher: string;
    name: string;
    version: string;
    title: string;
    cardId: string;
    cardTitle: string;
    cardDescription: string;
    digest: string;
    bytes: Buffer;
  };
  pacoteAlterado: {
    name: string;
    title: string;
    digestAdmitido: string;
    bytes: Buffer;
  };
  pid: number;
  estaLigado(): boolean;
  desligar(): Promise<void>;
  limpar(): Promise<void>;
}

function portLocal(value: string, label: string): string {
  const url = new URL(value);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.port) {
    throw new Error(`${label} precisa apontar para loopback com porta; recebido ${url.host}.`);
  }
  return url.port;
}

export function bancoE2eDasExtensoes(): SupabaseClient {
  const mandatory = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_DB_URL",
    "NEXT_PUBLIC_APP_URL",
    "EXTENSIONS_LOCAL_CATALOG_ORIGIN",
  ] as const;
  const absent = mandatory.filter((key) => !process.env[key]);
  if (absent.length > 0) {
    throw new Error(`O runner E2E não publicou o ambiente canônico: ${absent.join(", ")}.`);
  }

  const credentials = credenciaisSupabaseDeTeste();
  if (credentials.origem !== "ambiente") {
    throw new Error("As credenciais das extensões precisam vir do ambiente do runner E2E.");
  }
  const portas = [
    portLocal(credentials.url, "Supabase API"),
    portLocal(credentials.dbUrl, "Postgres"),
    portLocal(credentials.appUrl, "Aplicação"),
  ].join(":");
  if (portas !== "56321:56322:56330" && portas !== "54321:54322:3001") {
    throw new Error(`Perfil de portas E2E inesperado: ${portas}.`);
  }
  if (process.env.EXTENSIONS_LOCAL_CATALOG_ORIGIN !== ORIGEM_CATALOG) {
    throw new Error(`Catálogo E2E precisa ser ${ORIGEM_CATALOG}.`);
  }

  return createClient(credentials.url, credentials.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function insert(
  db: SupabaseClient,
  table: string,
  value: Record<string, unknown>,
): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error || !date) throw new Error(`${table}: ${error?.message ?? "linha ausente"}`);
  return date.id as string;
}

export async function criarAtoresDasExtensoes(): Promise<AtoresDasExtensoes> {
  const db = bancoE2eDasExtensoes();
  const suffix = randomUUID().slice(0, 10);
  const password = `Ext-${randomUUID()}!aA9`;
  const definitions = {
    owner: `extensions-owner-${suffix}@invariant.test`,
    agentA: `extensions-agent-${suffix}@invariant.test`,
    viewerA: `extensions-viewer-${suffix}@invariant.test`,
    adminB: `extensions-admin-b-${suffix}@invariant.test`,
  } as const;
  const users = {} as AtoresDasExtensoes["usuarios"];
  const idsCreated: string[] = [];
  const organizationsCreated: string[] = [];

  try {
    for (const [role, email] of Object.entries(definitions) as Array<
      [keyof typeof definitions, string]
    >) {
      const { data: date, error } = await db.auth.admin.createUser({
        email,
        password: password,
        email_confirm: true,
      });
      if (error || !date.user) throw new Error(error?.message ?? `Usuário ${role} ausente.`);
      users[role] = { id: date.user.id, email };
      idsCreated.push(date.user.id);
    }

    const now = new Date().toISOString();
    const organization = await insert(db, "organizations", {
      display_name: `Extensões A ${suffix}`,
      legal_name: `Extensões A ${suffix}`,
      slug: `extensions-a-${suffix}`,
      onboarded_at: now,
      settings: { security: { mfa_required: false } },
    });
    organizationsCreated.push(organization);
    const organizationB = await insert(db, "organizations", {
      display_name: `Extensões B ${suffix}`,
      legal_name: `Extensões B ${suffix}`,
      slug: `extensions-b-${suffix}`,
      onboarded_at: now,
      settings: { security: { mfa_required: false } },
    });
    organizationsCreated.push(organizationB);

    const memberships = await db.from("user_organizations").insert([
      {
        organization_id: organization,
        user_id: users.owner.id,
        role: "admin",
        accepted_at: now,
      },
      {
        organization_id: organizationB,
        user_id: users.owner.id,
        role: "admin",
        accepted_at: now,
      },
      {
        organization_id: organization,
        user_id: users.agentA.id,
        role: "agent",
        accepted_at: now,
      },
      {
        organization_id: organization,
        user_id: users.viewerA.id,
        role: "viewer",
        accepted_at: now,
      },
      {
        organization_id: organizationB,
        user_id: users.adminB.id,
        role: "admin",
        accepted_at: now,
      },
    ]);
    if (memberships.error) throw new Error(memberships.error.message);

    const platform = await db.from("platform_admins").insert({
      user_id: users.owner.id,
      granted_by: users.owner.id,
      scope: "full",
      mfa_required: false,
      reason: "Fixture local E2E de extensões declarativas",
    });
    if (platform.error) throw new Error(platform.error.message);

    return {
      db,
      senha: password,
      organizacaoA: organization,
      organizacaoB: organizationB,
      usuarios: users,
      async limpar() {
        for (const id of organizationsCreated) {
          const result = await db.from("organizations").delete().eq("id", id);
          if (result.error) throw new Error(result.error.message);
        }
        await db.from("platform_admins").delete().eq("user_id", users.owner.id);
        for (const id of idsCreated) {
          const { error } = await db.auth.admin.deleteUser(id);
          if (error) throw new Error(error.message);
        }
      },
    };
  } catch (error) {
    for (const id of organizationsCreated) {
      await db.from("organizations").delete().eq("id", id);
    }
    for (const id of idsCreated) await db.auth.admin.deleteUser(id);
    throw error;
  }
}

async function catalogCli(args: string[]): Promise<string> {
  const { stdout } = await run("python3", [PATH_CLI, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  return stdout.trim();
}

async function waitAfterOfBuild(buildMtimeMs: number): Promise<void> {
  const wait = Math.max(0, Math.ceil(buildMtimeMs - Date.now()) + 5);
  if (wait > 0) await new Promise((resolves) => setTimeout(resolves, wait));
}

async function startServer(database: string): Promise<{
  processo: ChildProcessWithoutNullStreams;
  pid: number;
}> {
  const processLocal = spawn(
    "python3",
    [PATH_CLI, "serve", "--db", database, "--host", "127.0.0.1", "--port", "56331"],
    { cwd: process.cwd(), stdio: "pipe" },
  );
  const pid = processLocal.pid;
  if (!pid) throw new Error("O servidor do catálogo não informou PID.");

  try {
    await new Promise<void>((resolves, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`Catálogo não iniciou em 10s. ${stderr}`));
      }, 10_000);
      processLocal.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        if (stdout.includes(ORIGEM_CATALOG)) {
          clearTimeout(timer);
          resolves();
        }
      });
      processLocal.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      processLocal.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Catálogo encerrou antes de iniciar (exit ${code}). ${stderr}`));
      });
    });
  } catch (error) {
    await closeProcessOwn(processLocal, pid).catch(() => undefined);
    throw error;
  }
  return { processo: processLocal, pid };
}

async function closeProcessOwn(
  processLocal: ChildProcessWithoutNullStreams,
  pid: number,
): Promise<void> {
  if (processLocal.exitCode !== null || processLocal.signalCode !== null) return;
  if (processLocal.pid !== pid) throw new Error("PID do catálogo mudou; cleanup recusado.");
  processLocal.kill("SIGTERM");
  await new Promise<void>((resolves, reject) => {
    const forceTimer = setTimeout(() => {
      if (processLocal.pid === pid) processLocal.kill("SIGKILL");
    }, 5_000);
    const deadline = setTimeout(
      () => reject(new Error("O processo próprio do catálogo não encerrou após SIGKILL.")),
      7_000,
    );
    processLocal.once("exit", () => {
      clearTimeout(forceTimer);
      clearTimeout(deadline);
      resolves();
    });
  });
}

export async function criarCatalogoDeExtensoes(
  db: SupabaseClient,
  evidenceDir: string,
): Promise<CatalogoDeExtensoes> {
  const buildPath = path.join(process.cwd(), ".next", "BUILD_ID");
  const buildStat = await stat(buildPath).catch(() => null);
  if (!buildStat?.isFile()) {
    throw new Error("A publicação do pacote exige `.next/BUILD_ID` de um build já concluído.");
  }
  const buildId = (await readFile(buildPath, "utf8")).trim();
  if (!buildId) throw new Error("O BUILD_ID está vazio.");

  const { data: current, error: errorCurrent } = await db
    .from("extension_catalogs")
    .select("revision")
    .eq("origin", ORIGEM_CATALOG)
    .maybeSingle();
  if (errorCurrent) throw new Error(errorCurrent.message);
  const reviewCurrent = (current?.revision as number | undefined) ?? 0;

  const directory = await mkdtemp(path.join(tmpdir(), "deskcomm-extensions-e2e-"));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const database = path.join(directory, "catalog.sqlite");
    const manifest = path.join(directory, "guide.json");
    const manifestChanged = path.join(directory, "guide-altered.json");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const publisher = `ensaio-${suffix}`;
    const name = `guia-${suffix}`;
    const title = `Guia ${suffix}`;
    const cardId = `proximo-passo-${suffix}`;
    const cardTitle = `Próximo passo ${suffix}`;
    const cardDescription = `Descrição exclusiva ${suffix}`;
    const badName = `guia-falha-${suffix}`;
    const badTitle = `Guia alterado ${suffix}`;

    await waitAfterOfBuild(buildStat.mtimeMs);
    await catalogCli(["init", "--db", database, "--origin", ORIGEM_CATALOG]);
    await catalogCli(["make-example", "--output", manifest]);
    const base = JSON.parse(await readFile(manifest, "utf8")) as ExtensionManifest;
    base.publisher = publisher;
    base.name = name;
    base.display.title["pt-BR"] = title;
    base.display.summary["pt-BR"] = `Publicado depois do build ${buildId}.`;
    const firstCard = cardsDeclared(base)[0];
    if (!firstCard) throw new Error("O exemplo do CLI não contém um card CRM.");
    firstCard.id = cardId;
    firstCard.title["pt-BR"] = cardTitle;
    firstCard.description["pt-BR"] = cardDescription;
    await writeFile(manifest, JSON.stringify(base), "utf8");

    const bad = structuredClone(base);
    bad.name = badName;
    bad.display.title["pt-BR"] = badTitle;
    await catalogCli(["make-example", "--output", manifestChanged]);
    await writeFile(manifestChanged, JSON.stringify(bad), "utf8");

    const manifestStat = await stat(manifest);
    if (manifestStat.mtimeMs <= buildStat.mtimeMs) {
      throw new Error("O pacote não foi criado depois do BUILD_ID.");
    }
    const bytes = await readFile(manifest);
    const digest = await catalogCli(["publish", "--db", database, "--manifest", manifest]);
    const digestChanged = await catalogCli([
      "publish",
      "--db",
      database,
      "--manifest",
      manifestChanged,
    ]);
    const bytesChanged = await readFile(manifestChanged);
    if (digest !== createHash("sha256").update(bytes).digest("hex")) {
      throw new Error("O digest publicado pelo CLI diverge dos bytes originais.");
    }

    let catalog = "";
    let digestCatalog = "";
    for (let review = 1; review <= reviewCurrent + 1; review += 1) {
      catalog = path.join(directory, `catalog-revision-${review}.json`);
      digestCatalog = await catalogCli(["export", "--db", database, "--output", catalog]);
    }
    const snapshot = JSON.parse(await readFile(catalog, "utf8")) as { revision: number };
    if (snapshot.revision !== reviewCurrent + 1) {
      throw new Error("A revisão exportada não sucede o catálogo já admitido.");
    }

    const querySqlite = [
      "import hashlib,json,sqlite3,sys",
      "db,digest=sys.argv[1],sys.argv[2]",
      "con=sqlite3.connect(db)",
      "row=con.execute('select artifact,byte_length from packages where sha256=?',(digest,)).fetchone()",
      "assert row is not None",
      "body=bytes(row[0])",
      "print(json.dumps({'sha256':hashlib.sha256(body).hexdigest(),'byte_length':row[1]}))",
    ].join(";");
    const sqlite = JSON.parse(
      (
        await run("python3", ["-c", querySqlite, database, digest], {
          encoding: "utf8",
        })
      ).stdout,
    ) as { sha256: string; byte_length: number };
    if (sqlite.sha256 !== digest || sqlite.byte_length !== bytes.byteLength) {
      throw new Error("O SQLite não preservou o documento publicado byte a byte.");
    }

    const changeSqlite = [
      "import hashlib,json,sqlite3,sys",
      "db,digest=sys.argv[1],sys.argv[2]",
      "con=sqlite3.connect(db)",
      "row=con.execute('select artifact,byte_length from packages where sha256=?',(digest,)).fetchone()",
      "assert row is not None",
      "body=bytearray(row[0])",
      'needle=b\'"body":{"pt-BR":"\'',
      "offset=body.find(needle)+len(needle)",
      "assert offset>=len(needle)",
      "body[offset]=89 if body[offset]==88 else 88",
      "mutated=bytes(body)",
      "assert len(mutated)==row[1]",
      "con.execute('update packages set artifact=? where sha256=?',(mutated,digest))",
      "con.commit()",
      "print(json.dumps({'sha256':hashlib.sha256(mutated).hexdigest(),'byte_length':len(mutated)}))",
    ].join(";");

    const adulterado = JSON.parse(
      (
        await run("python3", ["-c", changeSqlite, database, digestChanged], {
          encoding: "utf8",
        })
      ).stdout,
    ) as { sha256: string; byte_length: number };
    if (
      adulterado.byte_length !== bytesChanged.byteLength ||
      adulterado.sha256 === digestChanged
    ) {
      throw new Error("A adulteração precisa manter o tamanho e mudar somente a integridade.");
    }

    const serverStarted = await startServer(database);
    server = serverStarted;
    const received = Buffer.from(
      await (await fetch(`${ORIGEM_CATALOG}/packages/${digest}.json`)).arrayBuffer(),
    );
    if (!received.equals(bytes)) {
      throw new Error("O serviço HTTP não entregou o corpo original publicado.");
    }

    const publishedIn = new Date().toISOString();
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(
      path.join(evidenceDir, "catalog-publish.json"),
      JSON.stringify(
        {
          build_id: buildId,
          build_mtime: new Date(buildStat.mtimeMs).toISOString(),
          manifest_mtime: new Date(manifestStat.mtimeMs).toISOString(),
          published_at: publishedIn,
          catalog_revision: snapshot.revision,
          catalog_sha256: digestCatalog,
          package_sha256: digest,
          sqlite_document_sha256: sqlite.sha256,
          altered_admitted_sha256: digestChanged,
          altered_served_sha256: adulterado.sha256,
          altered_byte_length: adulterado.byte_length,
          server_pid: serverStarted.pid,
        },
        null,
        2,
      ),
      "utf8",
    );

    let enabled = true;
    return {
      diretorio: directory,
      banco: database,
      catalogo: catalog,
      origem: ORIGEM_CATALOG,
      revisao: snapshot.revision,
      digestCatalogo: digestCatalog,
      publicadoEm: publishedIn,
      buildId,
      buildMtimeMs: buildStat.mtimeMs,
      manifestoMtimeMs: manifestStat.mtimeMs,
      pacote: {
        publisher,
        name,
        version: "1.0.0",
        title,
        cardId,
        cardTitle,
        cardDescription,
        digest,
        bytes,
      },
      pacoteAlterado: {
        name: badName,
        title: badTitle,
        digestAdmitido: digestChanged,
        bytes: bytesChanged,
      },
      pid: serverStarted.pid,
      estaLigado: () => enabled && serverStarted.processo.exitCode === null,
      async desligar() {
        if (!enabled) return;
        enabled = false;
        await closeProcessOwn(serverStarted.processo, serverStarted.pid);
      },
      async limpar() {
        let errorOfProcess: unknown;
        if (enabled) {
          try {
            await closeProcessOwn(serverStarted.processo, serverStarted.pid);
          } catch (error) {
            errorOfProcess = error;
          }
        }
        enabled = false;
        const rootAllowed = path.join(tmpdir(), "deskcomm-extensions-e2e-");
        if (!directory.startsWith(rootAllowed)) {
          throw new Error("Diretório temporário inesperado; cleanup recusado.");
        }
        await rm(directory, { recursive: true, force: true });
        if (errorOfProcess) throw errorOfProcess;
      },
    };
  } catch (error) {
    if (server) {
      await closeProcessOwn(server.processo, server.pid).catch(() => undefined);
    }
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export interface CatalogoDeVersoes {
  diretorio: string;
  catalogo: string;
  origem: string;
  revisao: number;
  publisher: string;
  name: string;
  title: string;
  cardEstavel: { id: string; titulo: string };
  cardNovo: { id: string; titulo: string };
  estaLigado(): boolean;
  desligar(): Promise<void>;
  religar(): Promise<void>;
  limpar(): Promise<void>;
}

export async function criarCatalogoDeVersoes(
  db: SupabaseClient,
  evidenceDir: string,
): Promise<CatalogoDeVersoes> {
  const buildPath = path.join(process.cwd(), ".next", "BUILD_ID");
  const buildStat = await stat(buildPath).catch(() => null);
  if (!buildStat?.isFile()) {
    throw new Error("A publicação dos pacotes exige `.next/BUILD_ID` de um build já concluído.");
  }
  const { data: current, error: errorCurrent } = await db
    .from("extension_catalogs")
    .select("revision")
    .eq("origin", ORIGEM_CATALOG)
    .maybeSingle();
  if (errorCurrent) throw new Error(errorCurrent.message);
  const reviewCurrent = (current?.revision as number | undefined) ?? 0;

  const directory = await mkdtemp(path.join(tmpdir(), "deskcomm-extensions-e2e-"));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const database = path.join(directory, "catalog.sqlite");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const publisher = `versoes-${suffix}`;
    const name = `guia-${suffix}`;
    const title = `Guia versionado ${suffix}`;
    const cardStable = { id: `passo-${suffix}`, titulo: `Passo que fica ${suffix}` };
    const cardNew = { id: `novidade-${suffix}`, titulo: `Novidade da 1.1.0 ${suffix}` };

    await waitAfterOfBuild(buildStat.mtimeMs);
    await catalogCli(["init", "--db", database, "--origin", ORIGEM_CATALOG]);
    const exemplo = path.join(directory, "exemplo.json");
    await catalogCli(["make-example", "--output", exemplo]);
    const base = JSON.parse(await readFile(exemplo, "utf8")) as ExtensionManifest;
    base.publisher = publisher;
    base.name = name;
    base.display.title["pt-BR"] = title;
    base.display.summary["pt-BR"] = `Versão 1.0.0 publicada depois do build.`;
    const first = cardsDeclared(base)[0];
    if (!first) throw new Error("O exemplo do CLI não contém um card CRM.");
    first.id = cardStable.id;
    first.title["pt-BR"] = cardStable.titulo;

    const newValue = structuredClone(base);
    newValue.version = "1.1.0";
    newValue.display.summary["pt-BR"] = `Versão 1.1.0 publicada depois do build.`;
    cardsDeclared(newValue).push({
      ...structuredClone(first),
      id: cardNew.id,
      title: { "pt-BR": cardNew.titulo },
    });

    const digests: Record<string, string> = {};
    for (const [version, manifest] of [
      ["1.0.0", base],
      ["1.1.0", newValue],
    ] as const) {
      const file = path.join(directory, `guia-${version}.json`);
      await writeFile(file, JSON.stringify(manifest), "utf8");
      if ((await stat(file)).mtimeMs <= buildStat.mtimeMs) {
        throw new Error("O pacote não foi criado depois do BUILD_ID.");
      }
      digests[version] = await catalogCli(["publish", "--db", database, "--manifest", file]);
    }

    let catalog = "";
    for (let review = 1; review <= reviewCurrent + 1; review += 1) {
      catalog = path.join(directory, `catalog-revision-${review}.json`);
      await catalogCli(["export", "--db", database, "--output", catalog]);
    }
    const snapshot = JSON.parse(await readFile(catalog, "utf8")) as {
      revision: number;
      entries: Array<{ name: string; version: string }>;
    };
    if (snapshot.revision !== reviewCurrent + 1) {
      throw new Error("A revisão exportada não sucede o catálogo já admitido.");
    }
    if (snapshot.entries.filter((entrada) => entrada.name === name).length !== 2) {
      throw new Error("O catálogo exportado precisa listar as duas versões da mesma identidade.");
    }

    server = await startServer(database);
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(
      path.join(evidenceDir, "catalogo-de-versoes.json"),
      JSON.stringify(
        { publisher, name, revision: snapshot.revision, package_sha256: digests },
        null,
        2,
      ),
      "utf8",
    );

    let enabled = true;
    const close = async () => {
      if (!enabled || !server) return;
      enabled = false;
      await closeProcessOwn(server.processo, server.pid);
    };
    return {
      diretorio: directory,
      catalogo: catalog,
      origem: ORIGEM_CATALOG,
      revisao: snapshot.revision,
      publisher,
      name,
      title,
      cardEstavel: cardStable,
      cardNovo: cardNew,
      estaLigado: () => enabled && server?.processo.exitCode === null,
      desligar: close,
      async religar() {
        if (enabled) return;
        server = await startServer(database);
        enabled = true;
      },
      async limpar() {
        let errorOfProcess: unknown;
        try {
          await close();
        } catch (error) {
          errorOfProcess = error;
        }
        const rootAllowed = path.join(tmpdir(), "deskcomm-extensions-e2e-");
        if (!directory.startsWith(rootAllowed)) {
          throw new Error("Diretório temporário inesperado; cleanup recusado.");
        }
        await rm(directory, { recursive: true, force: true });
        if (errorOfProcess) throw errorOfProcess;
      },
    };
  } catch (error) {
    if (server) {
      await closeProcessOwn(server.processo, server.pid).catch(() => undefined);
    }
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
