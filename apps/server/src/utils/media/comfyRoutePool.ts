export const COMFY_GROUP_PROVIDER = "comfyGroup";
export const COMFY_H3_MODEL = "minimaxH3";
export type ComfyRoute = { providerId: string; modelId: string; address: string };

export function isComfyH3Route(providerId: string, modelId: string) {
  return (providerId === "chenyuComfy" || providerId.startsWith("comfyServer")) && /^minimaxH3(?:[a-f0-9]+)?$/.test(modelId);
}

/** Probe before submission; accepted tasks stay bound to their saved route. */
export class ComfyRoutePool {
  private active = new Map<string, number>();
  async reserve(routes: readonly ComfyRoute[], signal?: AbortSignal): Promise<{ route: ComfyRoute; release: () => void }> {
    signal?.throwIfAborted();
    const unique = new Map<string, ComfyRoute>();
    for (const route of routes) {
      if (!route.providerId || !route.modelId) continue;
      let address: URL;
      try { address = new URL(route.address); } catch { continue; }
      if (!(["http:", "https:"].includes(address.protocol)) || address.username || address.password || address.search || address.hash) continue;
      const key = address.href.replace(/\/$/, "");
      if (!unique.has(key)) unique.set(key, { ...route, address: key });
    }
    const entries = [...unique.entries()];
    if (!entries.length) throw new Error("没有可用的 ComfyUI 路由，请在媒体模型设置中配置服务器并获取模型");
    const inspected = await Promise.all(entries.map(async ([key, route]): Promise<
      { key: string; route: ComfyRoute; load: number } | { key: string; failure: string }
    > => {
      try {
        const response = await fetch(`${key}/queue`, {
          signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(5000)]),
          redirect: "error",
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`HTTP ${response.status}`);
        }
        const queue: unknown = await response.json();
        if (!queue || typeof queue !== "object" || !("queue_running" in queue) || !("queue_pending" in queue)
          || !Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error("队列响应无效");
        return { key, route, load: queue.queue_running.length + queue.queue_pending.length };
      } catch (cause) {
        return { key, failure: cause instanceof Error ? cause.message : "连接失败" };
      }
    }));
    signal?.throwIfAborted();
    const available = inspected.filter(item => "route" in item);
    if (!available.length) throw new Error(`没有可连接的 ComfyUI 服务器：${inspected.map(item => `${item.key}（${"failure" in item ? item.failure : ""}）`).join("；")}`);
    // Remote queues include accepted local jobs. Avoid double counting those,
    // while reservations cover concurrent requests not yet visible remotely.
    available.sort((a, b) => Math.max(a.load, this.active.get(a.key) ?? 0) - Math.max(b.load, this.active.get(b.key) ?? 0));
    const { key, route } = available[0]!;
    this.active.set(key, (this.active.get(key) ?? 0) + 1);
    let released = false;
    return { route, release: () => {
      if (released) return; released = true;
      const remaining = (this.active.get(key) ?? 1) - 1;
      if (remaining) this.active.set(key, remaining); else this.active.delete(key);
    } };
  }
}

export type ComfyProviderEntry = { id: string; rules?: readonly { field?: unknown; value?: unknown }[]; models: readonly { id: string; type: string; workflowServer?: unknown; mode?: unknown }[] };
export function supportsComfyVideoReference(value: unknown) {
  return Array.isArray(value) && value.some(mode => Array.isArray(mode)
    && mode.some(item => typeof item === "string" && item.startsWith("imageReference:"))
    && mode.some(item => typeof item === "string" && item.startsWith("videoReference:")));
}

export function discoverComfyRoutes(providers: readonly ComfyProviderEntry[], configs: unknown, needsVideoReference = false): ComfyRoute[] {
  const entries = configs && typeof configs === "object" && !Array.isArray(configs) ? configs as Record<string, unknown> : {};
  const routes: ComfyRoute[] = [];
  for (const provider of providers) {
    if (provider.id !== "chenyuComfy" && !provider.id.startsWith("comfyServer")) continue;
    const config = entries[provider.id];
    const configured = config && typeof config === "object" && !Array.isArray(config) ? (config as Record<string, unknown>).baseUrl : undefined;
    const address = typeof configured === "string" ? configured : provider.rules?.find(rule => rule.field === "baseUrl")?.value;
    if (typeof address !== "string" || !address.trim()) continue;
    let normalized: string;
    try { const url = new URL(address.trim()); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) continue; normalized = url.href.replace(/\/$/, ""); } catch { continue; }
    const candidates = provider.models.filter(model => model.type === "video" && isComfyH3Route(provider.id, model.id) && (!needsVideoReference || supportsComfyVideoReference(model.mode)));
    const model = candidates.find(item => item.id === COMFY_H3_MODEL) ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!model || (typeof model.workflowServer === "string" && model.workflowServer !== normalized)) continue;
    routes.push({ providerId: provider.id, modelId: model.id, address: normalized });
  }
  return routes;
}
