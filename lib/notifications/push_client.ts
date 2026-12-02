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

function sameBytes(a: ArrayBuffer, b: Uint8Array): boolean {
  if (a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}


export type SituacaoDaInscricao = "ativo" | "recusado" | "sem_rede" | "ignorado";


export const MOTIVOS_DO_APARELHO = [
  "sem_service_worker",
  "sem_vapid",
  "inscricao_incompleta",
  "navegador_recusou",
] as const;


export const MOTIVOS_QUE_DESLIGAM = ["inscricao_incompleta", "navegador_recusou"] as const;

export type MotivoDoAparelho = (typeof MOTIVOS_DO_APARELHO)[number];

export type MotivoDoIgnorado =

  | "fora_do_navegador"
  /**
   * Escolha da PESSOA: permissão não concedida, alertas desligados ou o canal
   * de push desligado. Aqui o interruptor está dizendo uma preferência dela, e
   * desligá-lo sozinho seria tirar a escolha da pessoa — a tela NÃO desliga.
   */
  | "preferencia_do_usuario"
  | MotivoDoAparelho;


export function ehMotivoDoAparelho(reason: MotivoDoIgnorado): reason is MotivoDoAparelho {
  return (MOTIVOS_DO_APARELHO as readonly string[]).includes(reason);
}

export type ResultadoDaInscricao =
  | { situacao: "ativo"; motivo: "" }
  | { situacao: "sem_rede"; motivo: "" }

  | { situacao: "recusado"; motivo: string }
  | { situacao: "ignorado"; motivo: MotivoDoIgnorado };

function ignored(reason: MotivoDoIgnorado): ResultadoDaInscricao {
  return { situacao: "ignorado", motivo: reason };
}


export function pushNaoEntrega(result: ResultadoDaInscricao | undefined | null): boolean {
  if (!result) return false;
  if (result.situacao === "ativo") return false;
  if (result.situacao === "ignorado")
    return (MOTIVOS_QUE_DESLIGAM as readonly string[]).includes(result.motivo);
  return true;
}


async function reasonOfRefusal(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    const message = body?.error?.message;
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

/** Liga a inscrição Web Push depois da permissão. Sem VAPID no servidor, no-op. */
export async function syncPushSubscription(): Promise<ResultadoDaInscricao> {
  if (typeof window === "undefined") return ignored("fora_do_navegador");

  if (getPermission() !== "granted" || !areAlertsEnabled() || !algumPushLigado(lerPrefs()))
    return ignored("preferencia_do_usuario");
  const reg = await ensureNotifyServiceWorker();
  if (!reg?.pushManager) return ignored("sem_service_worker");

  let cfg: { data?: { enabled?: boolean; public_key?: string } } | null;
  try {
    cfg = (await fetch("/api/v1/notifications/push").then((r) => r.json())) as typeof cfg;
  } catch {


    return { situacao: "sem_rede", motivo: "" };
  }
  const publicKey = cfg?.data?.public_key;
  if (!cfg?.data?.enabled || !publicKey) return ignored("sem_vapid");

  const key = urlBase64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();

  // backup restaurado sem o .env) nunca mais recebe nada, e o navegador não …
  const keyOfEnrollment = sub?.options.applicationServerKey;
  if (sub && keyOfEnrollment && !sameBytes(keyOfEnrollment, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key as BufferSource,
      });
    } catch {
      // O navegador recusou CRIAR a inscrição (permissão revogada no meio do

      return ignored("navegador_recusou");
    }
  }

  const json = sub.toJSON();


  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
    return ignored("inscricao_incompleta");

  let res: Response;
  try {
    res = await fetch("/api/v1/notifications/push", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },

        tipos_calados: tiposCalados(lerPrefs()),
      }),
    });
  } catch {


    return { situacao: "sem_rede", motivo: "" };
  }
  if (!res.ok) return { situacao: "recusado", motivo: await reasonOfRefusal(res) };
  return { situacao: "ativo", motivo: "" };
}


export async function encerrarPushDesteAparelho(): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
  let sub: PushSubscription | null = null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    sub = (await reg?.pushManager?.getSubscription()) ?? null;
  } catch {
    return;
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
