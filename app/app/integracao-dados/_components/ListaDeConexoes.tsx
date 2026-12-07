"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  externalConnectionsQueryKey,
  removeConnection,
  testConnection,
  useExternalConnections,
  type ExternalConnectionRow,
} from "@/hooks/external-db/useConexoesExternas";
import { useT } from "@/hooks/i18n/useT";
import { PencilSimple, Plus, PlugsConnected, Trash } from "@/lib/ui/icons";

import { ConnectionForm } from "./FormularioDeConexao";
import { TestNotice } from "./AvisoDoTeste";

interface Props {
  initialData: ExternalConnectionRow[];
  canWrite: boolean;
}

function EstadoDaConexao({ conexao }: { conexao: ExternalConnectionRow }) {
  const t = useT();
  if (!conexao.enabled) {
    return <Badge variant="secondary">{t("Disabled")}</Badge>;
  }
  if (conexao.last_test_ok === true) {
    return <Badge variant="success">{t("Connected")}</Badge>;
  }
  if (conexao.last_test_ok === false) {
    return <Badge variant="error">{t("Failed on last test")}</Badge>;
  }
  return <Badge variant="outline">{t("Not tested")}</Badge>;
}

function ResumoDasFontes({ conexao, canWrite }: { conexao: ExternalConnectionRow; canWrite: boolean }) {
  const t = useT();
  if (conexao.source_mode === "all") {
    return <p className="text-xs text-muted-foreground">{t("Everything allowed")}</p>;
  }
  if (conexao.sources_count === 0) {
    return (
      <p className="text-xs text-amber-700 dark:text-amber-400">
        {t("The assistant doesn't see anything in this database yet.")}{" "}
        {canWrite && (
          <Link href={`/app/integracao-dados/${conexao.id}?fontes=1`} className="underline">
            {t("Choose what it can read")}
          </Link>
        )}
      </p>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      {conexao.sources_count === 1 ? t("1 table allowed") : `${conexao.sources_count} ${t("tables allowed")}`}
    </p>
  );
}

export function ConnectionsList({ initialData, canWrite }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const { data } = useExternalConnections({ initialData });
  const [formAberto, setFormAberto] = useState(false);
  const [emEdicao, setEmEdicao] = useState<ExternalConnectionRow | null>(null);
  const [paraRemover, setParaRemover] = useState<ExternalConnectionRow | null>(null);
  const [testando, setTestando] = useState<string | null>(null);

  const conexoes = data ?? [];

  async function testar(conexao: ExternalConnectionRow) {
    setTestando(conexao.id);
    try {
      const resultado = await testConnection(conexao.id);
      if (resultado.ok) {
        toast.success(t("Connection successful."));
        if (resultado.aviso) {
          toast.warning(t("The test passed, but there's a warning about this database's user. See it on the connection card."));
        }
        if (canWrite && conexao.source_mode === "list" && conexao.sources_count === 0) {
          // Conexão nova que acabou de passar no teste: o passo que falta é escolher o que o assistente lê.
          router.push(`/app/integracao-dados/${conexao.id}?fontes=1`);
        }
      } else {
        toast.error(resultado.erro ? t(resultado.erro) : t("Couldn't connect."));
      }
      await qc.invalidateQueries({ queryKey: externalConnectionsQueryKey });
    } catch (err) {
      showApiError(err);
    } finally {
      setTestando(null);
    }
  }

  async function remover() {
    if (!paraRemover) return;
    try {
      await removeConnection(paraRemover.id);
      toast.success(t("Connection removed."));
      await qc.invalidateQueries({ queryKey: externalConnectionsQueryKey });
    } catch (err) {
      showApiError(err);
    } finally {
      setParaRemover(null);
    }
  }

  function abrirNova() {
    setEmEdicao(null);
    setFormAberto(true);
  }

  function abrirEdicao(conexao: ExternalConnectionRow) {
    setEmEdicao(conexao);
    setFormAberto(true);
  }

  if (conexoes.length === 0) {
    return (
      <>
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <PlugsConnected size={28} aria-hidden className="text-muted-foreground" />
          <h2 className="font-medium">{t("No external database connected yet")}</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            {t(
              "When your other system stores its data in a PostgreSQL or MySQL database, connect it here and the agent starts answering with that data — order, subscription, enrollment, balance.",
            )}
          </p>
          {canWrite && (
            <Button className="mt-1" onClick={abrirNova}>
              <Plus size={14} aria-hidden className="mr-2" /> {t("Connect database")}
            </Button>
          )}
        </Card>

        {formAberto && (
          <ConnectionForm open onOpenChange={setFormAberto} conexao={emEdicao} />
        )}
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-muted-foreground">
          {conexoes.length === 1 ? t("1 connection") : `${conexoes.length} ${t("connections")}`}
        </h2>
        {canWrite && (
          <Button size="sm" onClick={abrirNova}>
            <Plus size={14} aria-hidden className="mr-2" /> {t("New connection")}
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {conexoes.map((conexao) => (
          <Card key={conexao.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <Link
                  href={`/app/integracao-dados/${conexao.id}`}
                  className="truncate font-medium hover:underline"
                >
                  {conexao.label}
                </Link>
                <EstadoDaConexao conexao={conexao} />
                <Badge variant="outline">{conexao.db_type === "mysql" ? "MySQL" : "PostgreSQL"}</Badge>
              </div>
              <p className="truncate text-sm text-muted-foreground">
                {conexao.host}:{conexao.port}/{conexao.database_name} · {conexao.username}
              </p>
              {conexao.last_test_ok === false && conexao.last_test_error && (
                <p className="truncate text-xs text-destructive">{conexao.last_test_error}</p>
              )}
              <TestNotice aviso={conexao.last_test_aviso} />
              <ResumoDasFontes conexao={conexao} canWrite={canWrite} />
              {!conexao.customer_key_column && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {t(
                    "In conversations, the assistant queries this database without limiting it to the customer who is talking. Choose, in Edit, the column that identifies the customer.",
                  )}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link href={`/app/integracao-dados/${conexao.id}`}>{t("Explore")}</Link>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={testando === conexao.id}
                onClick={() => testar(conexao)}
              >
                {testando === conexao.id ? t("Testing…") : t("Test")}
              </Button>
              {canWrite && (
                <>
                  <Button variant="ghost" size="icon" aria-label={t("Edit")} onClick={() => abrirEdicao(conexao)}>
                    <PencilSimple size={16} aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("Remove")}
                    onClick={() => setParaRemover(conexao)}
                  >
                    <Trash size={16} aria-hidden />
                  </Button>
                </>
              )}
            </div>
          </Card>
        ))}
      </div>

      {formAberto && <ConnectionForm open onOpenChange={setFormAberto} conexao={emEdicao} />}

      <AlertDialog open={paraRemover !== null} onOpenChange={(aberto) => !aberto && setParaRemover(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Remove this connection?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "The saved password is deleted and the agent stops being able to see that database. The source database isn't touched — only the connection from here.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remover}>{t("Remove")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
