export async function cabecalhosQueOProxyEntrega(
  url: string,
  ofBrowser?: Record<string, string>,
): Promise<Headers> {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  const response = await proxy(new NextRequest(url, { headers: ofBrowser }));
  const names = (response.headers.get("x-middleware-override-headers") ?? "").split(",").filter(Boolean);
  const delivered = new Headers();
  for (const name of names) {
    const value = response.headers.get(`x-middleware-request-${name}`);
    if (value !== null) delivered.set(name, value);
  }
  return delivered;
}
