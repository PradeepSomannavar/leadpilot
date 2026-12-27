
import { randomId } from "@/lib/random-id";

const IS_HTTP = /^https?:\/\/\S+$/i;

export function resolveVideoServer(
  value: string | undefined | null,
): string | null {
  const url = (value ?? "").trim().replace(/\/+$/, "");
  if (url.length === 0) return null;
  if (!IS_HTTP.test(url)) return null;
  return url;
}

export function videoServer(): string | null {
  if (typeof window !== "undefined") {
    return resolveVideoServer(window.__PUBLIC_ENV__?.JITSI_SERVER_URL);
  }
  return resolveVideoServer(process.env.JITSI_SERVER_URL);
}

export function newRoom(): string {
  return `sala-${randomId()}`;
}

export function roomUrl(server: string | null, room: string): string | null {
  if (!server) return null;
  return `${server}/${room}`;
}
