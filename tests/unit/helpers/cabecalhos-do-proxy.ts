export async function cabecalhosQueOProxyEntrega(
  url: string,
  doNavegador?: Record<string, string>,
): Promise<Headers> {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  const resposta = await proxy(new NextRequest(url, { headers: doNavegador }));
  const nomes = (resposta.headers.get("x-middleware-override-headers") ?? "").split(",").filter(Boolean);
  const entregues = new Headers();
  for (const nome of nomes) {
    const valor = resposta.headers.get(`x-middleware-request-${nome}`);
    if (valor !== null) entregues.set(nome, valor);
  }
  return entregues;
}
