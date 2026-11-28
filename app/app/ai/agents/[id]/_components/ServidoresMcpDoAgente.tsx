"use client";
/** "MCP Servers" — this agent's external MCP servers (migration 9095). */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  descobrirOauthDoServidor,
  listarFerramentasDoServidorMcpDoAgente,
  listarServidoresMcpDoAgente,
  removerServidorMcpDoAgente,
  salvarServidorMcpDoAgente,
  type ErroDaAcao,
  type ServidorNaTela,
} from "@/app/actions/agents/servidoresMcpDoAgente";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import {
  desmarcarRemota,
  desmarcarServidor,
  marcaDaRemota,
  marcarRemota,
} from "@/lib/mcp/servidor-externo/escolha-do-editor";
import { escolhasDoServidor, type MarcaRemota } from "@/lib/mcp/servidor-externo/ids";
import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";
import { randomId } from "@/lib/random-id";

type Modo = "nenhuma" | "chave_estatica" | "oauth_por_contato";

interface Props {
  agentId: string;
  toolIds: readonly string[];
  onChangeToolIds: (ids: string[]) => void;
  disabled?: boolean;
}

const ERROR_MESSAGE: Record<ErroDaAcao, string> = {
  unauthenticated: "Your session expired. Sign in again to continue.",
  forbidden_tenant: "Could not identify the active company for this session.",
  forbidden_role: "Only administrators manage the agent's MCP servers.",
  validation_failed: "Check the fields: some value was not accepted.",
  agente_inexistente: "This agent was not found.",
  servidor_inexistente: "This server no longer exists.",
  limite_de_servidores: "This agent already has the maximum number of MCP servers.",
  endpoint_inseguro: "Address rejected: use https, with no password, no parameters and no internal address.",
  erro_ao_gravar: "Could not save. Try again.",
  modulo_desligado: "Whoever runs the server turned off external tools per agent.",
  descoberta_falhou: "The server did not say how to authorize (OAuth discovery failed).",
  sem_s256: "The authorization server does not accept PKCE S256 — registration was refused.",
  metadados_divergentes: "The returned authorization data belongs to another address, not the server you entered — registration was refused.",
  sem_cliente: "This server does not accept automatic registration: enter the client_id.",
  registro_falhou: "The server refused automatic client registration.",
  invalid_grant: "The server refused the authorization.",
  recusado: "The server refused the request.",
  rede: "Couldn't reach the server.",
};

const MODE_LABEL: Record<Modo, string> = {
  nenhuma: "No authentication",
  chave_estatica: "Fixed key (Bearer)",
  oauth_por_contato: "OAuth — each customer authorizes with their own login",
};
const MODES: Modo[] = ["nenhuma", "chave_estatica", "oauth_por_contato"];

interface Formulario {
  nome: string;
  endpoint: string;
  modo: Modo;
  chave: string;
  oauthClientId: string;
  oauthClientSecret: string;
  escoposPedidos: string[];
  escritaDelegada: boolean;
  retencaoHoras: number;
  ativo: boolean;
}

const EMPTY: Formulario = {
  nome: "",
  endpoint: "",
  modo: "oauth_por_contato",
  chave: "",
  oauthClientId: "",
  oauthClientSecret: "",
  escoposPedidos: [],
  escritaDelegada: false,
  retencaoHoras: 0,
  ativo: true,
};

function doServidor(s: ServidorNaTela): Formulario {
  return {
    nome: s.nome,
    endpoint: s.endpoint,
    modo: s.modo,
    chave: "",
    oauthClientId: s.oauth?.cliente_dinamico ? "" : s.oauthClientId ?? "",
    oauthClientSecret: "",
    escoposPedidos: s.escoposPedidos,
    escritaDelegada: s.escritaDelegada,
    retencaoHoras: s.retencaoHoras,
    ativo: s.ativo,
  };
}

interface DiscoveryResult {
  emissor: string;
  escopos: string[];
  temRegistroDinamico: boolean;
  temRevogacao: boolean;
  hosts: string[];
  redirectUri: string | null;
}

export function ServidoresMcpDoAgente({ agentId, toolIds, onChangeToolIds, disabled }: Props) {
  const t = useT();
  const [servers, setServers] = useState<ServidorNaTela[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `idNovo`: the ID reserved for the new server — the return address is
  // per server, and manual registration with the third party needs it before saving.
  const [editing, setEditing] = useState<{ id: string | null; idNovo: string; form: Formulario } | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
  // The action uses the network: transport failure (or a test without request scope) becomes
  // screen state, never an unhandled rejection.
    const r = await listarServidoresMcpDoAgente(agentId).catch(
      () => ({ ok: false, error: "rede" }) as const,
    );
    if (!r.ok) {
      setError(t(ERROR_MESSAGE[r.error]));
      setServers([]);
      return;
    }
    setError(null);
    setServers(r.data);
  }, [agentId, t]);

  useEffect(() => {
    // Initial load from a server action (outside React's system).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  function open(s: ServidorNaTela | null) {
    setDiscovery(null);
    setError(null);
    setEditing({ id: s?.id ?? null, idNovo: randomId(), form: s ? doServidor(s) : EMPTY });
  }

  function change(p: Partial<Formulario>) {
    setEditing((e) => (e ? { ...e, form: { ...e.form, ...p } } : e));
  }

  async function test() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const r = await descobrirOauthDoServidor(agentId, editing.form.endpoint.trim(), editing.id ?? editing.idNovo);
      if (!r.ok) {
        setDiscovery(null);
        setError(t(ERROR_MESSAGE[r.error]));
        return;
      }
      setDiscovery(r.data);
      if (editing.form.escoposPedidos.length === 0) change({ escoposPedidos: r.data.escopos });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const r = await salvarServidorMcpDoAgente(agentId, editing.id, {
        ...editing.form,
        nome: editing.form.nome.trim(),
        endpoint: editing.form.endpoint.trim(),
      }, editing.id ? undefined : editing.idNovo);
      if (!r.ok) {
        setError(t(ERROR_MESSAGE[r.error]));
        return;
      }
      toast.success(t("MCP server saved."));
      setEditing(null);
      setDiscovery(null);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: ServidorNaTela) {
    setBusy(true);
    try {
      const r = await removerServidorMcpDoAgente(agentId, s.id);
      if (!r.ok) {
        setError(t(ERROR_MESSAGE[r.error]));
        return;
      }
  // This server's selections come from the `tool_ids` being edited (they are included on the next save).
      onChangeToolIds(desmarcarServidor(toolIds, s.id));
      toast.success(t("MCP server removed. Customer access to it has been revoked."));
      await reload();
    } finally {
      setBusy(false);
    }
  }

  const f = editing?.form;
  const returnUrl =
    servers?.find((s) => s.id === editing?.id)?.redirectUri ?? discovery?.redirectUri ?? null;
  const offeredScopes = [...new Set([...(discovery?.escopos ?? []), ...(f?.escoposPedidos ?? [])])];
  const limitReached = (servers?.length ?? 0) >= 5;

  return (
    <Card className="space-y-3 p-4" data-testid="servidores-mcp-do-agente">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">{t("Agent MCP servers")}</h3>
          <p className="text-xs text-muted-foreground">
            {t("External systems this agent queries. In OAuth mode, each customer authorizes access to their own account through the link the agent sends in the conversation.")}
          </p>
        </div>
        {!editing ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => open(null)}
            disabled={disabled || limitReached}
            data-testid="adicionar-servidor-mcp"
          >
            {t("Add server")}
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" data-testid="erro-servidor-mcp" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {servers === null ? <p className="text-sm text-muted-foreground">{t("Loading…")}</p> : null}

      {servers !== null && servers.length === 0 && !editing ? (
        <p className="text-sm text-muted-foreground" data-testid="sem-servidores-mcp">
          {t("No MCP server registered for this agent.")}
        </p>
      ) : null}

      {!editing && servers && servers.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {servers.map((s) => (
            <ServerInList
              key={s.id}
              agentId={agentId}
              servidor={s}
              toolIds={toolIds}
              onChangeToolIds={onChangeToolIds}
              disabled={disabled || busy}
              onEditar={() => open(s)}
              onRemover={() => void remove(s)}
            />
          ))}
        </ul>
      ) : null}

      {editing && f ? (
        <div className="space-y-3 border-t border-border pt-3" data-testid="formulario-servidor-mcp">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="mcp-nome">{t("Display name")}</Label>
              <Input id="mcp-nome" value={f.nome} maxLength={80} onChange={(e) => change({ nome: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mcp-modo">{t("Authentication")}</Label>
              <select
                id="mcp-modo"
                data-testid="modo-servidor-mcp"
                value={f.modo}
                onChange={(e) => {
                  setDiscovery(null);
                  change({ modo: e.target.value as Modo, escritaDelegada: false });
                }}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm max-md:min-h-11"
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(MODE_LABEL[m])}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mcp-endpoint">{t("Server address (Streamable HTTP)")}</Label>
            <Input
              id="mcp-endpoint"
              type="url"
              placeholder="https://…/mcp"
              value={f.endpoint}
              onChange={(e) => {
                setDiscovery(null);
                change({ endpoint: e.target.value });
              }}
            />
          </div>

          {f.modo === "chave_estatica" ? (
            <div className="space-y-1">
              <Label htmlFor="mcp-chave">{t("Access key")}</Label>
              <Input
                id="mcp-chave"
                type="password"
  // "new-password": the browser does NOT autofill the CRM's saved password
  // (the "off" value is ignored on password fields — verified on the VPS).
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                placeholder={
                  editing.id && servers?.find((s) => s.id === editing.id)?.chaveLast4
                    ? `•••• ${servers.find((s) => s.id === editing.id)?.chaveLast4} — ${t("leave blank to keep")}`
                    : ""
                }
                value={f.chave}
                onChange={(e) => change({ chave: e.target.value })}
              />
            </div>
          ) : null}

          {f.modo === "oauth_por_contato" ? (
            <div className="space-y-3 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void test()} disabled={busy || f.endpoint.trim() === ""} data-testid="testar-servidor-mcp">
                  {busy ? t("Checking…") : t("Test connection")}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {t("Validates OAuth discovery (RFC 9728 and 8414) and whether the server accepts PKCE S256.")}
                </span>
              </div>
              {discovery ? (
                <dl className="grid gap-1 text-xs" data-testid="resultado-descoberta">
                  <div>
                    <dt className="inline font-medium">{t("Authorization server")}: </dt>
                    <dd className="inline"><code>{discovery.emissor}</code></dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">{t("Automatic client registration")}: </dt>
                    <dd className="inline">{discovery.temRegistroDinamico ? t("yes") : t("no — enter the client_id")}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">{t("Access revocation")}: </dt>
                    <dd className="inline">{discovery.temRevogacao ? t("yes") : t("no — access is only deleted on our side")}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">{t("Hosts this server reaches")}: </dt>
                    <dd className="inline"><code>{discovery.hosts.join(", ")}</code></dd>
                  </div>
                </dl>
              ) : null}

              {offeredScopes.length > 0 ? (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-medium">{t("Scopes requested from the customer")}</legend>
                  <div className="flex flex-wrap gap-2">
                    {offeredScopes.map((e) => (
                      <label key={e} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs max-md:min-h-11">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-primary"
                          checked={f.escoposPedidos.includes(e)}
                          onChange={(ev) =>
                            change({
                              escoposPedidos: ev.target.checked
                                ? [...f.escoposPedidos, e]
                                : f.escoposPedidos.filter((x) => x !== e),
                            })
                          }
                        />
                        <code>{e}</code>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}

              <details className="text-xs">
                <summary className="cursor-pointer font-medium max-md:min-h-11 max-md:py-3.5">{t("Manual OAuth client (optional)")}</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="mcp-client-id">client_id</Label>
                    <Input id="mcp-client-id" value={f.oauthClientId} onChange={(e) => change({ oauthClientId: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="mcp-client-secret">client_secret</Label>
                    <Input id="mcp-client-secret" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={f.oauthClientSecret} onChange={(e) => change({ oauthClientSecret: e.target.value })} />
                  </div>
                  <p className="text-muted-foreground sm:col-span-2">
                    {returnUrl ? (
                      <>
                        {t("Redirect address to register in the authorization server")}:{" "}
                        <code data-testid="endereco-de-retorno-mcp">{returnUrl}</code>
                      </>
                    ) : (
                      t("Click Test connection to see this server's redirect address.")
                    )}
                  </p>
                </div>
              </details>

              <div className="space-y-1">
                <Label htmlFor="mcp-retencao">{t("Keep access after the conversation ends (hours)")}</Label>
                <Input
                  id="mcp-retencao"
                  type="number"
                  min={0}
                  max={720}
                  className="w-28"
                  value={f.retencaoHoras}
                  onChange={(e) => change({ retencaoHoras: Math.max(0, Math.min(720, Number(e.target.value) || 0)) })}
                />
                <p className="text-xs text-muted-foreground">{t("0 = access is revoked as soon as the conversation is closed.")}</p>
              </div>

              <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <div className="flex items-center gap-2">
                  <Switch
                    id="mcp-escrita-delegada"
                    checked={f.escritaDelegada}
                    onCheckedChange={(v) => change({ escritaDelegada: v })}
                    data-testid="escrita-delegada"
                  />
                  <Label htmlFor="mcp-escrita-delegada">{t("Allow actions (write) during the conversation")}</Label>
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {t("When on, tools you mark as Write can act on the customer's account (turn on a device, change an order) during the conversation, with the access the customer authorized. The agent can make mistakes: turn this on only for actions the customer would ask an attendant for, and review the audit log.")}
                </p>
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <Switch id="mcp-ativo" checked={f.ativo} onCheckedChange={(v) => change({ ativo: v })} />
            <Label htmlFor="mcp-ativo">{t("Server active")}</Label>
          </div>

          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()} disabled={busy || f.nome.trim() === "" || f.endpoint.trim() === ""} data-testid="salvar-servidor-mcp">
              {busy ? t("Saving…") : t("Save server")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function ServerInList({
  agentId,
  servidor,
  toolIds,
  onChangeToolIds,
  disabled,
  onEditar,
  onRemover: onRemove,
}: {
  agentId: string;
  servidor: ServidorNaTela;
  toolIds: readonly string[];
  onChangeToolIds: (ids: string[]) => void;
  disabled?: boolean;
  onEditar: () => void;
  onRemover: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Array<{ name: string; description?: string; somenteLeitura?: boolean }> | null>(null);
  const [origem, setOrigem] = useState<"servidor" | "vistas_em_turnos" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [confirmRemoval, setConfirmRemoval] = useState(false);

  const selectedItems = escolhasDoServidor(toolIds, servidor.id);

  async function load() {
    setError(null);
    const r = await listarFerramentasDoServidorMcpDoAgente(agentId, servidor.id);
    if (!r.ok) {
      setError(t(ERROR_MESSAGE[r.error]));
      setList(null);
      return;
    }
    setOrigem(r.data.origem);
    setList(r.data.ferramentas);
  }

  function toggle(name: string, checked: boolean) {
    if (!checked) return onChangeToolIds(desmarcarRemota(toolIds, name, servidor.id));
    if (toolIds.length >= TETO_TOOLS_POR_AGENTE) {
      setError(`${t("You've already turned on")} ${TETO_TOOLS_POR_AGENTE} ${t("capabilities. Turn one off before turning on another.")}`);
      return;
    }
    onChangeToolIds(marcarRemota(toolIds, name, "escrita", servidor.id));
  }

  // What to show: the announced tools plus those already selected (a saved selection stays
  // visible even if no turn has used it yet).
  const names = new Map<string, { description?: string; somenteLeitura?: boolean }>();
  for (const f of list ?? []) names.set(f.name, f);
  for (const e of selectedItems) if (!names.has(e.nome)) names.set(e.nome, {});

  return (
    <li className="rounded-md border border-border p-3" data-testid={`servidor-mcp-${servidor.slug}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">
            {servidor.nome} {!servidor.ativo ? <span className="text-xs text-muted-foreground">({t("inactive")})</span> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(MODE_LABEL[servidor.modo])} · <code>{servidor.hosts[0]}</code> · {selectedItems.length} {t("tools selected")}
            {servidor.escritaDelegada ? ` · ${t("actions allowed in conversation")}` : ""}
          </p>
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => { setOpen(!open); if (!open && list === null) void load(); }} data-testid={`ferramentas-servidor-${servidor.slug}`}>
            {t("Tools")}
          </Button>
          <Button size="sm" variant="outline" disabled={disabled} onClick={onEditar}>
            {t("Edit")}
          </Button>
          {confirmRemoval ? (
            <Button size="sm" variant="destructive" disabled={disabled} onClick={onRemove} data-testid={`confirmar-remover-${servidor.slug}`}>
              {t("Confirm removal")}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setConfirmRemoval(true)}>
              {t("Remove")}
            </Button>
          )}
        </div>
      </div>

      {open ? (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          {servidor.modo === "oauth_por_contato" ? (
            <>
              <p className="text-xs text-muted-foreground">
                {t("This server only lists its tools with a customer's access. The list below is what has already shown up in conversations; you can also type a tool name.")}
              </p>
              <p className="text-xs text-muted-foreground" data-testid="acesso-e-automatico">
                {t("The authorization link is automatic: until the customer authorizes, the agent automatically gets the tool that generates the link. You don't need to select it here.")}
              </p>
            </>
          ) : null}
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          {list !== null && names.size === 0 ? (
            <p className="text-xs text-muted-foreground">
              {origem === "vistas_em_turnos" ? t("No tools seen yet.") : t("The server did not announce any tools.")}
            </p>
          ) : null}
          <ul className="flex flex-col gap-1">
            {[...names.entries()].map(([name, info]) => {
              const marker = marcaDaRemota(toolIds, name, servidor.id);
              return (
                <li key={name} className="flex flex-wrap items-start gap-3 rounded-md border border-border px-3 py-2" data-testid={`ferramenta-mcp-${servidor.slug}-${name}`}>
                  {/* The label forwards taps on the name to the checkbox: alone it is only 16px. */}
                  <label className="flex flex-1 cursor-pointer items-start gap-3 max-md:min-h-11">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                      checked={marker !== null}
                      onChange={(e) => toggle(name, e.target.checked)}
                      disabled={disabled}
                      aria-label={name}
                    />
                    <span className="flex-1 space-y-1">
                      <code className="block font-medium">{`${servidor.slug}__${name}`}</code>
                      {info.description ? <span className="block text-xs text-muted-foreground">{info.description}</span> : null}
                    </span>
                  </label>
                  {marker !== null ? (
                    <select
                      aria-label={`${t("Mark for this tool")}: ${name}`}
                      value={marker}
                      onChange={(e) => onChangeToolIds(marcarRemota(toolIds, name, e.target.value as MarcaRemota, servidor.id))}
                      disabled={disabled}
                      className="rounded-md border border-border bg-background px-2 py-1 text-xs max-md:min-h-11"
                    >
                      {info.somenteLeitura !== false ? <option value="leitura">{t("Read")}</option> : null}
                      <option value="escrita">{t("Write")}</option>
                    </select>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {servidor.modo === "oauth_por_contato" ? (
            <div className="flex gap-2">
              <Input
                value={manual}
                placeholder={t("tool_name")}
                onChange={(e) => setManual(e.target.value)}
                className="h-8 max-w-xs md:text-xs"
                aria-label={t("Tool name")}
              />
              <Button
                size="sm"
                variant="outline"
  // `solicitar_acesso_*` is the tool Deskcomm creates automatically:
  // marking it as belonging to the server only uses one slot in the limit.
                disabled={disabled || !/^[A-Za-z0-9_-]{1,64}$/.test(manual) || manual.startsWith("solicitar_acesso_")}
                onClick={() => {
                  toggle(manual, true);
                  setManual("");
                }}
              >
                {t("Add tool")}
              </Button>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {servidor.escritaDelegada
              ? t("Read only applies when the server also declares the tool as read-only. Write runs in the conversation with the customer's access.")
              : t("Read only applies when the server also declares the tool as read-only. Write does not run during the conversation with the customer.")}
          </p>
        </div>
      ) : null}
    </li>
  );
}
