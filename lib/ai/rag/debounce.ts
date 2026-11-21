/** Debounce da indexação, com Redis quando ele existe. */

import { Redis } from "@upstash/redis";
import { env } from "@/lib/env";
import { validarConfigRedisRest } from "@/lib/redis-config";

// Redis client — lazy singleton

let _redis: Redis | null = null;
let _fallbackWarned = false;

/** Teto NOSSO para a ida ao Redis. Ver o cabeçalho: sem ele, a promise não volta. */
const TIMEOUT_MS = 2_000;

function getRedis(): Redis | null {
  if (_redis) return _redis;

  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;

  // Conferir a FORMA antes de construir o cliente: com o valor malformado, cada
  // evento pagaria os 2s do `Promise.race` abaixo para chegar ao mesmo lugar em …
  const config = validarConfigRedisRest(url, token);
  if (!config.ok) {
    if (!_fallbackWarned) {
      console.warn(
        `[rag-debounce] Redis ${config.reason} — using in-memory fallback (NOT safe for multi-instance)`,
      );
      _fallbackWarned = true;
    }
    return null;
  }

  _redis = new Redis({ url, token });
  return _redis;
}

// In-memory fallback

const _memKeys = new Map<string, ReturnType<typeof setTimeout>>();

function memAcquire(key: string, ttlSec: number): boolean {
  if (_memKeys.has(key)) return false;
  const timer = setTimeout(() => {
    _memKeys.delete(key);
  }, ttlSec * 1000);
  _memKeys.set(key, timer);
  return true;
}

function memRelease(key: string): void {
  const timer = _memKeys.get(key);
  if (timer) {
    clearTimeout(timer);
    _memKeys.delete(key);
  }
}

// Public API

/** Attempts to acquire a debounce lock for `key` with a TTL of `ttlSec`. */
export async function acquireDebounce(key: string, ttlSec: number): Promise<boolean> {
  const redis = getRedis();

  if (!redis) {
    return memAcquire(key, ttlSec);
  }

  try {
    // SET NX EX — "OK" quando gravou, null quando a chave já existia.
    const result = await Promise.race([
      redis.set(key, "1", { nx: true, ex: ttlSec }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("debounce_timeout")), TIMEOUT_MS),
      ),
    ]);
    return result === "OK";
  } catch (err) {
    console.warn(
      "[rag-debounce] Redis não respondeu — seguindo SEM debounce (pode indexar duas vezes):",
      err instanceof Error ? err.message : String(err),
    );
    return true;
  }
}

/** Releases a debounce lock early (optional — TTL handles natural cleanup). */
export async function releaseDebounce(key: string): Promise<void> {
  const redis = getRedis();

  if (!redis) {
    memRelease(key);
    return;
  }

  try {
    await Promise.race([
      redis.del(key),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("debounce_timeout")), TIMEOUT_MS),
      ),
    ]);
  } catch {
    // Soltar a trava cedo é otimização: o TTL a solta sozinho. Falhar aqui não
    // pode derrubar quem chamou.
  }
}
