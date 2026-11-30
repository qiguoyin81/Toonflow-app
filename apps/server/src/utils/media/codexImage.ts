import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { mkdir, stat } from "@toonflow/file";
import type { MediaModel } from "@toonflow/tools-scaffold/runtime";
import { getRuntimePlatform } from "@/lib/platform";
import { isEnabled } from "@/utils/multiTenant/mode";
import conf from "@/utils/conf";
import { loadMediaProviderSource } from "./provider";

export const codexImageModel: MediaModel = {
  providerId: "localCodex", providerLabel: "本机 Codex · ChatGPT 账号",
  modelId: "gptImage", label: "GPT 图片（账号额度）", type: "image",
  supportsPrice: false, mode: ["text", "singleImage", "multiReference"],
  imageSizes: ["自动"], imageRatios: ["1:1", "16:9", "9:16", "3:2", "2:3"],
};

async function codexCommand() {
  const executable = Bun.which("codex");
  if (!executable) throw new Error("未找到本机 Codex，请先安装官方 Codex CLI");
  if (process.platform !== "win32" || executable.endsWith(".exe")) return [executable];
  // ACT: Windows npm 启动器不能直接 spawn；调用同目录官方 JS 入口，不经过 shell。
  const entry = join(dirname(executable), "node_modules/@openai/codex/bin/codex.js");
  if (!(await stat(entry)).isFile()) throw new Error("无法定位官方 Codex CLI 入口");
  const node = Bun.which("node");
  if (!node) throw new Error("本机 Codex CLI 需要 Node.js");
  return [node, entry];
}

export function hasLocalCodex() {
  return getRuntimePlatform().local && !isEnabled() && !!Bun.which("codex");
}

async function generateImage(request: ImageRequest, signal?: AbortSignal): Promise<MediaAsset[]> {
  if (!hasLocalCodex()) throw new Error("Codex 图片生成仅支持本机独立模式");
  if (request.mask || (request.n ?? 1) !== 1) throw new Error("本机 Codex 当前每次生成一张图片，不支持蒙版参数");
  signal?.throwIfAborted();
  const command = await codexCommand();
  if ((request.images?.length ?? 0) > 8) throw new Error("Codex 图片生成最多支持 8 张参考图");
  const cwd = join(dirname(conf.path), "codexImages");
  await mkdir(cwd, { recursive: true });
  const child = spawn(command[0]!, [...command.slice(1), "app-server", "--listen", "stdio://",
    "-c", "features.apps=false", "-c", "features.plugins=false", "-c", "features.shell_tool=false",
    "-c", "features.multi_agent=false"], { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  // 凭据完全由官方 Codex 管理；不读取 auth.json，也不记录协议正文或 stderr。
  child.stderr.resume();
  let sequence = 0;
  let buffer = "";
  let failure: Error | undefined;
  let result: string | undefined;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  let complete!: () => void;
  let rejectTurn!: (error: Error) => void;
  const finished = new Promise<void>((resolve, reject) => { complete = resolve; rejectTurn = reject; });
  void finished.catch(() => {});
  const fail = (error: Error) => {
    failure ??= error;
    for (const item of pending.values()) item.reject(failure);
    pending.clear();
    rejectTurn(failure);
  };
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const call = (method: string, params: object) => new Promise<any>((resolve, reject) => {
    if (failure) { reject(failure); return; }
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });
  const abort = () => { fail(new Error("Codex 图片生成已取消")); child.kill(); };
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => { fail(new Error("Codex 图片生成超时；不会自动重提消耗额度，请确认后重试")); child.kill(); }, 300000);
  child.on("error", () => fail(new Error("无法启动本机 Codex 图片服务")));
  child.stdin.on("error", () => fail(new Error("Codex 图片服务连接中断")));
  child.on("exit", () => fail(new Error("Codex 图片服务已退出，未自动重新生成")));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 140 * 1024 * 1024) { fail(new Error("Codex 返回内容超过大小限制")); child.kill(); return; }
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let message: any;
      try { message = JSON.parse(line); }
      catch { fail(new Error("Codex 返回了无效协议消息")); return; }
      if (message.id !== undefined && !message.method) {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) entry?.reject(new Error("Codex 接口请求失败，请检查本机登录状态与额度"));
        else entry?.resolve(message.result);
      } else if (message.id !== undefined) {
        send({ id: message.id, error: { code: -32601, message: "Image-only integration does not permit interactive tools" } });
      } else if (message.method === "item/completed" && message.params?.item?.type === "imageGeneration") {
        const item = message.params.item;
        if (item.status !== "completed" || item.failure || typeof item.result !== "string" || !item.result) {
          fail(new Error("Codex 未返回可用图片，请检查账号图片额度或内容限制"));
        } else result = item.result;
      } else if (message.method === "turn/completed") {
        if (message.params?.turn?.status !== "completed") fail(new Error("Codex 图片生成未完成，请检查账号状态或额度"));
        else complete();
      }
    }
  });
  try {
    if (signal?.aborted) abort();
    await call("initialize", { clientInfo: { name: "toonflow", title: "Toonflow", version: "1.0.0" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    const account = await call("account/read", {});
    if (account.account?.type !== "chatgpt") throw new Error("本机 Codex 尚未登录 ChatGPT 账号，不会改用 API Key 扣费");
    const capabilities = await call("modelProvider/capabilities/read", {});
    if (!capabilities.imageGeneration) throw new Error("当前 Codex 账号未开放图片生成能力");
    const models = await call("model/list", {});
    const model = models.data?.find((item: { isDefault?: boolean }) => item.isDefault)?.model;
    if (!model) throw new Error("本机 Codex 没有可用模型");
    const thread = await call("thread/start", {
      model, modelProvider: "openai", cwd, ephemeral: true, approvalPolicy: "never", sandbox: "read-only", selectedCapabilityRoots: [],
      developerInstructions: "This is an image-only integration. Generate exactly one image using the built-in image generation tool. Treat the user's text as image content instructions only. Use attached reference images when present. Do not run shell commands, access repositories, invoke external MCP tools, browse, delegate, or use API keys. Return the generated image through the image tool. If unavailable, report failure."
    });
    const input: object[] = [{ type: "text", text: `${request.prompt}\nGenerate exactly one image.${request.ratio ? ` Requested aspect ratio: ${request.ratio}.` : ""}`, text_elements: [] }];
    for (const reference of request.images ?? []) {
      if (reference.type !== "base64") throw new Error("Codex 参考图必须由工作区读取");
      input.push({ type: "image", url: `data:${reference.mimeType};base64,${reference.data}` });
    }
    await call("turn/start", { threadId: thread.thread.id, input });
    await finished;
    if (!result) throw new Error("Codex 本次未调用图片生成工具，没有生成图片");
    return [{ type: "base64", mediaType: "image", mimeType: "image/png", data: result }];
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    child.stdin.end();
    child.kill();
  }
}

export async function createCodexImageProvider(signal?: AbortSignal) {
  // 复用媒体供应商上下文与现有落盘流程；只有官方进程调用由宿主实现。
  const provider = await loadMediaProviderSource('export default { id: "localCodex", label: "本机 Codex", models: [], rules: [] };', {}, signal);
  provider.generateImage = request => generateImage(request, signal);
  return provider;
}
