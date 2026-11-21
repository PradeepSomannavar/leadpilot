import { areAlertsEnabled, getPermission } from "./permission";
import { algumPushLigado, lerPrefs, tiposCalados } from "./prefs";
import { ensureNotifyServiceWorker } from "./service_worker";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function mesmosBytes(a: ArrayBuffer, b: Uint8Array): boolean {
  if (a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}

/** O QUE A INSCRIÇÃO DESTE APARELHO DEU (issue #3116). */
export type SituacaoDaInscricao = "ativo" | "recusado" | "sem_rede" | "ignorado";

/** OS CAMINHOS DE RETORNO EM QUE NADA FOI INSCRITO (issue #3164). */
export const MOTIVOS_DO_APARELHO = [
  "sem_service_worker",
  "sem_vapid",
  "inscricao_incompleta",
  "navegador_recusou",
] as const;

/** QUAIS CAUSAS DE APARELHO DESLIGAM O INTERRUPTOR (#3157, corrigindo a #3164). */
export const MOTIVOS_QUE_DESLIGAM = ["inscricao_incompleta", "navegador_recusou"] as const;

export type MotivoDoAparelho = (typeof MOTIVOS_DO_APARELHO)[number];

export type MotivoDoIgnorado =
  /** A função rodou fora do navegador (SSR): não há inscrição a fazer. */
  | "fora_do_navegador"
  /**
   * Escolha da PESSOA: permissão não concedida, alertas desligados ou o canal
   * de push desligado. Aqui o interruptor está dizendo uma preferência dela, e
   * desligá-lo sozinho seria tirar a escolha da pessoa — a tela NÃO desliga.
   */
  | "preferencia_do_usuario"
  | MotivoDoAparelho;

/**
 * `MotivoDoIgnorado` é o rótulo; este é o teste. Existe para quem chama poder
 * estreitar o tipo (e a frase que a tela mostra) sem reescrever a lista.
 */
export function ehMotivoDoAparelho(motivo: MotivoDoIgnorado): motivo is MotivoDoAparelho {
  return (MOTIVOS_DO_APARELHO as readonly string[]).includes(motivo);
}

export type ResultadoDaInscricao =
  | { situacao: "ativo"; motivo: "" }
  | { situacao: "sem_rede"; motivo: "" }
  /** Frase da recusa (`error.message` da rota), quando o servidor mandou uma. */
  | { situacao: "recusado"; motivo: string }
  | { situacao: "ignorado"; motivo: MotivoDoIgnorado };

function ignorado(motivo: MotivoDoIgnorado): ResultadoDaInscricao {
  return { situacao: "ignorado", motivo };
}

/** O INTERRUPTOR TEM DE VOLTAR A DESLIGAR? (issues #3116 e #3164) */
export function pushNaoEntrega(resultado: ResultadoDaInscricao | undefined | null): boolean {
  if (!resultado) return false;
  if (resultado.situacao === "ativo") return false;
  if (resultado.situacao === "ignorado")
    return (MOTIVOS_QUE_DESLIGAM as readonly string[]).includes(resultado.motivo);
  return true;
}

/**
 * A frase que a rota JÁ devolve na recusa — `fail(...)` responde
 * `{ error: { code, message } }` (`lib/api/wrappers.ts`).
 */
async function motivoDaRecusa(res: Response): Promise<string> {
  try {
    const corpo = (await res.json()) as { error?: { message?: unknown } };
    const mensagem = corpo?.error?.message;
    return typeof mensagem === "string" ? mensagem : "";
  } catch {
    return "";
  }
}

/** Liga a inscrição Web Push depois da permissão. Sem VAPID no servidor, no-op. */
export async function syncPushSubscription(): Promise<ResultadoDaInscricao> {
  if (typeof window === "undefined") return ignorado("fora_do_navegador");
  // A preferência é a fonte: `alerts.enabled` é espelho que `request()` regrava.
  if (getPermission() !== "granted" || !areAlertsEnabled() || !algumPushLigado(lerPrefs()))
    return ignorado("preferencia_do_usuario");
  const reg = await ensureNotifyServiceWorker();
  if (!reg?.pushManager) return ignorado("sem_service_worker");

  let cfg: { data?: { enabled?: boolean; public_key?: string } } | null;
  try {
    cfg = (await fetch("/api/v1/notifications/push").then((r) => r.json())) as typeof cfg;
  } catch {
    // Não deu para LER a configuração: o `fetch` não chegou ao servidor ou a
    // resposta não era JSON (sessão caída, por exemplo).
    return { situacao: "sem_rede", motivo: "" };
  }
  const publicKey = cfg?.data?.public_key;
  if (!cfg?.data?.enabled || !publicKey) return ignorado("sem_vapid");

  const chave = urlBase64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Inscrição feita com OUTRA chave (o par do servidor mudou, por exemplo num
  // backup restaurado sem o .env) nunca mais recebe nada, e o navegador não …
  const chaveDaInscricao = sub?.options.applicationServerKey;
  if (sub && chaveDaInscricao && !mesmosBytes(chaveDaInscricao, chave)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: chave as BufferSource,
      });
    } catch {
      // O navegador recusou CRIAR a inscrição (permissão revogada no meio do
      // caminho, Push desligado no sistema, modo privado):
      return ignorado("navegador_recusou");
    }
  }

  const json = sub.toJSON();
  // Inscrição sem endpoint ou sem as duas chaves é inscrição que nenhum serviço
  // de push aceita: o PUT recusaria, e o interruptor ficaria mentindo.
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
    return ignorado("inscricao_incompleta");

  let res: Response;
  try {
    res = await fetch("/api/v1/notifications/push", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        // Os tipos que este aparelho calou: o servidor não manda esses.
        tipos_calados: tiposCalados(lerPrefs()),
      }),
    });
  } catch {
    // Sem rede o PUT não chegou: o servidor não tem esta inscrição, e o
    // interruptor ligado seria mentira. Não é recusa: o servidor nem respondeu.
    return { situacao: "sem_rede", motivo: "" };
  }
  if (!res.ok) return { situacao: "recusado", motivo: await motivoDaRecusa(res) };
  return { situacao: "ativo", motivo: "" };
}

/**
 * Encerra o push DESTE aparelho: o servidor esquece a inscrição e o navegador
 * cancela a dele.
 */
export async function encerrarPushDesteAparelho(): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
  let sub: PushSubscription | null = null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    sub = (await reg?.pushManager?.getSubscription()) ?? null;
  } catch {
    return; // service worker inacessível: não há inscrição a encerrar
  }
  if (!sub) return;
  try {
    await fetch("/api/v1/notifications/push", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // sem rede: o cancelamento abaixo basta para a faxina do próximo envio
  }
  try {
    await sub.unsubscribe();
  } catch {
    // inscrição já inválida no navegador
  }
}
