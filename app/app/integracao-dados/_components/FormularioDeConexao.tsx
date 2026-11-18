"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  atualizarConexao,
  conexoesExternasQueryKey,
  criarConexao,
  type ConexaoExternaRow,
} from "@/hooks/external-db/useConexoesExternas";
import { useT } from "@/hooks/i18n/useT";
import { LIMITE_FILTROS, LIMITE_LINHAS, LIMITE_RESPOSTA_BYTES } from "@/lib/external-db/limites";

import { ComoCriarAcesso } from "./ComoCriarAcesso";

const MODOS_TLS = [
  { valor: "require", rotulo: "Required (default)" },
  { valor: "verify-full", rotulo: "Verify certificate and host" },
  { valor: "verify-ca", rotulo: "Verify certificate" },
  { valor: "prefer", rotulo: "Prefer TLS" },
  { valor: "disable", rotulo: "No TLS (trusted local network)" },
] as const;

/** "nenhum" é só da tela: vira `null` nos dois campos ao salvar. */
const IDENTIFICADORES = [
  { valor: "nenhum", rotulo: "Not configured" },
  { valor: "phone", rotulo: "Customer phone" },
  { valor: "email", rotulo: "Customer email" },
] as const;
type Identificador = (typeof IDENTIFICADORES)[number]["valor"];

/** Os motores que a API aceita criar. O nome do motor é nome próprio: não passa por `t()`. */
const MOTORES = [
  { valor: "postgres", rotulo: "PostgreSQL", porta: 5432 },
  { valor: "mysql", rotulo: "MySQL", porta: 3306 },
] as const;
type Motor = (typeof MOTORES)[number]["valor"];

/** O tamanho da resposta é gravado em bytes, mas a tela fala em KB. */
const KB = 1024;
const KB_MIN = Math.ceil(LIMITE_RESPOSTA_BYTES.minimo / KB);
const KB_MAX = Math.floor(LIMITE_RESPOSTA_BYTES.maximo / KB);

const schema = z.object({
  label: z.string().trim().min(1, "Required").max(80),
  host: z.string().trim().min(1, "Required").max(255),
  port: z.coerce.number().int().min(1, "Invalid port").max(65535, "Invalid port"),
  database_name: z.string().trim().min(1, "Required").max(128),
  username: z.string().trim().min(1, "Required").max(128),
  password: z.string().max(2048),
  max_rows: z.coerce
    .number()
    .int()
    .min(LIMITE_LINHAS.minimo, "Outside the allowed limit")
    .max(LIMITE_LINHAS.maximo, "Outside the allowed limit"),
  max_filters: z.coerce
    .number()
    .int()
    .min(LIMITE_FILTROS.minimo, "Outside the allowed limit")
    .max(LIMITE_FILTROS.maximo, "Outside the allowed limit"),
  max_response_kb: z.coerce
    .number()
    .int()
    .min(KB_MIN, "Outside the allowed limit")
    .max(KB_MAX, "Outside the allowed limit"),
  customer_key_column: z.string().trim().max(128),
});

interface Props {
  open: boolean;
  onOpenChange: (aberto: boolean) => void;
  /** Presente = editar; ausente = criar. */
  conexao?: ConexaoExternaRow | null;
}

/**
 * O componente é MONTADO a cada abertura (o pai o renderiza condicionalmente),
 * então os `useState` abaixo já nascem com os valores certos — sem `useEffect`
 * sincronizando estado, que causaria render em cascata e é o anti-padrão que o
 * lint do repo acusa.
 */
export function FormularioDeConexao({ open, onOpenChange, conexao }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const editando = Boolean(conexao);

  const [label, setLabel] = useState(conexao?.label ?? "");
  const [host, setHost] = useState(conexao?.host ?? "");
  const [dbType, setDbType] = useState<Motor>(conexao?.db_type ?? "postgres");
  const [port, setPort] = useState(String(conexao?.port ?? (conexao?.db_type === "mysql" ? 3306 : 5432)));
  const [database, setDatabase] = useState(conexao?.database_name ?? "");
  const [username, setUsername] = useState(conexao?.username ?? "");
  // A senha nunca vem do servidor: ela não sai de lá. Em branco ao editar =
  // manter a guardada; vazia é recusada na criação.
  const [password, setPassword] = useState("");
  const [sslMode, setSslMode] = useState<string>(conexao?.ssl_mode ?? "require");
  const [enabled, setEnabled] = useState(conexao?.enabled ?? true);
  const [maxRows, setMaxRows] = useState(String(conexao?.max_rows ?? LIMITE_LINHAS.padrao));
  const [maxFilters, setMaxFilters] = useState(String(conexao?.max_filters ?? LIMITE_FILTROS.padrao));
  const [maxResponseKb, setMaxResponseKb] = useState(
    String(Math.round((conexao?.max_response_bytes ?? LIMITE_RESPOSTA_BYTES.padrao) / KB)),
  );
  const [identificador, setIdentificador] = useState<Identificador>(
    conexao?.customer_key_kind ?? "nenhum",
  );
  const [colunaDoCliente, setColunaDoCliente] = useState(conexao?.customer_key_column ?? "");
  const [salvando, setSalvando] = useState(false);
  const [erros, setErros] = useState<Record<string, string | undefined>>({});

  function trocarMotor(proximo: string) {
    const novo = MOTORES.find((m) => m.valor === proximo);
    const antigo = MOTORES.find((m) => m.valor === dbType);
    if (!novo || !antigo || editando) return;
    setDbType(novo.valor);
    // Só sugere a porta do motor novo se a pessoa ainda não mexeu na do antigo.
    if (port === String(antigo.porta)) setPort(String(novo.porta));
  }

  async function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    setErros({});

    const parsed = schema.safeParse({
      label,
      host,
      port,
      database_name: database,
      username,
      password,
      max_rows: maxRows,
      max_filters: maxFilters,
      max_response_kb: maxResponseKb,
      customer_key_column: colunaDoCliente,
    });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setErros({
        label: flat.label?.[0],
        host: flat.host?.[0],
        port: flat.port?.[0],
        database_name: flat.database_name?.[0],
        username: flat.username?.[0],
        password: flat.password?.[0],
        max_rows: flat.max_rows?.[0],
        max_filters: flat.max_filters?.[0],
        max_response_kb: flat.max_response_kb?.[0],
        customer_key_column: flat.customer_key_column?.[0],
      });
      return;
    }

    if (identificador !== "nenhum" && parsed.data.customer_key_column.length === 0) {
      setErros({ customer_key_column: t("Enter the column name.") });
      return;
    }
    const chaveDoCliente =
      identificador === "nenhum"
        ? { customer_key_column: null, customer_key_kind: null }
        : { customer_key_column: parsed.data.customer_key_column, customer_key_kind: identificador };

    // Ao editar, senha em branco significa "manter a guardada"; ao criar, a
    // senha é obrigatória. A rota recusa o contrário — barrar aqui explica antes.
    if (!editando && parsed.data.password.length === 0) {
      setErros({ password: t("Enter the database password.") });
      return;
    }

    setSalvando(true);
    let destino: string | null = null;
    try {
      if (editando && conexao) {
        await atualizarConexao(conexao.id, {
          label: parsed.data.label,
          host: parsed.data.host,
          port: parsed.data.port,
          database_name: parsed.data.database_name,
          username: parsed.data.username,
          ssl_mode: sslMode,
          enabled,
          max_rows: parsed.data.max_rows,
          max_filters: parsed.data.max_filters,
          max_response_bytes: parsed.data.max_response_kb * KB,
          ...chaveDoCliente,
          ...(parsed.data.password ? { password: parsed.data.password } : {}),
        });
        toast.success(t("Connection updated."));
      } else {
        const criada = await criarConexao({
          db_type: dbType,
          label: parsed.data.label,
          host: parsed.data.host,
          port: parsed.data.port,
          database_name: parsed.data.database_name,
          username: parsed.data.username,
          password: parsed.data.password,
          ssl_mode: sslMode,
          enabled,
          max_rows: parsed.data.max_rows,
          max_filters: parsed.data.max_filters,
          max_response_bytes: parsed.data.max_response_kb * KB,
          ...chaveDoCliente,
        });
        toast.success(t("Connection created. Now choose what the assistant can read."));
        destino = `/app/integracao-dados/${criada.id}?fontes=1`;
      }
      await qc.invalidateQueries({ queryKey: conexoesExternasQueryKey });
      onOpenChange(false);
      if (destino) router.push(destino);
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editando ? t("Edit connection") : t("Connect database")}</DialogTitle>
          <DialogDescription>
            {t(
              "The password is encrypted before saving and is never shown again. The connection is read-only and only accepts TLS by default.",
            )}
          </DialogDescription>
        </DialogHeader>

        {/* `min-w-0`: o DialogContent é grid, e item de grid não encolhe abaixo
            do conteúdo. Sem isto o <pre> do guia (MySQL) alarga o formulário
            além da janela e o overflow-x-auto dele nunca entra em ação. */}
        <form onSubmit={salvar} className="min-w-0 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ext-motor">{t("Database type")}</Label>
            <Select value={dbType} onValueChange={trocarMotor} disabled={editando}>
              <SelectTrigger id="ext-motor">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MOTORES.map((m) => (
                  <SelectItem key={m.valor} value={m.valor}>
                    {m.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {editando && (
              <p className="text-xs text-muted-foreground">
                {t("The database type doesn't change after creation. To switch, delete the connection and create another one.")}
              </p>
            )}
            {dbType === "mysql" && (
              <p className="text-xs text-muted-foreground">
                {t("In MySQL, connect with a read-only user (SELECT only). If it's WordPress, create a view with the data the assistant should see.")}
              </p>
            )}
            <ComoCriarAcesso motor={dbType} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ext-label">{t("Connection name")}</Label>
            <Input
              id="ext-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("E.g.: Subscriptions CRM")}
              maxLength={80}
            />
            {erros.label && <p className="text-xs text-destructive">{erros.label}</p>}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-2">
              <Label htmlFor="ext-host">{t("Host")}</Label>
              <Input
                id="ext-host"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                // `meusistema.com` e não `db.exemplo.com`: a catraca de host de
                // terceiro (tests/unit/branding.test.ts) tem a categoria AMOSTRA
                // fechada, e este domínio já está declarado lá — é a MESMA amostra
                // do campo de webhook. Ensinar o formato não precisa de host novo.
                placeholder="meusistema.com"
              />
              {erros.host && <p className="text-xs text-destructive">{erros.host}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ext-port">{t("Port")}</Label>
              <Input
                id="ext-port"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                inputMode="numeric"
              />
              {erros.port && <p className="text-xs text-destructive">{erros.port}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ext-database">{t("Database")}</Label>
            <Input
              id="ext-database"
              value={database}
              onChange={(e) => setDatabase(e.target.value)}
              placeholder="outro_crm"
            />
            {erros.database_name && (
              <p className="text-xs text-destructive">{erros.database_name}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="ext-user">{t("User")}</Label>
              <Input
                id="ext-user"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="off"
              />
              {erros.username && <p className="text-xs text-destructive">{erros.username}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ext-password">{t("Password")}</Label>
              <Input
                id="ext-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={editando ? t("Saved — fill in only to change it") : undefined}
              />
              {erros.password && <p className="text-xs text-destructive">{erros.password}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ext-ssl">{t("Connection security (TLS)")}</Label>
            <Select value={sslMode} onValueChange={setSslMode}>
              <SelectTrigger id="ext-ssl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODOS_TLS.map((m) => (
                  <SelectItem key={m.valor} value={m.valor}>
                    {t(m.rotulo)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="ext-enabled">{t("Active connection")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("Turn off for the agent to stop using this source without deleting the record.")}
              </p>
            </div>
            <Switch id="ext-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <fieldset className="space-y-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">{t("Customer in conversations")}</legend>
            <p className="text-xs text-muted-foreground">
              {t(
                "In a conversation with a customer, the assistant only reads the rows where this column matches the phone or email of the person talking. Without it, the assistant queries this database in conversations without limiting it to the customer.",
              )}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="ext-key-kind">{t("What identifies the customer")}</Label>
                <Select value={identificador} onValueChange={(v) => setIdentificador(v as Identificador)}>
                  <SelectTrigger id="ext-key-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {IDENTIFICADORES.map((i) => (
                      <SelectItem key={i.valor} value={i.valor}>
                        {t(i.rotulo)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ext-key-column">{t("Column name")}</Label>
                <Input
                  id="ext-key-column"
                  value={colunaDoCliente}
                  onChange={(e) => setColunaDoCliente(e.target.value)}
                  disabled={identificador === "nenhum"}
                  placeholder={identificador === "email" ? "email" : "telefone"}
                  maxLength={128}
                />
                {erros.customer_key_column && (
                  <p className="text-xs text-destructive">{erros.customer_key_column}</p>
                )}
              </div>
            </div>
            {identificador === "phone" && (
              <p className="text-[11px] text-muted-foreground">
                {t("The phone must be stored as digits only, with or without the country code or the + sign (5511999998888, 11999998888 or +5511999998888).")}
              </p>
            )}
          </fieldset>

          <fieldset className="space-y-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">{t("Read limits")}</legend>
            <p className="text-xs text-muted-foreground">
              {t("How much the assistant and the grid can read from this source. Increase it if your process needs more.")}
            </p>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label htmlFor="ext-max-rows">{t("Rows per query")}</Label>
                <Input
                  id="ext-max-rows"
                  value={maxRows}
                  onChange={(e) => setMaxRows(e.target.value)}
                  inputMode="numeric"
                />
                <p className="text-[11px] text-muted-foreground">
                  {LIMITE_LINHAS.minimo}–{LIMITE_LINHAS.maximo}
                </p>
                {erros.max_rows && <p className="text-xs text-destructive">{erros.max_rows}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="ext-max-filters">{t("Filters per query")}</Label>
                <Input
                  id="ext-max-filters"
                  value={maxFilters}
                  onChange={(e) => setMaxFilters(e.target.value)}
                  inputMode="numeric"
                />
                <p className="text-[11px] text-muted-foreground">
                  {LIMITE_FILTROS.minimo}–{LIMITE_FILTROS.maximo}
                </p>
                {erros.max_filters && <p className="text-xs text-destructive">{erros.max_filters}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="ext-max-response">{t("Response for the AI (KB)")}</Label>
                <Input
                  id="ext-max-response"
                  value={maxResponseKb}
                  onChange={(e) => setMaxResponseKb(e.target.value)}
                  inputMode="numeric"
                />
                <p className="text-[11px] text-muted-foreground">
                  {KB_MIN}–{KB_MAX}
                </p>
                {erros.max_response_kb && (
                  <p className="text-xs text-destructive">{erros.max_response_kb}</p>
                )}
              </div>
            </div>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={salvando}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={salvando}>
              {salvando ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
