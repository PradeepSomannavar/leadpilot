"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";

import { refreshCredentialsView } from "../_actions";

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
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { credentialsListQueryKey, type CredentialRow, type ServiceProvider } from "@/hooks/ai/useCredentials";
import {
  IDS_COM_CHAVE,
  PROVEDORES_COM_CHAVE,
  PROVEDOR_POR_ASSINATURA,
  type ProvedorComChave,
} from "@/lib/ai/pontos/provedores";
import { IDS_DE_SERVICO, PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import { useT } from "@/hooks/i18n/useT";

/**
 * A frase da casa para o provedor da assinatura — a MESMA que a rota devolve
 * quando alguém tenta cadastrar a conta colando uma chave
 * (`MENSAGEM_ASSINATURA_SO_PELO_LOGIN`, em `lib/ai/credenciais/guardar.ts`).
 * Aqui ela vem antes do POST: a tela já sabe disso sem gastar a volta (#2952).
 */
const MENSAGEM_DA_ASSINATURA =
  "The ChatGPT account isn't registered by pasting a key: it connects through the login button in AI › Credentials.";

const formSchema = z.object({
  // Derivado das listas (`lib/ai/pontos/provedores.ts` e `provedores-de-servico.ts`), como a rota.
  provider: z.enum([...IDS_COM_CHAVE, ...IDS_DE_SERVICO]),
  // Opcional: o leigo cola só a chave. Em branco, o nome vira o do provedor
  // (ver `onSubmit`) — o banco exige um, e a pessoa não precisa inventá-lo.
  label: z.string().trim().max(80),
  // O mínimo de 8 caracteres é cobrado no `onSubmit`: a assinatura do ChatGPT
  // é a única em que NÃO há chave a colar (#2952), então o schema não pode
  // recusá-la antes de o formulário saber de quem se trata.
  api_key: z.string().trim().max(2048),
  /** Só o provedor personalizado (#1642) tem — vira campo quando ele é escolhido. */
  base_url: z.string().trim().max(500),
});

type FormValues = z.infer<typeof formSchema>;

interface CreateResponse {
  data: CredentialRow;
}

interface TestResponse {
  ok: boolean;
  models: string[];
  error: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** O cartão do Jev abre o diálogo já nele; a tela de Credenciais, na Anthropic. */
  providerInicial?: ProvedorComChave;
  /** Chamado depois de gravar, para quem abriu o diálogo fora de Credenciais reler o que mostra. */
  aoSalvar?: () => void;
}

export function AddCredentialDialog({ open, onOpenChange, providerInicial = "anthropic", aoSalvar }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [provider, setProvider] = useState<ProvedorComChave | ServiceProvider>(providerInicial);
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  /** O endereço da API compatível com a OpenAI — só o provedor personalizado tem. */
  const [baseUrl, setBaseUrl] = useState("");
  /** O resultado do teste de conectividade que roda ANTES de salvar. */
  const [conexao, setConexao] = useState<{ ok: boolean; modelos: number; erro: string | null } | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof FormValues, string>>>({});
  const provedor =
    PROVEDORES_COM_CHAVE.find((p) => p.id === provider) ??
    PROVEDORES_DE_SERVICO.find((p) => p.id === provider) ??
    PROVEDORES_COM_CHAVE[0];
  /** A conta do ChatGPT se conecta pelo login, não por chave colada (#2952). */
  const ehAssinatura = provider === PROVEDOR_POR_ASSINATURA;

  const reset = () => {
    setProvider(providerInicial);
    setLabel("");
    setApiKey("");
    setBaseUrl("");
    setConexao(null);
    setErrors({});
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    // A chave curta é cobrada aqui, e não no schema: é o único ponto que
    // sabe se o provedor é o da assinatura, onde nada se cola (#2952).
    if (!ehAssinatura && apiKey.trim().length < 8) {
      setErrors({ api_key: t("Key too short") });
      return;
    }

    if (provider === "custom" && !/^https?:\/\/\S+$/.test(baseUrl.trim())) {
      setErrors({
        base_url: t("Enter the address (base URL) starting with http:// or https://."),
      });
      return;
    }

    const parsed = formSchema.safeParse({ provider, label, api_key: apiKey, base_url: baseUrl });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setErrors({
        provider: flat.provider?.[0] ? t(flat.provider[0]) : undefined,
        label: flat.label?.[0] ? t(flat.label[0]) : undefined,
        api_key: flat.api_key?.[0] ? t(flat.api_key[0]) : undefined,
      });
      return;
    }

    // A assinatura do ChatGPT não tem chave: a credencial nasce do login
    // (PKCE) e a rota recusa a chave colada por desenho
    // (`assinatura_so_pelo_login`). O formulário aceita o campo vazio aqui,
    // mas não inventa um POST para receber a recusa que já está na tela: o
    // caminho é o painel de login, e é ele que a frase diz (#2952).
    if (ehAssinatura) {
      toast.error(t(MENSAGEM_DA_ASSINATURA));
      return;
    }

    // O provedor personalizado é o único em que o ENDEREÇO é escolha do
    // operador, então há algo a provar antes de gravar: sem a rede falando,
    // salvar seria prometer uma integração que ninguém viu funcionar. Os
    // nativos passam por aqui sem nada — o deles é intrínseco e já é provado
    // pela validação em segundo plano.
    if (provider === "custom") {
      setConexao(null);
      const testando = toast.loading(t("Testing the connection with the provider…"));
      try {
        const teste = await apiClient.post<{ data: TestResponse }>("/api/v1/ai/credentials/test", {
          base_url: baseUrl.trim(),
          api_key: apiKey,
        });
        toast.dismiss(testando);
        if (!teste.data.ok) {
          // A tela fica ABERTA com a frase do código, e nada é gravado: o
          // conserto é o campo que está ali, em cima do erro.
          setConexao({ ok: false, modelos: 0, erro: teste.data.error });
          toast.error(t("Couldn't reach this address. Check the base URL and the key."));
          return;
        }
        setConexao({ ok: true, modelos: teste.data.models.length, erro: null });
        toast.success(t("Connection confirmed with the provider."));
      } catch (err) {
        toast.dismiss(testando);
        showApiError(err);
        return;
      }
    }

    setSubmitting(true);
    const validatingToast = toast.loading(t("Credential saved. Validating…"));
    try {
      const { base_url, ...semEndereco } = parsed.data;
      const res = await apiClient.post<CreateResponse>("/api/v1/ai/credentials", {
        ...semEndereco,
        label: parsed.data.label || provedor.rotulo,
        // Só quando é do provedor personalizado: os nativos continuam mandando
        // exatamente o corpo de antes.
        ...(base_url.trim() !== "" ? { base_url: base_url.trim() } : {}),
      });
      toast.dismiss(validatingToast);
      toast.success(t("Credential saved. Validating in the background."));
      reset();
      onOpenChange(false);
      aoSalvar?.();

      // Poll uma vez após ~3s para refletir validated_at no card.
      setTimeout(async () => {
        await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
        const fresh = qc.getQueryData<CredentialRow[]>(credentialsListQueryKey);
        const justCreated = fresh?.find((c) => c.id === res.data.id);
        if (justCreated?.models_available != null) {
          // "modelos" não descreve o catálogo de um serviço de voz — ali o que
          // a chave devolve é a lista de vozes da conta, não modelo de chat.
          const substantivo = PROVEDORES_DE_SERVICO.some((p) => p.id === justCreated.provider)
            ? t("voices available.")
            : t("models available.");
          toast.success(
            `${t("Validated")} — ${justCreated.models_available.length} ${substantivo}`,
          );
        } else if (justCreated?.validation_error) {
          const erro = descreverErroDeValidacao(justCreated.validation_error, justCreated.provider);
          toast.error(
            erro.generico
              ? `${t("Validation failed")} (${justCreated.validation_error}).`
              : t(erro.frase),
          );
        }
      }, 3000);

      await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
      await refreshCredentialsView();
      router.refresh();
    } catch (err) {
      toast.dismiss(validatingToast);
      showApiError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const onOpenChangeWrapped = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChangeWrapped}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Add credential")}</DialogTitle>
          <DialogDescription>
            {t("The key is stored encrypted. Once saved, only the last four characters appear on screen.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cred-provider">{t("Provider")}</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as ProvedorComChave | ServiceProvider)}>
              <SelectTrigger id="cred-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {PROVEDORES_COM_CHAVE.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>{t("Voice services")}</SelectLabel>
                  {PROVEDORES_DE_SERVICO.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t(provedor.quandoUsar)}</p>
            {errors.provider && (
              <p className="text-xs text-destructive">{errors.provider}</p>
            )}
          </div>

          {provider === "custom" && (
            <div className="space-y-2">
              <Label htmlFor="cred-base-url">{t("Address (base URL)")}</Label>
              <Input
                id="cred-base-url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setConexao(null);
                }}
                placeholder={t("Required — e.g., https://your-gateway.example/v1")}
                autoComplete="off"
                required
              />
              {errors.base_url && <p className="text-xs text-destructive">{errors.base_url}</p>}
              {conexao && !conexao.ok && (
                <p className="text-xs text-destructive">
                  {conexao.erro === null
                    ? ""
                    : (() => {
                        const descrito = descreverErroDeValidacao(conexao.erro, provider);
                        return descrito.generico
                          ? `${t("Validation failed")} (${conexao.erro}).`
                          : t(descrito.frase);
                      })()}
                </p>
              )}
              {conexao?.ok && (
                <p className="text-xs text-muted-foreground">
                  {`${t("Connection OK")} — ${conexao.modelos} ${t("models available.")}`}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="cred-label">{t("Name")}</Label>
            <Input
              id="cred-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("Optional — e.g., Clinic key")}
              maxLength={80}
            />
            {errors.label && <p className="text-xs text-destructive">{errors.label}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="cred-key">{t("Key")}</Label>
              {/* Provedor personalizado não tem portal de chave: quem emite é o
                  gateway do próprio operador. O link sumiria com um endereço que
                  não leva a lugar nenhum. */}
              {provider !== "custom" && (
                <a
                  className="text-xs underline underline-offset-4"
                  href={provedor.ondePegarAChave}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("Where to get the key")}
                </a>
              )}
            </div>
            <Input
              id="cred-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={provedor.prefixoDaChave}
              autoComplete="off"
              required={!ehAssinatura}
            />
            {ehAssinatura && (
              <p className="text-xs text-muted-foreground">{t(MENSAGEM_DA_ASSINATURA)}</p>
            )}
            {errors.api_key && (
              <p className="text-xs text-destructive">{errors.api_key}</p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChangeWrapped(false)}
              disabled={submitting}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? t("Saving…") : t("Save and validate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
