<template>
  <nodeSkeleton v-bind="nodeProps" :style="{ width: '480px' }">
    <div class="sceneryPanel nodrag nopan nowheel" @dblclick.stop @keydown.stop>
      <label>上传提示词 <input type="file" accept=".txt,.md,text/plain,text/markdown" :disabled="busy" aria-label="上传风景提示词" @change="importPrompt" /></label>
      <el-input v-model="data.source" type="textarea" :rows="4" :maxlength="30000" :disabled="busy" aria-label="原始风景提示词" />
      <el-select v-model="data.model" :disabled="busy" aria-label="风景文字模型">
        <el-option v-for="model in models" :key="getNodeModelKey(model)" :value="getNodeModelKey(model)" :label="`${model.providerLabel} · ${model.label}`" />
      </el-select>
      <div class="settingsRow">
        <label>镜头数 <el-input-number v-model="data.count" :min="1" :max="8" :precision="0" :disabled="busy" aria-label="镜头数量" /></label>
        <label>每镜头秒数 <el-select v-model="data.duration" :disabled="busy" aria-label="镜头时长"><el-option v-for="value in [5, 8, 12, 15]" :key="value" :value="value" :label="`${value} 秒`" /></el-select></label>
        <label>画幅 <el-select v-model="data.ratio" :disabled="busy" aria-label="风景画幅"><el-option v-for="value in ['16:9', '9:16', '1:1']" :key="value" :value="value" :label="value" /></el-select></label>
      </div>
      <el-button :disabled="busy || !data.source.trim()" @click="start('optimize')">优化提示词</el-button>
      <el-input v-if="data.optimized" v-model="data.optimized" type="textarea" :rows="5" :maxlength="30000" :disabled="busy" aria-label="优化后的风景提示词" />
      <el-button :disabled="busy || !data.optimized.trim()" @click="start('outline')">生成分场大纲与 H3 提示词</el-button>
      <p v-if="stale && data.scenes.length" class="hint">输入或设置已变化，请重新生成大纲；已有素材保留。</p>
      <section v-for="(scene, index) in data.scenes" :key="scene.id" class="sceneCard">
        <strong>{{ index + 1 }}. {{ scene.title }} · {{ scene.duration }} 秒</strong>
        <p>{{ scene.landscape }}</p><p>{{ scene.camera }} · {{ scene.motion }}</p><p>{{ scene.lighting }} · {{ scene.sound }}</p>
        <details><summary>场景图片提示词</summary><p>{{ scene.imagePrompt }}</p></details>
        <details><summary>MiniMax H3 提示词</summary><p>{{ scene.videoPrompt }}</p></details>
        <span>{{ scene.asset ? '场景图已保存' : '尚未生成场景图' }}</span>
      </section>
      <el-button :disabled="busy || (!pendingRecovery && (!data.scenes.length || stale))" @click="start('assets')">{{ pendingRecovery ? '复查场景图片任务' : '生成缺少的场景资产并展开画布' }}</el-button>
      <p class="hint">图片使用本机 Codex 账号；视频节点固定 MiniMax H3。场景图生成后，在下游视频节点点击生成。</p>
      <el-button v-if="busy || pendingRecovery" @click="cancel">{{ pendingRecovery ? '放弃未确认任务' : '停止当前步骤' }}</el-button>
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="error" class="failure" role="alert">{{ error }}</p>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { ElButton, ElInput, ElInputNumber, ElSelect, ElOption } from "element-plus";
import { IconMountain } from "@tabler/icons-vue";
import { getNodeModelKey, getNodeModelIdentity, nodeSkeleton, nodeTools, useNode, z, type NodeAiModel, type NodeHandle, type NodeOutputs } from "@toonflow/nodes-scaffold/runtime";
import { useNodePersistence } from "@toonflow/nodes-scaffold/nodeDocument";
import { useNodeGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { optimizationInstructions, outlineInstructions, parsePlan, type Scene } from "./sceneryPlan";

defineOptions({ inheritAttrs: false, icon: IconMountain, handles: [
  { id: "text", type: "source", dataType: "STRING", label: "分场大纲" },
  { id: "image", type: "source", dataType: "IMAGE", label: "最近生成的场景图" },
] satisfies NodeHandle[] });
const { node, nodeProps, outputs, ai, files, nodeEvent } = useNode<NodeOutputs>({ label: "风景创作", outputs: { text: { dataType: "STRING", value: "" } } });
const { addNodes, addEdges, findNode, nodeTypes, getEdges } = useVueFlow();
const persistence = useNodePersistence();
type SceneryData = { source: string; optimized: string; optimizedSource: string; model: string; count: number; duration: number; ratio: string; scenes: Scene[]; planInput: string };
const data = computed(() => node.data as typeof node.data & SceneryData);
data.value.source ??= ""; data.value.optimized ??= ""; data.value.optimizedSource ??= ""; data.value.model ??= "";
data.value.count ??= 3; data.value.duration ??= 5; data.value.ratio ??= "16:9"; data.value.scenes ??= []; data.value.planInput ??= "";
const models = ref<NodeAiModel[]>([]);
const running = ref(false);
const status = ref("");
const error = ref("");
let controller: AbortController | undefined;
let job: Promise<void> | undefined;
const generation = useNodeGeneration(outputs, () => controller?.abort(), { ai, async recover(results, task) {
  const scene = data.value.scenes.find(scene => scene.id === task.recoveryData);
  if (!scene || !results[0] || results[0].mediaType !== "image") throw new Error("找不到原场景，生成结果保留在任务中");
  applyAsset(scene, results[0]);
  return results;
} });
const { pendingRecovery } = generation;
const busy = computed(() => running.value || generation.generating.value);
const fingerprint = () => JSON.stringify([data.value.source, data.value.optimized, data.value.count, data.value.duration, data.value.ratio]);
const stale = computed(() => data.value.planInput !== fingerprint());

async function save(signal?: AbortSignal) {
  const context = persistence?.();
  if (!context || findNode(node.id) !== node) throw new Error("画布已关闭或节点已变化");
  await context.save(signal);
}
onMounted(async () => {
  try {
    models.value = await ai.getModels();
    if (!data.value.model) { const model = models.value.find(item => item.providerId === "toonflowChatgpt") ?? models.value[0]; if (model) data.value.model = getNodeModelKey(model); }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "模型读取失败"; }
});
onScopeDispose(() => controller?.abort());
nodeEvent.on("save", reason => { if (reason === "reload" && busy.value) throw new Error("请完成当前步骤后再刷新节点"); });
nodeEvent.on("delete", async () => { controller?.abort(); await job; });
nodeEvent.on("copy", () => ({ scenes: [], planInput: "", mediaTask: undefined }));

async function importPrompt(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0]; input.value = "";
  if (!file || busy.value) return;
  try {
    if (!/\.(txt|md)$/i.test(file.name) || file.size > 120000) throw new Error("请上传不超过 120 KB 的 UTF-8 TXT 或 Markdown 文件");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (!source.trim() || source.length > 30000 || source.includes("\0")) throw new Error("提示词须为 1–30000 字符的文本");
    if (busy.value) throw new Error("节点正在处理，请稍后导入");
    data.value.source = source; await save(); status.value = `已导入 ${file.name}`; error.value = "";
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "导入失败"; }
}

function connect(source: string, sourceHandle: string, target: string, targetHandle: string) {
  if (!getEdges.value.some(edge => edge.source === source && edge.target === target && edge.sourceHandle === sourceHandle && edge.targetHandle === targetHandle)) addEdges({ id: crypto.randomUUID(), source, sourceHandle, target, targetHandle });
}
function requireTypes() {
  for (const type of ["remote-textNode", "remote-imageGenerationNode", "remote-videoGenerationNode"]) if (!nodeTypes?.value?.[type]) throw new Error("请启用文本、图片生成和视频生成节点");
}
function expand(scene: Scene, index: number) {
  requireTypes();
  const x = node.computedPosition.x + 600; const y = node.computedPosition.y + index * 650;
  if (!scene.textNodeId || !findNode(scene.textNodeId)) {
    scene.textNodeId = crypto.randomUUID();
    addNodes({ id: scene.textNodeId, type: "remote-textNode", position: { x, y }, data: { label: `${index + 1}｜${scene.title} · H3 提示词`, outputs: { text: { dataType: "STRING", value: scene.videoPrompt } } } });
  }
  if (!scene.videoNodeId || !findNode(scene.videoNodeId)) {
    scene.videoNodeId = crypto.randomUUID();
    addNodes({ id: scene.videoNodeId, type: "remote-videoGenerationNode", position: { x: x + 950, y }, data: {
      label: `${index + 1}｜${scene.title} · ${scene.duration}秒 H3`, model: JSON.stringify(["chenyuComfy", "minimaxH3"]),
      prompt: "Follow the connected shot instructions and landscape reference image. One continuous shot only.", promptModel: [],
      duration: scene.duration, resolution: "低分辨率", ratio: data.value.ratio, generateAudio: true, other: { seed: -1 },
    } });
  }
  connect(node.id, "text", scene.textNodeId, "in");
  connect(scene.textNodeId, "text", scene.videoNodeId, "in");
  if (scene.asset) {
    if (!scene.imageNodeId || !findNode(scene.imageNodeId)) {
      scene.imageNodeId = crypto.randomUUID();
      addNodes({ id: scene.imageNodeId, type: "remote-imageGenerationNode", position: { x: x + 470, y }, data: {
        label: `${index + 1}｜${scene.title} · 场景资产`, model: JSON.stringify(["localCodex", "gptImage"]), size: "自动", ratio: data.value.ratio,
        prompt: scene.imagePrompt, promptModel: [], other: {}, outputs: { image: { dataType: "IMAGE", value: { url: scene.asset.path, mimeType: scene.asset.mimeType } } },
      } });
    }
    connect(scene.imageNodeId, "image", scene.videoNodeId, "in");
  }
}
function applyAsset(scene: Scene, asset: { path: string; mimeType: string }) {
  scene.asset = { path: asset.path, mimeType: asset.mimeType };
  outputs.value.image = { dataType: "IMAGE", value: { url: asset.path, mimeType: asset.mimeType } };
  expand(scene, data.value.scenes.indexOf(scene));
}

async function execute(stage: "optimize" | "outline" | "assets", signal: AbortSignal) {
  const context = persistence?.();
  if (!context) throw new Error("画布尚未就绪");
  const current = () => { signal.throwIfAborted(); if (persistence?.()?.directory !== context.directory || persistence?.()?.canvasPath !== context.canvasPath || findNode(node.id) !== node) throw new Error("工作区或画布已变化"); };
  if (stage === "assets") {
    if (pendingRecovery.value) { await generation.resume(); return; }
    if (stale.value || !data.value.scenes.length) throw new Error("请先按当前输入生成分场大纲");
    requireTypes();
    const media = await ai.getMediaModels(signal, true);
    if (!media.some(model => model.providerId === "localCodex" && model.modelId === "gptImage")) throw new Error("本机 Codex 图片模型不可用，不会改用其他供应商");
    if (!media.some(model => model.providerId === "chenyuComfy" && model.modelId === "minimaxH3")) throw new Error("MiniMax H3 工作流尚未安装");
    for (const [index, scene] of data.value.scenes.entries()) {
      current(); expand(scene, index); await save(signal);
      if (scene.asset) continue;
      status.value = `正在生成场景 ${index + 1}/${data.value.scenes.length}：${scene.title}`;
      await generation.run(async () => {
        const result = await generation.generate("image", { directory: context.directory, outputDirectory: `assets/${node.id}`,
          providerId: "localCodex", modelId: "gptImage", prompt: scene.imagePrompt, ratio: data.value.ratio, size: "自动" }, signal, scene.id);
        current(); if (!result[0]) throw new Error("未返回场景图片"); applyAsset(scene, result[0]);
      });
    }
    status.value = "场景资产已保存，H3 视频节点已展开并连接"; return;
  }
  if (pendingRecovery.value) throw new Error("请先复查或明确放弃未确认的图片任务");
  models.value = await ai.getModels(signal);
  const model = models.value.find(item => getNodeModelKey(item) === data.value.model);
  if (!model) throw new Error("请选择可用的文字模型");
  if (!data.value.source.trim() || data.value.source.length > 30000) throw new Error("请先输入不超过 30000 字符的提示词");
  const source = data.value.source;
  if (stage === "outline" && (!data.value.optimized.trim() || data.value.optimizedSource !== source)) throw new Error("原文已变化，请先重新优化提示词");
  const count = z.number().int().min(1).max(8).parse(data.value.count);
  const duration = z.union([z.literal(5), z.literal(8), z.literal(12), z.literal(15)]).parse(data.value.duration);
  const ratio = z.enum(["16:9", "9:16", "1:1"]).parse(data.value.ratio);
  const result = await ai.generate({ ...getNodeModelIdentity(model), signal,
    systemPrompt: stage === "optimize" ? optimizationInstructions : outlineInstructions(count, duration, ratio),
    prompt: stage === "optimize" ? source : data.value.optimized,
  });
  current();
  if (!result.text.trim() || result.text.length > 100000) throw new Error("模型未返回有效文本或内容过长");
  if (stage === "optimize") { data.value.optimized = result.text; data.value.optimizedSource = source; status.value = "提示词优化完成，原文已保留"; }
  else {
    const scenes = parsePlan(result.text, count, duration);
    data.value.scenes = scenes; data.value.planInput = fingerprint();
    outputs.value.text = { dataType: "STRING", value: scenes.map((scene, index) => `## ${index + 1}. ${scene.title}（${scene.duration}秒）\n${scene.landscape}\n${scene.camera}\n${scene.motion}\n${scene.lighting}\n${scene.sound}`).join("\n\n") };
    status.value = `已生成 ${scenes.length} 个连续镜头，共 ${scenes.reduce((total, scene) => total + scene.duration, 0)} 秒`;
  }
  await save(signal);
}
function start(stage: "optimize" | "outline" | "assets") {
  if (busy.value) throw new Error("当前步骤尚未完成");
  running.value = true; error.value = ""; status.value = "正在处理";
  const active = controller = new AbortController();
  job = execute(stage, active.signal).catch(cause => { error.value = active.signal.aborted ? "已停止，保留已完成结果" : cause instanceof Error ? cause.message : "处理失败"; status.value = ""; }).finally(() => { running.value = false; controller = undefined; });
  return { started: true, stage };
}
async function cancel() { try { if (generation.generating.value || pendingRecovery.value) await generation.cancel(); controller?.abort(); } catch (cause) { error.value = cause instanceof Error ? cause.message : "取消失败"; } }
nodeTools.register({ name: "setSceneryInput", description: "设置风景创作原文、镜头数、时长和画幅，保留已有成果；不启动生成", parameters: z.strictObject({ source: z.string().trim().min(1).max(30000), count: z.number().int().min(1).max(8), duration: z.union([z.literal(5), z.literal(8), z.literal(12), z.literal(15)]), ratio: z.enum(["16:9", "9:16", "1:1"]) }), async execute(value) { if (busy.value) throw new Error("请等待当前步骤完成"); Object.assign(data.value, value); await save(); return { saved: true }; } });
nodeTools.register({ name: "runSceneryStage", description: "启动风景创作步骤 optimize/outline/assets；通过 getSceneryStatus 查询结果", parameters: z.strictObject({ stage: z.enum(["optimize", "outline", "assets"]) }), execute: ({ stage }) => start(stage) });
nodeTools.register({ name: "getSceneryStatus", description: "查看风景创作状态、大纲、资产和下游节点 ID", parameters: z.strictObject({}), execute: () => ({ running: busy.value, status: status.value, error: error.value, stale: stale.value, optimized: data.value.optimized, scenes: data.value.scenes }) });
</script>

<style scoped lang="scss">
.sceneryPanel {
  padding: 14px; display: flex; flex-direction: column; gap: 10px; font-size: 13px; max-height: 720px; overflow-y: auto;
  label { display: flex; flex-direction: column; gap: 6px; }
  .settingsRow { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; :deep(.el-input-number) { width: 100%; } }
  .sceneCard { padding: 10px; border: 1px solid var(--el-border-color); border-radius: 8px; p { margin: 6px 0; white-space: pre-wrap; overflow-wrap: anywhere; } details { margin: 8px 0; } }
  .hint { color: var(--el-text-color-secondary); margin: 0; line-height: 1.6; }
  .failure { color: var(--el-color-danger); margin: 0; white-space: pre-wrap; }
}
</style>
