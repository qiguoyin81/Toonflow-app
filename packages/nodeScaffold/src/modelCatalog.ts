type ModelType = "language" | "media";
type ChatgptIssue = "temporarilyUnavailable" | "authorizationExpired" | "accessDenied";
type CatalogEntry = { models?: unknown[]; pending?: Promise<unknown[]>; expires: number; chatgptIssue?: ChatgptIssue };
function isChatgptModel(model: unknown) {
  return !!model && typeof model === "object" && "providerId" in model && model.providerId === "toonflowChatgpt";
}
type CatalogState = { entries: Map<ModelType, CatalogEntry>; listeners: Set<(type: ModelType) => void> };

const catalogKey = Symbol.for("toonflow.modelCatalog.v1");
const catalogHost = globalThis as typeof globalThis & { [catalogKey]?: CatalogState };
const catalogLifetime = 30000;
// ACT: 独立节点 UMD 与宿主共用一份目录；只在读取、重新激活页面时检查有效期，不后台轮询。
const catalog = catalogHost[catalogKey] ??= createCatalog();

function createCatalog(): CatalogState {
  const state: CatalogState = { entries: new Map(), listeners: new Set() };
  if (typeof window !== "undefined") {
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      for (const [type, entry] of state.entries) {
        if (!entry.pending && entry.expires <= Date.now()) void readNodeModels(type).catch(() => {});
      }
    };
    const invalidate = (event: Event) => {
      if (event.type === "toonflow:plugin-installed" && (event as CustomEvent<{ type?: string }>).detail?.type !== "provider") return;
      invalidateNodeModels("language");
      invalidateNodeModels("media");
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", () => {
      if (state.entries.get("language")?.chatgptIssue === "temporarilyUnavailable") void readNodeModels("language", undefined, true).catch(() => {});
    });
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("toonflow:provider-config-changed", invalidate);
    window.addEventListener("toonflow:plugin-installed", invalidate);
  }
  return state;
}

function announce(type: ModelType) {
  for (const listener of catalog.listeners) listener(type);
}

export function subscribeNodeModels(listener: (type: ModelType) => void) {
  catalog.listeners.add(listener);
  return () => { catalog.listeners.delete(listener); };
}

export function chatgptModelCatalogMessage(): string {
  const entry = catalog.entries.get("language");
  if (entry?.chatgptIssue === "authorizationExpired") return "ChatGPT 授权已过期，请在语言模型设置中重新连接";
  if (entry?.chatgptIssue === "accessDenied") return "ChatGPT 模型访问被拒绝，请检查账号和套餐授权";
  if (entry?.chatgptIssue === "temporarilyUnavailable") return entry.models?.some(isChatgptModel)
    ? "ChatGPT 模型列表暂时无法刷新，已保留上次加载的模型"
    : "ChatGPT 模型列表暂时无法读取，请检查网络后重试";
  return "";
}

export function invalidateNodeModels(type: ModelType) {
  catalog.entries.delete(type);
  announce(type);
}

export async function readNodeModels<T>(type: ModelType, signal?: AbortSignal, fresh = false): Promise<T[]> {
  signal?.throwIfAborted();
  let entry = catalog.entries.get(type);
  if (!entry || !entry.pending && (fresh || entry.expires <= Date.now())) {
    const previous = entry?.models;
    const expired = !!entry && entry.expires <= Date.now();
    const previousIssue = entry?.chatgptIssue;
    const next: CatalogEntry = { models: previous, expires: Infinity, chatgptIssue: previousIssue };
    catalog.entries.set(type, next);
    next.pending = fetch(type === "language" ? "/api/ai/models" : "/api/ai/media/models", {
      cache: "no-store", headers: { "x-toonflow-workspace": "1" }, signal: AbortSignal.timeout(15000),
    }).then(async response => {
      const result = await response.json();
      if (!response.ok || result.code !== 200 || !Array.isArray(result.data)) {
        throw Object.assign(new Error(result.message || "读取模型失败，请稍后重试"), { status: response.status });
      }
      let models: unknown[] = result.data;
      const issue = type === "language" && result.chatgptIssue;
      next.chatgptIssue = issue === "temporarilyUnavailable" || issue === "authorizationExpired" || issue === "accessDenied" ? issue : undefined;
      if (next.chatgptIssue === "temporarilyUnavailable") {
        models = [...models.filter(model => !isChatgptModel(model)), ...(previous?.filter(isChatgptModel) ?? [])];
      }
      return models;
    }).catch(cause => {
      const status = (cause as { status?: number } | null)?.status;
      const transportFailed = cause instanceof TypeError || (cause instanceof Error && cause.name === "TimeoutError") || (status !== undefined && status >= 500);
      if (type !== "language" || !previous?.some(isChatgptModel) || !transportFailed) throw cause;
      next.chatgptIssue = "temporarilyUnavailable";
      return previous;
    }).then(models => {
      next.models = models;
      next.pending = undefined;
      next.expires = Date.now() + (next.chatgptIssue === "temporarilyUnavailable" ? 2000 : catalogLifetime);
      if (catalog.entries.get(type) === next && (previousIssue !== next.chatgptIssue || (previous && (expired || JSON.stringify(previous) !== JSON.stringify(models))))) announce(type);
      return models;
    }).catch(cause => {
      if (catalog.entries.get(type) === next) {
        if (previous) { next.pending = undefined; next.expires = 0; }
        else catalog.entries.delete(type);
      }
      throw cause;
    });
    entry = next;
  }
  const waiting = entry;
  let abort = () => {};
  try {
    const result = waiting.pending ?? Promise.resolve(waiting.models ?? []);
    const models = signal ? await Promise.race([result, new Promise<never>((_resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    })]) : await result;
    signal?.throwIfAborted();
    return catalog.entries.get(type) === waiting ? models as T[] : readNodeModels(type, signal, fresh);
  } finally { signal?.removeEventListener("abort", abort); }
}
