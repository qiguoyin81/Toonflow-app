type ComfyVideoRequest = VideoRequest & {
  referenceOrder?: ({ type: "image" | "video" | "audio"; index: number } | { type: "firstFrame" | "lastFrame" | "text" })[];
};

type ComfyContext = ProviderContext & { models?: (ProviderModel & { workflowPath?: string; workflowServer?: string })[] };

function serverUrl(context: ComfyContext) {
  const value = context.config.baseUrl;
  if (typeof value !== "string" || !value.trim()) throw new Error("请在供应商设置中填写 ComfyUI 服务器地址");
  const url = new URL(value.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("服务器地址须为不含账号、密码、查询参数的 HTTP(S) 地址");
  return url.href.replace(/\/$/, "");
}

async function canLoadReferenceVideo(context: ComfyContext, signal: AbortSignal) {
  const [engine, loader] = await Promise.all([
    comfyRequest(context, "/object_info/MiniMaxH3ReferenceToVideo", signal).then(response => response.json()),
    comfyRequest(context, "/object_info/VHS_LoadVideo", signal).then(response => response.json()),
  ]);
  const input = engine.MiniMaxH3ReferenceToVideo?.input;
  return !!(input?.optional?.ref_videos ?? input?.required?.ref_videos) && loader.VHS_LoadVideo?.output?.[0] === "IMAGE";
}

async function canLoadReferenceAudio(context: ComfyContext, signal: AbortSignal) {
  const [engine, loader] = await Promise.all([
    comfyRequest(context, "/object_info/MiniMaxH3ReferenceToVideo", signal).then(response => response.json()),
    comfyRequest(context, "/object_info/LoadAudio", signal).then(response => response.json()),
  ]);
  const input = engine.MiniMaxH3ReferenceToVideo?.input;
  return !!(input?.optional?.ref_audios ?? input?.required?.ref_audios) && loader.LoadAudio?.output?.[0] === "AUDIO";
}

function comfyVideoPrompt(request: ComfyVideoRequest) {
  return request.prompt.replace(/\{\{ref (\d+)\}\}/g, (marker, index: string) => {
    const reference = request.referenceOrder?.[Number(index) - 1];
    if (!reference) {
      if (!request.videos?.length && !request.referenceOrder) return marker; // Older image-only prompts remain usable.
      throw new Error("提示词引用缺少素材映射：" + marker);
    }
    if (reference.type === "text") return "参考 " + index;
    if ("index" in reference) {
      const { type, index: item } = reference;
      if (Number.isSafeInteger(item) && item >= 0 && type === "image" && request.images?.[item]) return "<Picture " + (item + 1) + ">";
      if (Number.isSafeInteger(item) && item >= 0 && type === "video" && request.videos?.[item]) return "<Video " + (item + 1) + ">";
      if (Number.isSafeInteger(item) && item >= 0 && type === "audio" && request.audios?.[item]) return "<Audio " + (item + 1) + ">";
    }
    if (reference.type === "firstFrame" && request.firstFrame) return "首帧";
    if (reference.type === "lastFrame" && request.lastFrame) return "尾帧";
    throw new Error("提示词引用的素材不可用：" + marker);
  });
}

async function uploadComfyInput(
  context: ComfyContext, input: MediaInput, mimeType: string, extension: string, limit: number, signal: AbortSignal, label: string,
) {
  let bytes: Uint8Array;
  if (input.type === "binary") bytes = input.data;
  else if (input.type === "base64") bytes = Buffer.from(input.data.replace(/^data:[^,]+,/, ""), "base64");
  else {
    const response = await context.tool.fetch(input.url, { signal });
    if (!response.ok) throw new Error(label + "下载失败：" + response.status);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (!bytes.length || bytes.length > limit) throw new Error(label + "须为 " + Math.round(limit / 1024 / 1024) + " MiB 内的非空文件");
  const name = ["toonflow", Date.now(), Math.random().toString(36).slice(2)].join("") + "." + extension;
  const boundary = "toonflow" + Math.random().toString(36).slice(2);
  // This ComfyUI endpoint saves the uploaded bytes in input/ even when they are a video.
  const header = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"image\"; filename=\"" + name + "\"\r\nContent-Type: " + mimeType + "\r\n\r\n";
  const body = new Blob([header, new Uint8Array(bytes), "\r\n--" + boundary + "--\r\n"]);
  const response = await context.tool.fetch(serverUrl(context) + "/upload/image", {
    method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=" + boundary }, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]), redirect: "error",
  });
  if (!response.ok) throw new Error(label + "上传失败：" + response.status + " " + context.tool.errorMessage(await response.text()));
  const uploaded = await response.json();
  if (uploaded.name !== name || uploaded.type !== "input" || uploaded.subfolder) throw new Error(label + "上传返回无效");
  return name;
}

type WorkflowNode = { id: number; type: string; mode?: number; widgets_values?: unknown[] | Record<string, unknown>; inputs?: { name: string; widget?: { name: string }; link?: number | null }[] };
type SavedWorkflow = { nodes: WorkflowNode[] };

async function readWorkflow(context: ComfyContext, path: string, signal: AbortSignal): Promise<SavedWorkflow> {
  if (!path.endsWith(".json") || path.startsWith("/") || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("工作流路径无效");
  const response = await comfyRequest(context, `/userdata/${encodeURIComponent(`workflows/${path}`)}`, signal);
  const source = await response.text();
  if (source.length > 2_000_000) throw new Error("工作流超过 2 MB，无法读取");
  const workflow = JSON.parse(source);
  if (!workflow || !Array.isArray(workflow.nodes) || workflow.nodes.length > 2000) throw new Error(`工作流格式不支持：${path}`);
  return workflow;
}

function workflowKind(workflow: SavedWorkflow) {
  const has = (id: number, type: string) => workflow.nodes.some(node => node.id === id && node.type === type && (node.mode ?? 0) === 0);
  if (has(265, "MiniMaxH3ReferenceToVideo") && has(397, "SelfLiftH3Sampler") && has(364, "VHS_VideoCombine") && has(192, "UNETLoader")) return "minimaxH3";
  if (has(94, "UNETLoader") && has(95, "LoraLoaderModelOnly") && has(13, "KSampler") && has(49, "SaveImage")) return "mossImage";
  return undefined;
}

async function applySavedWorkflow(context: ComfyContext, modelId: string, kind: string, prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>, signal: AbortSignal) {
  const model = context.models?.find(item => item.id === modelId);
  if (!model?.workflowPath) {
    if (modelId !== kind) throw new Error("工作流模型未找到，请重新获取模型列表");
    return; // ACT: 未刷新目录的旧画布继续使用原适配模板。
  }
  if (model.workflowServer !== serverUrl(context)) throw new Error("服务器地址已变更，请先获取模型列表再生成");
  const workflow = await readWorkflow(context, model.workflowPath, signal);
  if (workflowKind(workflow) !== kind) throw new Error("工作流结构已改变，当前适配无法执行，请重新获取模型列表");
  // ACT: 仅适配已验证的 H3/MOSS 节点布局；复用服务器模型、LoRA、采样参数，输入和裁剪仍由 Toonflow 管理。
  const controlled = new Set(["seed", "noise_seed", "text", "prompt", "width", "height", "length", "aspect_ratio", "megapixels", "frame_rate", "filename_prefix", "save_output", "format", "trim_to_audio", "pingpong", "batch_size"]);
  const sourceIds = kind === "minimaxH3" ? [36, 37, 38, 192, 53, 400, 331, 332, 333, 401, 255, 261, 397, 364] : [2, 7, 94, 95, 19, 13];
  for (const id of sourceIds) {
    const source = workflow.nodes.find(node => node.id === id);
    const target = prompt[String(id)];
    if (!source || source.type !== target?.class_type || (source.mode ?? 0) !== 0) throw new Error(`工作流节点 ${id} 已变化或被旁路，不能安全映射`);
    const widgets = source.widgets_values;
    let index = 0;
    for (const input of source.inputs ?? []) {
      if (!input.widget) continue;
      const value = Array.isArray(widgets) ? widgets[index++] : widgets?.[input.name];
      if (Array.isArray(widgets) && ["seed", "noise_seed"].includes(input.name) && ["fixed", "randomize", "increment", "decrement"].includes(String(widgets[index]))) index++;
      if (controlled.has(input.name) || !(input.name in target.inputs)) continue;
      if (input.link != null) throw new Error(`工作流参数 ${id}.${input.name} 来自额外节点，暂不支持自动映射`);
      if (value !== undefined && !Array.isArray(target.inputs[input.name])) target.inputs[input.name] = value;
    }
  }
  // 服务器模型目录可能给出同名文件的子目录，按唯一文件名补全，避免沿用旧实例路径。
  for (const type of ["UNETLoader", "VAELoader", "CLIPLoader", "LoraLoaderModelOnly"]) {
    const field = ({ UNETLoader: "unet_name", VAELoader: "vae_name", CLIPLoader: "clip_name", LoraLoaderModelOnly: "lora_name" } as Record<string, string>)[type];
    const info = await (await comfyRequest(context, `/object_info/${type}`, signal)).json();
    const names = info[type]?.input?.required?.[field]?.[0];
    if (!Array.isArray(names)) throw new Error(`服务器缺少 ${type} 的模型目录`);
    for (const node of Object.values(prompt).filter(node => node.class_type === type)) {
      const name = node.inputs[field];
      if (typeof name !== "string") throw new Error(`工作流模型文件 ${field} 无效`);
      if (names.includes(name)) continue;
      const matches = names.filter((value: unknown) => typeof value === "string" && value.split("/").pop() === name.split("/").pop());
      if (matches.length !== 1) throw new Error(`服务器缺少模型文件或存在同名文件：${name}`);
      node.inputs[field] = matches[0];
    }
  }
}

async function comfyRequest(context: ComfyContext, path: string, signal: AbortSignal, body?: unknown) {
  const response = await context.tool.fetch(`${serverUrl(context)}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`ComfyUI ${response.status}: ${context.tool.errorMessage(await response.text())}`);
  return response;
}

async function waitForMedia(context: ComfyContext, taskId: string, signal: AbortSignal, mediaType: "image" | "video" = "image"): Promise<MediaAsset[]> {
  while (true) {
    signal.throwIfAborted();
    const history = await (await comfyRequest(context, `/history/${encodeURIComponent(taskId)}`, signal)).json();
    const task = history[taskId];
    if (task?.status?.status_str === "error") {
      const failure = task.status.messages?.find((entry: unknown[]) => entry[0] === "execution_error");
      throw Object.assign(new Error(`ComfyUI 生成失败：${context.tool.errorMessage(failure?.[1]?.exception_message ?? "请检查实例日志")}`), { code: "MEDIA_TASK_FAILED" });
    }
    if (task?.status?.completed) {
      const images = mediaType === "image" ? task.outputs?.["49"]?.images : task.outputs?.["364"]?.gifs?.filter((item: { filename?: string }) => item.filename?.endsWith(".mp4"));
      if (!Array.isArray(images) || !images.length) throw Object.assign(new Error("ComfyUI 已完成但保存节点未返回媒体"), { code: "MEDIA_TASK_FAILED" });
      return Promise.all(images.map(async (image: { filename: string; subfolder: string; type: string }) => {
        if (!image.filename || image.type !== "output") throw new Error("ComfyUI 媒体输出无效");
        const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? "", type: image.type });
        const response = await comfyRequest(context, `/view?${query}`, signal);
        const mimeType = response.headers.get("content-type")?.split(";")[0] ?? "";
        if (!mimeType.startsWith(`${mediaType}/`)) throw new Error("ComfyUI 未返回预期媒体内容");
        return { mediaType, type: "binary" as const, data: new Uint8Array(await response.arrayBuffer()), mimeType };
      }));
    }
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 2000);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) { signal.removeEventListener("abort", abort); abort(); }
    });
  }
}

const h3AspectRatios: Record<string, string> = { "9:16": "9:16 (Portrait Widescreen)", "16:9": "16:9 (Widescreen)", "1:1": "1:1 (Square)", "4:3": "4:3 (Standard)", "3:4": "3:4 (Portrait Standard)" };

export default {
  id: "chenyuComfy",
  label: "ComfyUI · MOSS / MiniMax H3",
  version: "2.6.0",
  readme: "直接适配实例已保存的 MOSS 文生图和 MiniMax H3 文武双全 v2 工作流。MOSS 保留 Base、观澜 LoRA（0.9）、SLG 和 30 步 er_sde，修正 MOSS/ 路径。H3 保留混合模型、原 LoRA、稀疏注意力与 12 步 SelfLift 采样，支持文本或最多 9 张参考图，固定输出带声音的 H.264 MP4。参考图按顺序对应 <Picture 1> 等标记。480p、720p、1080p 按短边和画面比例输出，横屏 16:9 对应 854×480、1280×720、1920×1080，竖屏对调宽高。兼容旧设置：低分辨率为 0.3 百万像素，标准为 1.5 百万像素；24 fps，模型采样按 5+17n 帧对齐，输出时裁去补齐尾帧并同步裁剪音频，保持所选 5/8/12/15 秒时长。支持首尾帧模式：首帧原生编码，尾帧经关键帧节点锚定到最终保留帧；该模式使用原生12步采样，普通参考图保持SelfLift。服务器兼容时支持 MP4 参考视频及最多 3 段独立参考音频，音频编号对应 <Audio 1> 等标记。参考视频音轨不会自动使用，需作为独立音频明确提供。服务器地址可在供应商设置中修改。保存后点击「获取模型」，读取服务器 workflows 目录中已保存的兼容工作流。当前支持既有 MOSS Base 与 MiniMax H3 文武双全 v2 节点布局，读取模型文件、LoRA 和采样参数；提示词、参考图、画幅、时长及裁剪由 Toonflow 控制。任意自定义拓扑、未保存草稿以及首尾帧与参考音频混用尚不支持。修改地址后须重新获取目录，已接单任务须在原服务器恢复。",
  rules: [{ type: "input", field: "baseUrl", title: "ComfyUI 服务器地址", value: "https://b775e96ce2314e63899f4011f4598b7b88.gz13.chenyu.cn", props: { placeholder: "https://你的服务器地址" } }],
  models: [{
    id: "mossImage", label: "MOSS Base · 观澜", type: "image", mode: ["text"],
    imageSizes: ["工作流尺寸"], imageRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    rules: [
      { type: "inputNumber", field: "megapixels", title: "百万像素", value: 3, props: { min: 0.1, max: 3, step: 0.1 } },
      { type: "inputNumber", field: "seed", title: "随机种子（-1 自动）", value: -1, props: { min: -1, max: 9007199254740991, precision: 0 } },
    ],
  }, {
    id: "minimaxH3", label: "MiniMax H3 · 首尾帧 / 参考图", type: "video", mode: ["text", "startEndRequired", ["imageReference:9"]], audio: true, imageRatios: ["9:16", "16:9", "1:1", "4:3", "3:4"],
    durationResolutionMap: [{ duration: [5, 8, 12, 15], resolution: ["480p", "720p", "1080p", "低分辨率", "标准"] }],
    rules: [{ type: "inputNumber", field: "seed", title: "随机种子（-1 自动）", value: -1, props: { min: -1, max: 9007199254740991, precision: 0 } }],
  }],
  async getModels(this: ComfyContext): Promise<ProviderModel[]> {
    const signal = this.signal ?? AbortSignal.timeout(30000);
    const files: unknown = await (await comfyRequest(this, "/userdata?dir=workflows&recurse=true", signal)).json();
    if (!Array.isArray(files) || files.length > 200) throw new Error("工作流目录无效或超过 200 项");
    const models: ProviderModel[] = [];
    let videoReference: boolean | undefined;
    let audioReference: boolean | undefined;
    const reservedIds = new Set(this.models?.filter(model => model.workflowServer === serverUrl(this) && files.includes(model.workflowPath)).map(model => model.id));
    for (const path of files.filter((item): item is string => typeof item === "string" && item.endsWith(".json")).sort()) {
      const kind = workflowKind(await readWorkflow(this, path, signal));
      if (!kind) continue;
      const template: ProviderModel = kind === "minimaxH3"
        ? { id: kind, label: "MiniMax H3", type: "video", mode: ["text", "startEndRequired", ["imageReference:9"]], audio: true, imageRatios: Object.keys(h3AspectRatios), durationResolutionMap: [{ duration: [5, 8, 12, 15], resolution: ["480p", "720p", "1080p", "低分辨率", "标准"] }], rules: [{ type: "inputNumber", field: "seed", title: "随机种子（-1 自动）", value: -1, props: { min: -1, max: 9007199254740991, precision: 0 } }] }
        : { id: kind, label: "MOSS", type: "image", mode: ["text"], imageSizes: ["工作流尺寸"], imageRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"], rules: [{ type: "inputNumber", field: "megapixels", title: "百万像素", value: 3, props: { min: 0.1, max: 3, step: 0.1 } }, { type: "inputNumber", field: "seed", title: "随机种子（-1 自动）", value: -1, props: { min: -1, max: 9007199254740991, precision: 0 } }] };
      if (kind === "minimaxH3") {
        videoReference ??= await canLoadReferenceVideo(this, signal);
        if (videoReference) template.mode = [...(template.mode ?? []), ["imageReference:9", "videoReference:3"]];
        audioReference ??= await canLoadReferenceAudio(this, signal);
        if (audioReference) {
          template.mode = [...(template.mode ?? []), ["imageReference:9", "audioReference:3"]];
          if (videoReference) template.mode.push(["imageReference:9", "videoReference:3", "audioReference:3"]);
        }
      }
      const previous = this.models?.find(model => model.workflowPath === path && model.workflowServer === serverUrl(this));
      const id = previous?.id ?? (!reservedIds.has(kind) && !models.some(model => model.id === kind) ? kind : `${kind}${this.tool.hash(path).toString(16)}`);
      models.push({ ...template, id, label: path.replace(/\.json$/, "").slice(0, 180), workflowPath: path, workflowServer: serverUrl(this) } as ProviderModel);
    }
    if (!models.length) throw new Error("服务器未保存兼容的 MOSS/H3 工作流；请保存到 ComfyUI 工作流目录后再获取。任意自定义节点布局尚不支持自动映射。");
    return models;
  },
  async generateImage(this: ComfyContext, request: ImageRequest): Promise<MediaAsset[]> {
    if (!request.prompt?.trim()) throw new Error("请填写提示词");
    if (request.images?.length || request.mask) throw new Error("此工作流仅支持文生图，不支持参考图或蒙版");
    if (request.n !== undefined && request.n !== 1) throw new Error("此工作流每次生成一张图片");
    if ((request.size && request.size !== "工作流尺寸") || request.quality || (request.outputFormat && request.outputFormat !== "png")) throw new Error("此工作流使用百万像素控制尺寸，输出 PNG，不支持额外画质参数");
    const ratios: Record<string, string> = { "1:1": "1:1 (Square)", "16:9": "16:9 (Widescreen)", "9:16": "9:16 (Portrait Widescreen)", "4:3": "4:3 (Standard)", "3:4": "3:4 (Portrait Standard)" };
    const ratio = ratios[request.ratio ?? "16:9"];
    const megapixels = request.other?.megapixels ?? 3;
    const seed = request.other?.seed ?? -1;
    if (!ratio || typeof megapixels !== "number" || !Number.isFinite(megapixels) || megapixels < 0.1 || megapixels > 3) throw new Error("宽高比或百万像素无效（范围 0.1–3）");
    if (typeof seed !== "number" || !Number.isSafeInteger(seed) || seed < -1) throw new Error("随机种子必须为 -1 或非负安全整数");
    // ACT: 固定适配已确认的有效分支；旁路节点、未连接模型和关闭的提示词优化不提交。
    const prompt = {
      "1": { class_type: "CLIPTextEncode", inputs: { clip: ["7", 0], text: request.prompt } },
      "2": { class_type: "VAELoader", inputs: { vae_name: "flux2-vae.safetensors" } },
      "3": { class_type: "CLIPTextEncode", inputs: { clip: ["7", 0], text: "Low quality, poor resolution, blurry, noisy, pixelated, distorted, deformed, warping, structural errors, incorrect proportions, missing limbs, extra limbs, missing fingers, extra fingers, missing toes, extra toes, body deformities, conjoined bodies, inconsistent artistic style, uncoordinated background, extra elements, chaotic background, face cloning, repeated patterns,rendering errors, smooth and flawless skin," } },
      "4": { class_type: "VAEDecode", inputs: { samples: ["13", 0], vae: ["2", 0] } },
      "7": { class_type: "CLIPLoader", inputs: { clip_name: "qwen3.5/qwen3.5_9b_int8_convrot.safetensors", type: "moss_image", device: "default" } },
      "8": { class_type: "ResolutionSelector", inputs: { aspect_ratio: ratio, megapixels, multiple: 16 } },
      "13": { class_type: "KSampler", inputs: { model: ["19", 0], positive: ["1", 0], negative: ["3", 0], latent_image: ["15", 0], seed: seed === -1 ? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER) : seed, steps: 30, cfg: 3.5, sampler_name: "er_sde", scheduler: "simple", denoise: 1 } },
      "15": { class_type: "EmptyFlux2LatentImage", inputs: { width: ["8", 0], height: ["8", 1], batch_size: 1 } },
      "19": { class_type: "SkipLayerGuidanceDiTSimple", inputs: { model: ["95", 0], double_layers: "", single_layers: "22", start_percent: 0, end_percent: 0.5 } },
      "49": { class_type: "SaveImage", inputs: { images: ["4", 0], filename_prefix: "Toonflow/Moss" } },
      "94": { class_type: "UNETLoader", inputs: { unet_name: "MOSS-Image/moss_image_base_int8_convrot.safetensors", weight_dtype: "default" } },
      "95": { class_type: "LoraLoaderModelOnly", inputs: { model: ["94", 0], lora_name: "MOSS/KOOK-MOSS-Base-观澜.safetensors", strength_model: 0.9 } },
    };
    const signal = AbortSignal.any([...(this.signal ? [this.signal] : []), AbortSignal.timeout(30 * 60_000)]);
    await applySavedWorkflow(this, request.model, "mossImage", prompt, signal);
    const result = await (await comfyRequest(this, "/prompt", signal, { prompt })).json();
    if (typeof result.prompt_id !== "string" || !result.prompt_id) throw new Error(`ComfyUI 未接收任务：${this.tool.errorMessage(result)}`);
    await this.saveTaskData?.({ taskId: result.prompt_id, serverUrl: serverUrl(this) });
    return waitForMedia(this, result.prompt_id, signal);
  },
  async generateVideo(this: ComfyContext, request: ComfyVideoRequest): Promise<MediaAsset[]> {
    if (!request.prompt?.trim()) throw new Error("请填写提示词");
    const videoInputs = request.videos ?? [];
    const audioInputs = request.audios ?? [];
    if (audioInputs.length > 3) throw new Error("最多支持 3 段独立参考音频");
    if (videoInputs.length > 3) throw new Error("最多支持 3 段 MP4 参考视频");
    const frameMode = !!(request.firstFrame || request.lastFrame || request.mode === "startEndRequired");
    if (frameMode && (!request.firstFrame || !request.lastFrame)) throw new Error("首尾帧模式须同时提供首帧和尾帧");
    if (frameMode && (request.images?.length || videoInputs.length || audioInputs.length)) throw new Error("首尾帧模式不能同时使用参考图片、视频或音频");
    if (request.generateAudio === false || request.watermark) throw new Error("此工作流固定生成音视频，不支持关闭音频或添加水印");
    if ((request.images?.length ?? 0) > 9) throw new Error("最多支持 9 张参考图");
    const duration = request.duration ?? 5;
    const resolution = request.resolution ?? "低分辨率";
    const seed = request.other?.seed ?? -1;
    if (![5, 8, 12, 15].includes(duration) || !["480p", "720p", "1080p", "低分辨率", "标准"].includes(resolution)) throw new Error("视频时长或分辨率无效");
    if (typeof seed !== "number" || !Number.isSafeInteger(seed) || seed < -1) throw new Error("随机种子无效");
    const ratios = h3AspectRatios;
    const aspect = request.ratio ?? "16:9";
    if (!Object.hasOwn(ratios, aspect)) throw new Error("当前工作流不支持此宽高比");
    const legacySize = resolution === "低分辨率" || resolution === "标准";
    const [aspectWidth, aspectHeight] = aspect.split(":").map(Number) as [number, number];
    const shortSide = Math.min(aspectWidth, aspectHeight);
    const pixels = Number.parseInt(resolution, 10);
    const output = legacySize ? undefined : {
      width: 2 * Math.round(pixels * aspectWidth / shortSide / 2),
      height: 2 * Math.round(pixels * aspectHeight / shortSide / 2),
    };
    // H3 采样对齐到 32 像素；封装前再恢复所选的成片尺寸。
    const width = output ? Math.ceil(output.width / 32) * 32 : ["252", 0];
    const height = output ? Math.ceil(output.height / 32) * 32 : ["252", 1];
    const signal = AbortSignal.any([...(this.signal ? [this.signal] : []), AbortSignal.timeout(30 * 60_000)]);
    const frames = Math.round(duration * 24);
    const conditioning: Record<string, unknown> = { clip: ["38", 0], vae: ["36", 0], audio_vae: ["37", 0], prompt: comfyVideoPrompt(request), width, height, length: frames + (5 - frames % 17 + 17) % 17, ref_image_size: "match" };
    // ACT: 展开原工作流的 Set/Get 和旁路；仅省略交互预览，不改变启用的采样链路。
    const prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
      "36": { class_type: "VAELoader", inputs: { vae_name: "minimax-h3/minimax_h3_video_vae_int8_convrot.safetensors" } },
      "37": { class_type: "VAELoader", inputs: { vae_name: "minimax-h3/minimax_h3_audio_vae_fp32.safetensors" } },
      "38": { class_type: "CLIPLoader", inputs: { clip_name: "MiniMax/qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors", type: "minimax", device: "default" } },
      "192": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors", weight_dtype: "default" } },
      "53": { class_type: "LoraLoaderModelOnly", inputs: { model: ["192", 0], lora_name: "minimax_h3_dmad_full_dareties_v4_step600_comfy_fro.safetensors", strength_model: 0.8 } },
      "400": { class_type: "LoraLoaderModelOnly", inputs: { model: ["53", 0], lora_name: "MysticXXX_MMH3-V1.safetensors", strength_model: 0.35 } },
      "331": { class_type: "ModelAttentionBackend", inputs: { model: ["400", 0], attention: "comfy kitchen attention" } },
      "332": { class_type: "BlockSparseAttention", inputs: { model: ["331", 0], selection: "sol-attn", "selection.tau": 1.3, start_percent: 0.2, end_percent: 1, dense_blocks: "", min_tokens: 12288, extra_tokens: 256, sink_conditioning: "exact_kv_and_rows", verbose: false } },
      "333": { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["332", 0], shift_video: 12, shift_audio: 3 } },
      "401": { class_type: "MiniMaxChunkFeedForward", inputs: { model: ["333", 0], chunks: 2, seq_threshold: 4096 } },
      "265": { class_type: "MiniMaxH3ReferenceToVideo", inputs: conditioning },
      "328": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["265", 0] } },
      "255": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
      "261": { class_type: "BasicScheduler", inputs: { model: ["401", 0], scheduler: "simple", steps: 12, denoise: 1 } },
      "397": { class_type: "SelfLiftH3Sampler", inputs: { model: ["401", 0], positive: ["265", 0], negative: ["328", 0], vae: ["36", 0], latent_image: ["265", 1], sampler: ["255", 0], sigmas: ["261", 0], seed: seed === -1 ? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER) : seed, cfg: 1, transition_step: 6, lowres_scale: 0.6, rho: 0, w_min: 0.5, w_max: 1, upscaler_model: "h3_upscaler_lms_v0.1.safetensors", highres_tiling: false, upscaler_unload: true, highres_tiling_mode: "global_stream", highres_token_chunk: 4096, highres_weight_cache_gb: 4 } },
      "253": { class_type: "VAEDecode", inputs: { samples: ["397", 0], vae: ["36", 0] } },
      "254": { class_type: "VAEDecodeAudio", inputs: { samples: ["397", 0], vae: ["37", 0] } },
      "402": { class_type: "ImageFromBatch", inputs: { image: ["253", 0], batch_index: 0, length: frames } },
      "403": { class_type: "TrimAudioDuration", inputs: { audio: ["254", 0], start_index: 0, duration } },
      "364": { class_type: "VHS_VideoCombine", inputs: { images: ["402", 0], audio: ["403", 0], frame_rate: 24, loop_count: 0, filename_prefix: "Toonflow/H3", format: "video/h264-mp4", pix_fmt: "yuv420p", crf: 19, save_metadata: true, trim_to_audio: false, pingpong: false, save_output: true } },
    };
    if (output) {
      prompt["405"] = { class_type: "ImageScale", inputs: { image: ["402", 0], upscale_method: "bicubic", width: output.width, height: output.height, crop: "center" } };
      prompt["364"]!.inputs.images = ["405", 0];
    } else {
      prompt["252"] = { class_type: "ResolutionSelector", inputs: { aspect_ratio: ratios[aspect], megapixels: resolution === "低分辨率" ? 0.3 : 1.5, multiple: 32 } };
    }
    await applySavedWorkflow(this, request.model, "minimaxH3", prompt, signal);
    if (videoInputs.length && !await canLoadReferenceVideo(this, signal)) throw new Error("该 ComfyUI 实例缺少 H3 参考视频输入或 VHS 视频加载节点");
    if (audioInputs.length && !await canLoadReferenceAudio(this, signal)) throw new Error("该 ComfyUI 实例缺少 H3 参考音频输入或 LoadAudio 节点");
    if (frameMode) {
      delete conditioning.audio_vae;
      delete conditioning.ref_image_size;
      prompt["265"].class_type = "MiniMaxH3ImageToVideo";
      // ACT: 锚定最终保留帧，而非补齐后的最后帧；保持原24fps和音视频时间轴。
      prompt["404"] = { class_type: "MiniMaxH3AddGuide", inputs: { positive: ["265", 0], latent: ["265", 1], vae: ["36", 0], frame_idx: frames - 1, image: ["511", 0] } };
      prompt["328"].inputs.conditioning = ["404", 0];
      prompt["397"] = { class_type: "KSampler", inputs: { model: ["401", 0], positive: ["404", 0], negative: ["328", 0], latent_image: ["265", 1], seed: seed === -1 ? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER) : seed, steps: 12, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 } };
    }
    const imageInputs = frameMode ? [request.firstFrame!, request.lastFrame!] : request.images ?? [];
    for (const [index, input] of imageInputs.entries()) {
      const mimeType = input.mimeType ?? "image/png";
      const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[mimeType];
      if (!extension) throw new Error("参考图仅支持 PNG、JPEG 或 WebP");
      const name = await uploadComfyInput(this, input, mimeType, extension, 20 * 1024 * 1024, signal, "参考图");
      const id = String(500 + index);
      prompt[id] = { class_type: "LoadImage", inputs: { image: name } };
      if (frameMode) {
        const scaledId = String(510 + index);
        prompt[scaledId] = { class_type: "ImageScale", inputs: { image: [id, 0], upscale_method: "lanczos", width, height, crop: "center" } };
        if (index === 0) conditioning.first_frame = [scaledId, 0];
      } else conditioning[`ref_images.ref_image_${index}`] = [id, 0];
    }
    for (const [index, input] of videoInputs.entries()) {
      if (input.mimeType !== "video/mp4") throw new Error("当前工作流仅支持 MP4 参考视频");
      const name = await uploadComfyInput(this, input, "video/mp4", "mp4", 50 * 1024 * 1024, signal, "参考视频");
      const id = String(520 + index);
      prompt[id] = { class_type: "VHS_LoadVideo", inputs: {
        video: name, force_rate: 24, custom_width: 0, custom_height: 0, frame_load_cap: 360,
        skip_first_frames: 0, select_every_nth: 1, format: "None",
      } };
      conditioning["ref_videos.ref_video_" + index] = [id, 0];
    }
    for (const [index, input] of audioInputs.entries()) {
      const mimeType = input.mimeType ?? "audio/wav";
      const extension = ({ "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/flac": "flac", "audio/ogg": "ogg", "audio/mp4": "m4a" } as Record<string, string>)[mimeType];
      if (!extension) throw new Error("参考音频仅支持 WAV、MP3、FLAC、OGG 或 M4A");
      const name = await uploadComfyInput(this, input, mimeType, extension, 20 * 1024 * 1024, signal, "参考音频");
      const id = String(530 + index);
      prompt[id] = { class_type: "LoadAudio", inputs: { audio: name } };
      conditioning["ref_audios.ref_audio_" + index] = [id, 0];
    }
    const result = await (await comfyRequest(this, "/prompt", signal, { prompt })).json();
    if (typeof result.prompt_id !== "string" || !result.prompt_id) throw new Error(`ComfyUI 未接收任务：${this.tool.errorMessage(result)}`);
    await this.saveTaskData?.({ taskId: result.prompt_id, mediaType: "video", serverUrl: serverUrl(this) });
    return waitForMedia(this, result.prompt_id, signal, "video");
  },
  async resumeTask(this: ComfyContext, data: ProviderTaskData): Promise<MediaAsset[]> {
    if (typeof data.taskId !== "string" || !data.taskId) throw new Error("缺少 ComfyUI 任务编号");
    if (data.serverUrl !== undefined && data.serverUrl !== serverUrl(this)) throw new Error("此任务属于原 ComfyUI 服务器，请恢复原地址后再查询，避免向新服务器重复提交");
    return waitForMedia(this, data.taskId, AbortSignal.any([...(this.signal ? [this.signal] : []), AbortSignal.timeout(30 * 60_000)]), data.mediaType === "video" ? "video" : "image");
  },
} satisfies ProviderDefinition;
