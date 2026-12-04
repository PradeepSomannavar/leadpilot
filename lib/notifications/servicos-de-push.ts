/** Os serviços de push dos navegadores aceitos como destino de uma inscrição. */

/** Host exato. */
const HOSTS = new Set([
  "fcm.googleapis.com", // Chrome, Edge Android, Opera, Samsung Internet
  "updates.push.services.mozilla.com", // Firefox
]);

/** Subdomínio do serviço (o ponto inicial impede `evilpush.apple.com`). */
const SUFFIXES = [
  ".push.apple.com",
  ".notify.windows.com", // Edge no Windows (WNS)
];

export function ehServicoDePushConhecido(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return false;
  return HOSTS.has(url.hostname) || SUFFIXES.some((s) => url.hostname.endsWith(s));
}
