"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { UploadSimple } from "@/lib/ui/icons";

import type { FunilDaLista } from "../_client";

export interface ResumoDaImportacao {
  total_linhas: number;
  criados: number;
  contatos_criados: number;
  erros: { linha: number; motivo: string }[];
  colunas_ignoradas: string[];
}

/** IMPORTAR LEADS — a lista que a empresa já tem, para dentro do funil. */
export function ImportarLeads({
  funis,
  onImportado,
}: {
  funis: FunilDaLista[];
  /** Depois de uma importação aceita. O quadro não precisa (ele mesmo recarrega); a fila do Cold Call sim. */
  onImportado?: () => void;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [funilId, setFunilId] = useState(funis[0]?.id ?? "");
  const [enviando, setEnviando] = useState(false);
  const [resumo, setResumo] = useState<ResumoDaImportacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);

  async function importar(arquivo: File) {
    setEnviando(true);
    setErro(null);
    setResumo(null);
    try {
      const form = new FormData();
      form.append("file", arquivo);
      form.append("pipeline_id", funilId);
      const res = await fetch("/api/v1/leads/import", { method: "POST", body: form });
      const json = (await res.json()) as
        | { data: ResumoDaImportacao }
        | { error?: { message?: string } };
      if (!res.ok || !("data" in json)) {
        setErro(
          ("error" in json ? json.error?.message : undefined) ??
            t("I couldn't read that spreadsheet."),
        );
        return;
      }
      // O resumo fica NA TELA, não num toast que some em quatro segundos: quem
      // importou 300 linhas precisa ler quais foram recusadas e por quê.
      setResumo(json.data);
      onImportado?.();
    } catch {
      setErro(t("I couldn't upload the file."));
    } finally {
      setEnviando(false);
      if (arquivoRef.current) arquivoRef.current.value = "";
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setAberto(true)} data-testid="abrir-importar-leads">
        {t("Import spreadsheet")}
      </Button>

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Import leads from a spreadsheet")}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t(
                "A CSV file with one row per lead. Leads enter the first open stage of the chosen pipeline.",
              )}
            </p>

            <div className="space-y-1.5">
              <Label htmlFor="funil-de-destino">{t("Destination pipeline")}</Label>
              <Select value={funilId} onValueChange={setFunilId}>
                <SelectTrigger id="funil-de-destino">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {funis.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <input
              ref={arquivoRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              data-testid="arquivo-de-leads"
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                if (arquivo) void importar(arquivo);
              }}
            />
            <Button
              className="w-full gap-2"
              disabled={enviando || !funilId}
              onClick={() => arquivoRef.current?.click()}
              data-testid="escolher-planilha"
            >
              <UploadSimple size={16} aria-hidden />
              {enviando ? t("Importing…") : t("Choose the CSV file")}
            </Button>

            {/* Rota de API que devolve o arquivo com `content-disposition:
                attachment` — é download, não navegação de página. */}
            <a
              href="/api/v1/leads/import"
              download="modelo-leads.csv"
              className="block text-xs text-muted-foreground underline"
              data-testid="modelo-de-leads"
            >
              {t("Download template spreadsheet")}
            </a>

            {erro ? (
              <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs font-medium text-destructive">
                {erro}
              </p>
            ) : null}

            {resumo ? (
              <div className="rounded-lg border p-3 text-sm" data-testid="resumo-da-importacao">
                <p className="font-medium">
                  {resumo.criados} {t("leads created")} · {resumo.contatos_criados}{" "}
                  {t("new contacts")} · {resumo.total_linhas} {t("rows in the spreadsheet")}
                </p>
                {resumo.colunas_ignoradas.length > 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("Columns I didn't recognize:")} {resumo.colunas_ignoradas.join(", ")}
                  </p>
                ) : null}
                {resumo.erros.length > 0 ? (
                  <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
                    {resumo.erros.map((e) => (
                      <li key={`${e.linha}-${e.motivo}`}>
                        {t("Row")} {e.linha}: {e.motivo}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
