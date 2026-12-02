
import { randomId } from "@/lib/random-id";

const IS_HTTP = /^https?:\/\/\S+$/i;

export function resolveServidorDeVideo(
  value: string | undefined | null,
): string | null {
  const url = (value ?? "").trim().replace(/\/+$/, "");
  if (url.length === 0) return null;
  if (!IS_HTTP.test(url)) return null;
  return url;
}

export function servidorDeVideo(): string | null {
  if (typeof window !== "undefined") {
    return resolveServidorDeVideo(window.__PUBLIC_ENV__?.JITSI_SERVER_URL);
  }
  return resolveServidorDeVideo(process.env.JITSI_SERVER_URL);
}

export function novaSala(): string {
  return `sala-${randomId()}`;
}

export function urlDaSala(server: string | null, room: string): string | null {
  if (!server) return null;
  return `${server}/${room}`;
}
