// Talks to the Python backend when it is running; otherwise the in-browser
// engine (src/engine) produces the same results so the app also works offline.
declare const __OFFLINE__: boolean;

let status: "unknown" | "online" | "offline" = "unknown";
const listeners = new Set<(s: typeof status) => void>();

export function onBackendStatus(fn: (s: typeof status) => void) {
  listeners.add(fn);
  fn(status);
  return () => { listeners.delete(fn); };
}

export async function detectBackend(): Promise<boolean> {
  if (__OFFLINE__ || location.protocol === "file:") { set("offline"); return false; }
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch("/api/health", { signal: ctl.signal });
    clearTimeout(t);
    const ok = r.ok && (await r.json()).status === "ok";
    set(ok ? "online" : "offline");
    return ok;
  } catch {
    set("offline");
    return false;
  }
}

function set(s: typeof status) { status = s; listeners.forEach((f) => f(s)); }
export const backendOnline = () => status === "online";

export async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    let msg = `${r.status}`;
    try { msg = (await r.json()).detail ?? msg; } catch { /* ignore */ }
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return r.json();
}
