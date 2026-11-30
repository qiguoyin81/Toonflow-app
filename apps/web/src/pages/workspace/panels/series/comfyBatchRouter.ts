/** Runs at most one task per server. A failed worker is removed from this batch;
 * an already-started task is never assigned to another server. */
export async function routeComfyBatch<T, S>(
  items: readonly T[], servers: readonly S[], concurrency: number | { current: () => number; onChange: (notify: () => void) => () => void },
  run: (item: T, server: S) => Promise<void>, stopped: () => boolean = () => false,
): Promise<{ started: number; unstarted: T[]; failures: { item: T; server: S; error: unknown }[] }> {
  const limit = typeof concurrency === "number" ? () => concurrency : concurrency.current;
  if (!Number.isSafeInteger(limit()) || limit() < 1) throw new Error("并发数无效");
  let next = 0;
  const slots = servers.map(server => ({ server, available: true }));
  const failures: { item: T; server: S; error: unknown }[] = [];
  let working = 0;
  await new Promise<void>(resolve => {
    let unsubscribe: (() => void) | undefined;
    function dispatch() {
      while (!stopped() && next < items.length && working < limit()) {
        const slot = slots.find(candidate => candidate.available);
        if (!slot) break;
        const item = items[next++]!;
        slot.available = false;
        working++;
        void Promise.resolve().then(() => run(item, slot.server)).then(
          () => { slot.available = true; },
          error => { failures.push({ item, server: slot.server, error }); },
        ).finally(() => { working--; dispatch(); });
      }
      if (!working) { unsubscribe?.(); resolve(); }
    }
    if (typeof concurrency !== "number") unsubscribe = concurrency.onChange(dispatch);
    dispatch();
  });
  return { started: next, unstarted: items.slice(next), failures };
}

export function selectComfyServers<T extends { providerId: string; label: string; type: string }>(choice: T, models: readonly T[], configs: unknown, concurrency: number): T[] {
  const isComfy = (id: string) => id === "chenyuComfy" || id.startsWith("comfyServer");
  if (!isComfy(choice.providerId)) return Array.from({ length: concurrency }, () => choice);
  const entries = configs && typeof configs === "object" && !Array.isArray(configs) ? configs as Record<string, unknown> : {};
  const seen = new Set<string>(), result: T[] = [];
  for (const model of [choice, ...models]) {
    if (!isComfy(model.providerId) || model.label !== choice.label || model.type !== choice.type) continue;
    const config = entries[model.providerId];
    const url = config && typeof config === "object" && !Array.isArray(config) ? (config as Record<string, unknown>).baseUrl : undefined;
    if (typeof url !== "string" || !url.trim()) {
      if (model === choice && !seen.has(model.providerId)) { seen.add(model.providerId); result.push(model); }
      continue;
    }
    let key: string;
    try { key = new URL(url.trim()).href.replace(/\/$/, ""); }
    catch { continue; }
    if (!seen.has(key)) { seen.add(key); result.push(model); }
  }
  return result;
}

/** Collapse servers exposing the same fixed workflow into one model option. */
export function collapseComfyModels<T extends { providerId: string; label: string; type: string }>(models: readonly T[], configs: unknown): T[] {
  const entries = configs && typeof configs === "object" && !Array.isArray(configs) ? configs as Record<string, unknown> : {};
  const configured = (model: T) => {
    const config = entries[model.providerId];
    return !!config && typeof config === "object" && !Array.isArray(config) && typeof (config as Record<string, unknown>).baseUrl === "string" && !!((config as Record<string, string>).baseUrl ?? "").trim();
  };
  const result: T[] = [], groups = new Map<string, number>();
  for (const model of models) {
    if (model.providerId !== "chenyuComfy" && !model.providerId.startsWith("comfyServer")) { result.push(model); continue; }
    const key = JSON.stringify([model.type, model.label]);
    const index = groups.get(key);
    if (index === undefined) { groups.set(key, result.length); result.push(model); }
    else if (!configured(result[index]!) && configured(model)) result[index] = model;
  }
  return result;
}
