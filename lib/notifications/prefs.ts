import { setAlertsEnabled } from "./permission";

export const NOTIFY_UI_CATEGORIES = [
  "message",
  "lead_assigned",
  "lead_won",
  "lead_lost",
  "mention",
  "call_inbound",
  "handoff",
  "stage_alert",
] as const;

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

type PrefsListener = () => void;
const prefsListeners = new Set<PrefsListener>();

export function subscribeToPrefs(listener: PrefsListener): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

let prefsAtCache: NotifyPrefs | null = null;

export function getPrefsSnapshot(): NotifyPrefs {
  if (prefsAtCache === null) prefsAtCache = readPrefs();
  return prefsAtCache;
}

const PREFS_OF_SERVER: NotifyPrefs = {
  message: { in_app: true, push: true },
  call_inbound: { in_app: true, push: true },
  lead_assigned: { in_app: true, push: true },
  lead_won: { in_app: true, push: true },
  lead_lost: { in_app: true, push: true },
  mention: { in_app: true, push: true },
  handoff: { in_app: true, push: true },
  stage_alert: { in_app: true, push: true },
};

export function getServerPrefsSnapshot(): NotifyPrefs {
  return PREFS_OF_SERVER;
}

export function isChannelEnabled(category: NotifyCategory, channel: NotifyChannelPref): boolean {
  return effectivePush(readPrefs(), category, channel);
}

export function effectivePush(prefs: NotifyPrefs, category: NotifyCategory, channel: NotifyChannelPref): boolean {
  return prefs[category][channel];
}

export function isAnyPushEnabled(prefs: NotifyPrefs): boolean {
  return NOTIFY_UI_CATEGORIES.some((cat) => prefs[cat].push);
}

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
  if (channel === "push") setAlertsEnabled(isAnyPushEnabled(next));
  prefsAtCache = next;
  for (const listener of prefsListeners) listener();
  return next;
}
