import {
  sendTestNotice,
  type TestNoticeDeps,
  type MotivoDoTeste,
  type TestNoticeResult,
} from "@/lib/escalation/aviso-de-teste";

export const MAX_GROUP_WAIT_MS = 5_000;

export type GroupTestResult =
  | { enviado: true }
  | { enviado: false; codigo: MotivoDoTeste; liberaEm?: string };

export type AppointmentTestResult = TestNoticeResult & {
  grupo: GroupTestResult | null;
};

const actuallyWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function fromGroup(r: TestNoticeResult): GroupTestResult {
  if (r.enviado) return { enviado: true };
  return { enviado: false, codigo: r.codigo, ...(r.liberaEm ? { liberaEm: r.liberaEm } : {}) };
}

export async function sendAppointmentNoticeTest(
  deps: TestNoticeDeps,
  entry: {
    organizationId: string;
    channelSessionId: string;
    telefone: string;
    grupo: string | null;
    corpo: NonNullable<Parameters<typeof sendTestNotice>[1]["corpo"]>;
  },
  wait: (ms: number) => Promise<void> = actuallyWait,
): Promise<AppointmentTestResult> {
  const { grupo: group, ...common } = entry;
  const number = await sendTestNotice(deps, common);
  if (!group) return { ...number, grupo: null };

  const inGroup = () => sendTestNotice(deps, { ...common, telefone: group });
  const limit = deps.clock().getTime() + MAX_GROUP_WAIT_MS;
  let r = await inGroup();
  while (!r.enviado && r.codigo === "espacamento" && r.liberaEm) {
    const releaseAt = Date.parse(r.liberaEm);
    if (releaseAt > limit) break;
    await wait(Math.max(0, releaseAt - deps.clock().getTime()));
    r = await inGroup();
  }
  return { ...number, grupo: fromGroup(r) };
}
