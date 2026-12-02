
function withoutBarFinal(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function fetchDoServidor(urlInternal: string, urlPublishes: string): typeof globalThis.fetch {
  const internal = withoutBarFinal(urlInternal);
  const publishes = withoutBarFinal(urlPublishes);

  if (!internal || internal === publishes) {
    return (input, init) => globalThis.fetch(input, init);
  }

  const redirect = (target: string): string => {
    if (target === publishes) return internal;
    if (target.startsWith(`${publishes}/`)) return internal + target.slice(publishes.length);
    return target;
  };

  return (input, init) => {
    if (typeof input === "string") {
      return globalThis.fetch(redirect(input), init);
    }

    if (input instanceof URL) {
      const destination = redirect(input.href);
      return globalThis.fetch(destination === input.href ? input : new URL(destination), init);
    }

    const destinationLocal = redirect(input.url);
    if (destinationLocal === input.url) return globalThis.fetch(input, init);
    return globalThis.fetch(new Request(destinationLocal, input as unknown as RequestInit), init);
  };
}
