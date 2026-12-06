import { setAlertsEnabled } from "./permission";

export const NOTIFY_UI_CATEGORIES = [
  "message",
  "lead_assigned",
  "lead_won",
  "lead_lost",
  "mention",
  "call_inbound",
  // Os dois avisos da Central que vão ao celular e que a pessoa pode calar.
  // Sem saldo no provedor e proposta para revisar não entram:
  "handoff",
  "stage_alert",
] as const;

/**
 * Tipos que só existem no CELULAR: o aviso dentro do app é o da Central, com
 * som próprio (`./sons-da-org.ts`), e a coluna In-app não os governa.
 */
export const MOBILE_ONLY: ReadonlySet<NotifyCategory> = new Set<NotifyCategory>(["handoff", "stage_alert"]);

export type NotifyCategory = (typeof NOTIFY_UI_CATEGORIES)[number];
export type NotifyChannelPref = "in_app" | "push";

export type NotifyPrefs = Record<NotifyCategory, Record<NotifyChannelPref, boolean>>;

const KEY = "notify.prefs.v1";

export function defaultPrefs(): NotifyPrefs {
  let pushMsg = true;
  if (typeof window !== "undefined") {
    try {
      if (window.localStorage.getItem("alerts.enabled") === "0") pushMsg = false;
    } catch {
      // ignore
    }
  }
  return {
    message: { in_app: true, push: pushMsg },
    lead_assigned: { in_app: true, push: true },
    lead_won: { in_app: true, push: true },
    lead_lost: { in_app: true, push: true },
    mention: { in_app: true, push: true },
    call_inbound: { in_app: true, push: true },
    handoff: { in_app: true, push: true },
    stage_alert: { in_app: true, push: true },
  };
}

export function readPrefs(): NotifyPrefs {
  const base = defaultPrefs();
  if (typeof window === "undefined") return base;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = (raw ? JSON.parse(raw) : {}) as Partial<NotifyPrefs>;
    for (const cat of NOTIFY_UI_CATEGORIES) {
      const row = parsed[cat];
      if (!row) continue;
      if (typeof row.in_app === "boolean") base[cat].in_app = row.in_app;
      if (typeof row.push === "boolean") base[cat].push = row.push;
    }
  } catch {
    // JSON inválido — volta ao padrão
  }
  // `alerts.enabled = "0"` é o aparelho fora do push. Antes de cada tipo ter o
  // seu Push, desligar "Nova mensagem" gravava só isto e o `message.push`;
  if (deviceOutsideOfPush()) for (const cat of NOTIFY_UI_CATEGORIES) base[cat].push = false;
  return base;
}

function deviceOutsideOfPush(): boolean {
  try {
    return window.localStorage.getItem("alerts.enabled") === "0";
  } catch {
    return false;
  }
}

/** ═══ POR QUE ISTO É UM EXTERNAL STORE, E NÃO `useState` ═══ */
type PrefsListener = () => void;
const prefsListeners = new Set<PrefsListener>();

export function subscribeToPrefs(listener: PrefsListener): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

// O cache não é otimização: `useSyncExternalStore` compara snapshots com
// `Object.is`, e `lerPrefs()` monta um objeto novo a cada chamada — devolvê-lo …
let prefsAtCache: NotifyPrefs | null = null;

export function getPrefsSnapshot(): NotifyPrefs {
  if (prefsAtCache === null) prefsAtCache = readPrefs();
  return prefsAtCache;
}

const PREFS_OF_SERVER: NotifyPrefs = {
  message: { in_app: true, push: true },
  // Ligação chegando (módulo de telefonia, #677). Entra aqui porque
  // `NotifyPrefs` exige uma linha por tipo:
  call_inbound: { in_app: true, push: true },
  lead_assigned: { in_app: true, push: true },
  lead_won: { in_app: true, push: true },
  lead_lost: { in_app: true, push: true },
  mention: { in_app: true, push: true },
  handoff: { in_app: true, push: true },
  stage_alert: { in_app: true, push: true },
};

/** Sem `window`, `prefsPadrao()` devolve exatamente este valor — congelado aqui. */
export function getServerPrefsSnapshot(): NotifyPrefs {
  return PREFS_OF_SERVER;
}

export function isChannelEnabled(category: NotifyCategory, channel: NotifyChannelPref): boolean {
  return effectivePush(readPrefs(), category, channel);
}

/**
 * Cada tipo liga e desliga o próprio Push. Até 09/11/2026 o de mensagem era o
 * interruptor do aparelho, porque o servidor não separava os tipos:
 */
export function effectivePush(prefs: NotifyPrefs, category: NotifyCategory, channel: NotifyChannelPref): boolean {
  return prefs[category][channel];
}

/** Algum tipo ainda quer o celular? Nenhum → a inscrição do aparelho sai. */
export function isAnyPushEnabled(prefs: NotifyPrefs): boolean {
  return NOTIFY_UI_CATEGORIES.some((cat) => prefs[cat].push);
}

/** Os tipos que este aparelho calou — o que vai para `push_subscriptions.tipos_calados`. */
export function mutedTypes(prefs: NotifyPrefs): NotifyCategory[] {
  return NOTIFY_UI_CATEGORIES.filter((cat) => !prefs[cat].push);
}

export function saveChannel(
  category: NotifyCategory,
  channel: NotifyChannelPref,
  on: boolean,
): NotifyPrefs {
  const next = readPrefs();
  next[category][channel] = on;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  // `alerts.enabled` (o ícone do topo) espelha "este aparelho recebe algum aviso".
  if (channel === "push") setAlertsEnabled(isAnyPushEnabled(next));
  prefsAtCache = next;
  for (const listener of prefsListeners) listener();
  return next;
}
