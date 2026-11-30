<template>
  <nodeSkeleton v-bind="nodeProps" :downloadUrl="previewUrl" downloadName="成片.mp4" :style="{ width: '440px' }">
    <div class="compositionPanel nodrag nopan nowheel" @dblclick.stop @keydown.stop>
      <ol class="inputList">
        <li v-for="(input, index) in inputs" :key="index">镜头 {{ index + 1 }}：{{ input.label }}</li>
      </ol>
      <label>镜头数量 <el-input-number v-model="data.clipCount" :min="1" :max="16" :precision="0" :disabled="running" /></label>
      <p class="hint">按镜头编号合成，每段最多 15 秒。可连接独立旁白和配乐，保留视频环境声。</p>
      <label>环境声音量 <el-input-number v-model="data.ambientVolume" :min="0" :max="1" :step="0.1" :disabled="running" /></label>
      <label>配乐音量 <el-input-number v-model="data.musicVolume" :min="0" :max="1" :step="0.05" :disabled="running" /></label>
      <label>下一镜环境声提前进入（秒） <el-input-number v-model="data.soundBridge" :min="0" :max="1" :step="0.1" :disabled="running" /></label>
      <el-checkbox v-model="data.addSubtitles" :disabled="running">添加字幕</el-checkbox>
      <template v-if="data.addSubtitles">
        <p class="hint">SRT 时间使用成片总时间轴，每条英文、中文各一行。输入已有字幕时请关闭此项。</p>
        <el-input v-model="data.subtitles" type="textarea" :rows="7" :maxlength="100000" :disabled="running" aria-label="中英双语 SRT 字幕" />
        <label class="importLabel">导入 SRT <input type="file" accept=".srt,text/plain" :disabled="running" aria-label="导入双语 SRT 字幕" @change="importSubtitles" /></label>
      </template>
      <el-input v-model="data.upperSubtitles" type="textarea" :rows="3" :maxlength="100000" :disabled="running" placeholder="上方关键词或诗句 SRT（可选）" aria-label="上方重点字幕" />
      <div class="actions">
        <el-button type="primary" :disabled="running || inputs.some(input => !input.path)" @click="startFromButton">生成成片</el-button>
        <el-button v-if="running" :disabled="cancelling" @click="cancel">{{ cancelling ? '正在取消' : '取消生成' }}</el-button>
      </div>
      <el-progress v-if="running" :percentage="progress" />
      <p v-if="status" class="status" role="status" aria-live="polite">{{ status }}</p>
      <p v-if="failure" class="failure" role="alert">{{ failure }}</p>
      <videoPlayer v-if="previewUrl" :src="previewUrl" label="合成成片" />
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import { ElButton, ElCheckbox, ElInput, ElInputNumber, ElProgress } from "element-plus";
import { IconMovie } from "@tabler/icons-vue";
import { nodeSkeleton, nodeTools, useNode, useNodeInputs, z, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import videoPlayer from "@toonflow/node-video/videoPlayer";
import { composeVideo } from "./composeVideo";

defineOptions({
  inheritAttrs: false,
  icon: IconMovie,
  handles: [
    ...Array.from({ length: 16 }, (_, index) => ({ id: `clip${index + 1}`, type: "target" as const, dataType: "VIDEO" as const, label: `镜头 ${index + 1}` })),
    { id: "narration", type: "target", dataType: "AUDIO", label: "独立旁白" },
    { id: "music", type: "target", dataType: "AUDIO", label: "背景配乐" },
    { id: "video", type: "source", dataType: "VIDEO", label: "合成视频" },
  ] satisfies NodeHandle[],
});
const { id, node, nodeProps, nodeEvent, outputs, files, ffmpeg } = useNode({ label: "视频合成" });
const { getTargetValues, getTargetSources } = useNodeInputs();
const data = computed(() => node.data as { addSubtitles: boolean; subtitles: string; upperSubtitles: string; compositionDuration?: number; clipCount: number; durations?: number[]; ambientVolume: number; musicVolume: number; soundBridge: number });
data.value.soundBridge ??= 0;
data.value.upperSubtitles ??= "";
data.value.clipCount ??= 4;
data.value.ambientVolume ??= 1;
data.value.musicVolume ??= 0.15;
data.value.addSubtitles ??= true;
data.value.subtitles ??= "";
const inputs = computed(() => Array.from({ length: data.value.clipCount }, (_, i) => i + 1).map(index => {
  const values = getTargetValues(id, `clip${index}`);
  const sources = getTargetSources(id, `clip${index}`);
  const output = values[0];
  if (sources.length !== 1) return { label: sources.length ? "只能连接一个视频" : "未连接", path: "" };
  if (!output || output.dataType !== "VIDEO" || !output.value || typeof output.value !== "object" || !("url" in output.value)) return { label: "等待上游视频", path: "" };
  return { label: String(sources[0]!.node.data?.label ?? `镜头 ${index}`), path: String(output.value.url) };
}));
function audioInput(handle: string) {
  const sources = getTargetSources(id, handle);
  if (!sources.length) return undefined;
  const output = getTargetValues(id, handle)[0];
  if (sources.length !== 1 || !output || output.dataType !== "AUDIO" || !output.value || typeof output.value !== "object" || !("url" in output.value)) throw new Error(`${handle === "music" ? "配乐" : "旁白"}须连接一个已有音频`);
  return String(output.value.url);
}
const running = ref(false);
const cancelling = ref(false);
const progress = ref(0);
const status = ref(data.value.compositionDuration ? `上次成片 · ${data.value.compositionDuration.toFixed(2)} 秒` : "");
const failure = ref("");
let controller: AbortController | undefined;
let job: Promise<void> | undefined;
const output = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
const previewUrl = files.useFileUrl(output, error => { failure.value = error instanceof Error ? error.message : "视频读取失败"; });

function cancel() {
  if (!controller) return;
  cancelling.value = true;
  controller.abort();
}
onScopeDispose(cancel);
nodeEvent.on("save", reason => { if (reason === "reload" && running.value) throw new Error("视频合成中，请完成或取消后再刷新节点"); });
nodeEvent.on("delete", async () => { cancel(); await job; });

async function importSubtitles(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || running.value) return;
  try {
    if (file.size > 300000) throw new Error("字幕文件不能超过 300 KB");
    const text = await file.text();
    if (text.length > 100000 || text.includes("\uFFFD")) throw new Error("请使用不超过 10 万字符的 UTF-8 字幕文件");
    data.value.subtitles = text;
  } catch (error) { failure.value = error instanceof Error ? error.message : "字幕导入失败"; }
}

function start() {
  if (running.value) throw new Error("合成正在进行，请勿重复提交");
  const sources = inputs.value.map(input => input.path);
  if (sources.some(path => !path)) throw new Error("所选镜头各需连接一个已有视频输出");
  const options = { narration: audioInput("narration"), music: audioInput("music"), durations: data.value.durations?.slice(), ambientVolume: data.value.ambientVolume, musicVolume: data.value.musicVolume, upperSubtitles: data.value.upperSubtitles, soundBridge: data.value.soundBridge };
  const subtitles = data.value.addSubtitles ? data.value.subtitles : undefined;
  if (subtitles !== undefined && !subtitles.trim()) throw new Error("请添加 SRT 字幕，或关闭添加字幕");
  const workspace = files.getWorkspaceFiles();
  const active = controller = new AbortController();
  // 工厂在调用时固定目录；运行期间字幕与输入也使用本次快照。
  const factory = ffmpeg(active.signal);
  running.value = true;
  cancelling.value = false;
  failure.value = "";
  progress.value = 0;
  status.value = "准备合成";
  job = (async () => {
    try {
      const result = await composeVideo(await factory, workspace, sources, subtitles, active.signal, (message, percent) => { status.value = message; progress.value = percent; }, options);
      active.signal.throwIfAborted();
      outputs.value.video = { dataType: "VIDEO", value: { url: result.path, mimeType: "video/mp4" } };
      data.value.compositionDuration = result.duration;
      status.value = `合成完成 · ${result.duration.toFixed(2)} 秒`;
      progress.value = 100;
    } catch (error) {
      status.value = active.signal.aborted ? "已取消，保留上次成片" : "合成失败，保留上次成片";
      if (!active.signal.aborted) failure.value = error instanceof Error ? error.message : "合成失败";
    } finally {
      running.value = false;
      cancelling.value = false;
      controller = undefined;
    }
  })();
  return { running: true };
}
function startFromButton() {
  try { start(); } catch (error) { failure.value = error instanceof Error ? error.message : "合成失败"; }
}
nodeTools.register({ name: "setSubtitles", description: "配置成片总时间轴的底部 SRT 字幕和可选上方关键词字幕", parameters: z.strictObject({ enabled: z.boolean(), srt: z.string().max(100000), upperSrt: z.string().max(100000).optional() }), execute({ enabled, srt, upperSrt }) {
  if (running.value) throw new Error("请先完成或取消合成");
  data.value.addSubtitles = enabled;
  data.value.subtitles = srt;
  if (upperSrt !== undefined) data.value.upperSubtitles = upperSrt;
  return { enabled, characters: srt.length };
} });
nodeTools.register({ name: "setComposition", description: "设置镜头时长、音量和下一镜环境声提前进入秒数（soundBridge，0至1）；提前混入只用于环境声，不适用于需严格口型同步的对白", parameters: z.strictObject({ clipCount: z.number().int().min(1).max(16), durations: z.array(z.number().positive().max(15)).max(16).optional(), ambientVolume: z.number().min(0).max(1), musicVolume: z.number().min(0).max(1), soundBridge: z.number().min(0).max(1).optional() }), execute(value) {
  if (running.value) throw new Error("请先完成或取消合成");
  if (value.durations && value.durations.length !== value.clipCount) throw new Error("镜头时长数量须与镜头数量一致");
  Object.assign(data.value, value); data.value.durations = value.durations;
  return value;
} });
nodeTools.register({ name: "composeVideo", description: "合成按序连接的视频、独立旁白、环境声、配乐和字幕；用 getCompositionStatus 查询结果", parameters: z.strictObject({}), execute: start });
nodeTools.register({ name: "getCompositionStatus", description: "读取合成状态、错误与成片路径", parameters: z.strictObject({}), execute: () => ({ running: running.value, progress: progress.value, status: status.value, error: failure.value, output: output.value, duration: data.value.compositionDuration }) });
nodeTools.register({ name: "cancelComposition", description: "取消当前合成，保留此前成功的成片", parameters: z.strictObject({}), execute: async () => { cancel(); await job; return { running: running.value }; } });
</script>

<style scoped lang="scss">
.compositionPanel {
  width: 100%;
  padding: 12px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  .inputList { margin: 0; padding-left: 22px; font-size: 13px; overflow-wrap: anywhere; }
  .hint { margin: 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-secondary); }
  .importLabel { font-size: 12px; input { display: block; width: 100%; margin-top: 6px; } }
  .actions { display: flex; gap: 8px; }
  .status { margin: 0; font-size: 13px; }
  .failure { margin: 0; color: var(--el-color-danger); font-size: 13px; overflow-wrap: anywhere; }
}
</style>
