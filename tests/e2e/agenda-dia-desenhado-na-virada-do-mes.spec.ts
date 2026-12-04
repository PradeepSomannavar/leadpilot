import { test, expect } from "./helpers/test";

import { escolherDiaDesenhado } from "./helpers/agenda-semana-integra";

test.use({ timezoneId: "UTC" });

const ORIGEM = "http://agenda-falsa.test";
const now = new Date("2026-09-27T04:20:00Z");
const SEMANADESENHADA = [
  "2026-10-04",
  "2026-10-05",
  "2026-10-06",
  "2026-10-07",
  "2026-10-08",
  "2026-10-09",
  "2026-10-10",
];

const page = `<!doctype html><html><body><div id="painel"></div>
<button data-testid="mes-seguinte">›</button>
<script>
  const chave = (d) => d.toISOString().slice(0, 10);
  const agora = new Date();
  let mes = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1));
  let horarios = {};
  const pedir = async (m) => {
    horarios = null; pintar();
    const fim = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1, 23, 59));
    const de = m < agora ? agora : m;
    const r = await fetch("/api/v1/agenda/horarios-livres?de=" + de.toISOString() + "&ate=" + fim.toISOString());
    horarios = await r.json(); pintar();
  };
  function pintar() {
    const primeiro = new Date(mes); primeiro.setUTCDate(1 - mes.getUTCDay());
    let html = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(primeiro); d.setUTCDate(primeiro.getUTCDate() + i);
      const doMes = d.getUTCMonth() === mes.getUTCMonth();
      const livre = doMes && !!horarios && !!horarios[chave(d)];
      html += '<button data-testid="dia-' + chave(d) + '" data-disponivel="' + livre + '">' + d.getUTCDate() + "</button>";
    }
    document.getElementById("painel").innerHTML = html;
  }
  document.querySelector('[data-testid="mes-seguinte"]').onclick = () => {
    mes = new Date(Date.UTC(mes.getUTCFullYear(), mes.getUTCMonth() + 1, 1));
    pintar(); // o painel já está no mês novo; os horários ainda são do velho
    setTimeout(() => pedir(mes), 300); // o efeito onMesVisivel troca a chave depois
  };
  pedir(mes);
</script></body></html>`;

test("after 'next month', the day chosen is from the drawn week, not from the transition table", async ({
  page: pageLocal1,
}) => {
  await pageLocal1.clock.setFixedTime(now);
  await pageLocal1.route(`${ORIGEM}/api/v1/agenda/horarios-livres*`, async (route) => {
    const u = new URL(route.request().url());
    const of = new Date(u.searchParams.get("de")!);
    const until = new Date(u.searchParams.get("ate")!);
    const free: Record<string, true> = {};
    for (let d = new Date(Date.UTC(of.getUTCFullYear(), of.getUTCMonth(), of.getUTCDate() + 1)); d < until; d.setUTCDate(d.getUTCDate() + 1)) {
      if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) free[d.toISOString().slice(0, 10)] = true;
    }
    await new Promise((r) => setTimeout(r, 400));
    await route.fulfill({ json: free });
  });
  await pageLocal1.route(`${ORIGEM}/`, (route) => route.fulfill({ contentType: "text/html", body: page }));
  await pageLocal1.goto(`${ORIGEM}/`);

  await expect(pageLocal1.getByTestId("dia-2026-09-28")).toHaveAttribute("data-disponivel", "true");

  expect(await escolherDiaDesenhado(pageLocal1, SEMANADESENHADA)).toBe("2026-10-05");
});
