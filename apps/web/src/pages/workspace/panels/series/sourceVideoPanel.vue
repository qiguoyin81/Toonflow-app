<template>
  <section v-if="stage === 'script'" class="sourceVideoPanel" :aria-busy="busy">
    <p v-if="error" role="alert" class="sourceError">{{ error }}</p>
    <p v-if="progress" role="status">{{ progress }}</p>
      <h3>{{ episode.title }}原片</h3>
      <label v-if="!video">上传本集 MP4 <input type="file" accept=".mp4,video/mp4" :disabled="busy" @change="importSource" /></label>
      <template v-else>
        <p>{{ video.name }} · {{ timecode(video.duration) }} · {{ video.shots.length }} 个镜头</p>
        <videoPreview :directory="directory" :path="video.path" mimeType="video/mp4" :name="video.name" />
        <div><el-button type="primary" :disabled="busy || parentBusy" @click="confirmSource">{{ video.analysisMode === 'reaVideo' && !episode.confirmed ? '确认原片，进入分场' : '进入分场大纲' }}</el-button></div>
      </template>
  </section>
  <el-drawer v-else-if="stage === 'video' && video" v-model="detailsVisible" :title="'板 ' + displayBoard + ' · 编辑分镜'" size="min(620px, 100%)" destroyOnClose>
    <div class="sourceVideoPanel sourceDetail">
      <div class="sourceActions">
        <label>人物参考
          <el-select aria-label="人物参考" :modelValue="selectedCharacterAssets" multiple :multipleLimit="2" :disabled="busy || parentBusy || !characterAssets.length"
            :placeholder="usingSavedReferences ? '沿用已保存的角色参考图' : '从人物资产选择参考图'" @update:modelValue="saveCharacterAssets">
            <el-option v-for="asset in characterAssets" :key="asset.id" :label="asset.name" :value="asset.id" :disabled="!currentAssetImage(asset)" />
          </el-select>
        </label>
      </div>
      <p v-if="!roles.length">请在人物资产卡片生成或上传参考图，再选择要替换的人物。</p>
      <p v-if="error" role="alert" class="sourceError">{{ error }}</p>
      <p v-if="progress" role="status">{{ progress }}</p>
      <template v-if="shot">
        <div class="sourceActions" v-if="shot.selected">
          <el-button v-if="shot.candidate || shot.proof" :disabled="busy || !canGenerate(activeShot)" @click="generate(activeShot)">重新生成视频</el-button>
          <label>导入换人候选 <input type="file" accept=".mp4,video/mp4" :disabled="busy || !!shot.taskId" @change="uploadShotFile('candidate', $event)" /></label>
          <label>导入人物遮罩 <input type="file" accept=".mp4,video/mp4" :disabled="busy" @change="uploadShotFile('matte', $event)" /></label>
        </div>
        <p v-if="!validLength">H3 试片需为 2–15 秒。该镜头仍可导入已对齐的候选片。</p>
        <p>遮罩 MP4 须与原镜头同尺寸、同起点和时长。白色为替换区域，黑色保留原片，前景遮挡物也应为黑色。{{ shot.matte ? '已导入遮罩。' : '' }}</p>
        <el-button :disabled="busy || !shot.selected || !shot.candidate || !shot.matte" @click="compose">合成原背景和原声</el-button>
        <div class="sourcePreviews">
          <div>
            <h4>原镜头</h4>
            <videoPreview :key="shot.start" :directory="directory" :path="shot.clip ?? video.path" mimeType="video/mp4" name="原镜头.mp4" :range="shot.clip ? undefined : [shot.start, shot.end]" :showDownload="!!shot.clip" />
          </div>
          <div v-if="shot.candidate"><h4>换人候选</h4><videoPreview :directory="directory" :path="shot.candidate.path" :mimeType="shot.candidate.mimeType" name="换人候选.mp4" :showDownload="false" /></div>
          <div v-if="shot.proof"><h4>合成试片</h4><videoPreview :directory="directory" :path="shot.proof" mimeType="video/mp4" name="合成试片.mp4" /></div>
        </div>
      </template>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import { uploadWorkspaceFile, useNodeAi, useNodeFfmpeg, type NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { currentAssetImage, type SeriesProject } from "./seriesProject";
import type { SeriesStage } from "./seriesStage";
import type { SourceVideo, SourceVideoRole, SourceVideoShot } from "./sourceVideoSchema";
import { composeSourceEpisode, composeSourceReplacement, extractSourceReference, probeVideo, replacementCut, sourceShotPrompt, sourceVideoRequest } from "./sourceVideo";
import { ensureSeriesFolders } from "./seriesCanvasLayout";
import videoPreview from "./videoPreview.vue";

const props = defineProps<{
  directory: string;
  project: SeriesProject;
  episode: SeriesProject["episodes"][number];
  stage: SeriesStage;
  model?: NodeMediaModel;
  resolution?: string;
  ratio?: string;
  other?: Record<string, unknown>;
  parentBusy?: boolean;
  commit: (directory: string, project: SeriesProject) => Promise<void>;
}>();
const emit = defineEmits<{ stage: [value: SeriesStage]; working: [value: boolean] }>();
const busy = ref(false), error = ref(""), progress = ref("");
const video = computed(() => props.episode.sourceVideo);
const activeShot = ref(0);
const shot = computed(() => video.value?.shots[activeShot.value]);
const sourceScenes = computed(() => new Map((props.episode.scenes ?? []).map(scene => [scene.sourceShot, scene])));
const indexedShots = computed(() => (video.value?.shots ?? []).map((shot, index) => ({ shot, index })));
const selectedShots = computed(() => indexedShots.value.filter(item => item.shot.selected));
const detailsVisible = ref(false), displayBoard = ref(0);
function openDetails(index: number, board: number) {
  if (busy.value || !video.value?.shots[index]) return;
  activeShot.value = index;
  displayBoard.value = board;
  detailsVisible.value = true;
}
const batchShots = computed(() => selectedShots.value.filter(({ shot, index }) => !shot.candidate && canGenerate(index)));
const canExport = computed(() => selectedShots.value.length > 0 && selectedShots.value.every(row => !!row.shot.proof));
const characterAssets = computed(() => (props.project.assets ?? []).filter(asset => asset.kind === "character"));
const selectedCharacterAssets = computed(() => props.project.sourceVideoCharacterAssetIds ?? []);
const usingSavedReferences = computed(() => !props.project.sourceVideoCharacterAssetIds && !!props.project.sourceVideoRole);
const roles = computed<SourceVideoRole[]>(() => {
  if (usingSavedReferences.value) return props.project.sourceVideoRole ?? [];
  const result: SourceVideoRole[] = [];
  for (const id of selectedCharacterAssets.value) {
    const asset = characterAssets.value.find(item => item.id === id);
    const image = asset && currentAssetImage(asset);
    if (!asset || !image) return [];
    result.push({ subject: asset.name, image: { path: image.path, mimeType: image.mimeType } });
  }
  return result;
});
const hasReferences = computed(() => roles.value.length > 0);
const pendingCount = computed(() => batchShots.value.length);
function canGenerate(index: number) {
  const source = video.value, current = source?.shots[index];
  return !!props.model && hasReferences.value && !!current?.selected && !current.taskId && canGenerateShot(current)
    && (source?.analysisMode !== "reaVideo" || !!sourceShotPrompt(current, sourceScenes.value.get(index)).trim());
}
function canGenerateShot(shot: SourceVideoShot) {
  const length = shot.end - shot.start;
  return length >= 2 - 0.000001 && length <= 15 + 0.000001;
}
const validLength = computed(() => !!shot.value && canGenerateShot(shot.value));
const ffmpeg = useNodeFfmpeg();
const ai = useNodeAi();
const lifetime = new AbortController();
const maxUploadBytes = 100 * 1024 * 1024;

onScopeDispose(() => lifetime.abort());
function timecode(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = (seconds % 60).toFixed(2).padStart(5, "0");
  return String(minutes).padStart(2, "0") + ":" + remainder;
}

function readFile(event: Event, allowed: RegExp) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = "";
  if (!file || busy.value) return;
  if (!allowed.test(file.name) || !file.size || file.size > maxUploadBytes) {
    error.value = "请选择所需格式且大小不超过 100 MiB 的文件";
    return;
  }
  return file;
}

async function run(label: string, operation: (directory: string) => Promise<void>) {
  if (busy.value) return;
  const directory = props.directory;
  busy.value = true;
  emit("working", true);
  progress.value = label;
  error.value = "";
  try { await operation(directory); return true; }
  catch (cause) { if (!lifetime.signal.aborted) error.value = cause instanceof Error ? cause.message : "操作失败"; }
  finally {
    progress.value = "";
    busy.value = false;
    emit("working", false);
  }
}

function episodeFolder() {
  return ["assets", "series", props.project.id, "sourceVideos", props.episode.id].join("/");
}

function saveVideo(directory: string, next: SourceVideo, scenes = props.episode.scenes) {
  lifetime.signal.throwIfAborted();
  const id = props.episode.id;
  return props.commit(directory, { ...props.project, episodes: props.project.episodes.map(episode => episode.id === id ? { ...episode, sourceVideo: next, scenes } : episode) });
}

function updateShot(directory: string, source: SourceVideo, index: number, change: Partial<SourceVideoShot>) {
  return saveVideo(directory, { ...source, exported: undefined, shots: source.shots.map((item, number) => number === index ? { ...item, ...change } : item) });
}

function importSource(event: Event) {
  const file = readFile(event, /\.mp4$/i);
  if (!file || video.value) return;
  return run("正在上传原片…", async directory => {
    const files = useWorkspaceFiles(directory), folder = episodeFolder() + "/" + crypto.randomUUID();
    const source = await uploadWorkspaceFile(files, folder, file);
    const media = await probeVideo(await ffmpeg(lifetime.signal), source);
    const stream = media.streams.find(item => item.codec_type === "video" && !item.disposition?.attached_pic);
    const duration = Number(stream?.duration ?? media.format.duration);
    if (!stream?.width || !stream.height || !Number.isFinite(duration) || duration <= 0) throw new Error("无法读取原片的视频信息");
    await saveVideo(directory, {
      analysisMode: "reaVideo", name: file.name, path: source, width: stream.width, height: stream.height, duration,
      offset: Math.max(0, Number(stream.start_time) || 0), stream: stream.index, shots: [],
    });
  });
}

async function confirmSource() {
  if (video.value?.analysisMode !== "reaVideo" || props.episode.confirmed) {
    emit("stage", "outline");
    return;
  }
  const confirmed = await run("正在确认原片…", async directory => {
    const episodes = props.project.episodes.map(episode => episode.id === props.episode.id ? { ...episode, confirmed: true } : episode);
    await props.commit(directory, { ...props.project, episodes });
  });
  if (confirmed) emit("stage", "outline");
}

function selectShots(indices: number[], selected: boolean) {
  const source = video.value;
  if (!source) return;
  const changed = new Set(indices.filter(index => {
    const current = source.shots[index];
    return current && !current.taskId && current.selected !== selected;
  }));
  if (!changed.size) return;
  return run("正在保存镜头选择…", directory => {
    const shots = source.shots.map((shot, index) => changed.has(index) ? { ...shot, selected } : shot);
    const scenes = props.episode.scenes?.map(scene => scene.sourceShot !== undefined && changed.has(scene.sourceShot)
      ? { ...scene, replacePerson: selected } : scene);
    return saveVideo(directory, { ...source, exported: undefined, shots }, scenes);
  });
}

async function savePrompt(index: number, value: string) {
  const source = video.value, current = source?.shots[index], scene = sourceScenes.value.get(index);
  if (!source || !current || current.taskId) return false;
  if (value.length > 8000) { error.value = "视频提示词不能超过 8000 字"; return false; }
  if (!value.trim() && source.analysisMode === "reaVideo") { error.value = "反推镜头提示词不能为空"; return false; }
  return run("正在保存镜头提示词…", directory => {
    const shots = source.shots.map((item, number) => number === index
      ? { ...item, optimizedPrompt: undefined, ...(scene ? {} : { reversePrompt: value }) } : item);
    const scenes = scene && props.episode.scenes?.map(item => item.id === scene.id ? { ...item, reversePrompt: value } : item);
    return saveVideo(directory, { ...source, shots }, scenes);
  });
}

function saveCharacterAssets(ids: string[]) {
  const selected = [...new Set(ids)];
  if (selected.length > 2 || selected.some(id => {
    const asset = characterAssets.value.find(item => item.id === id);
    return !asset || !currentAssetImage(asset);
  })) return;
  return run("正在保存人物参考…", directory =>
    props.commit(directory, { ...props.project, sourceVideoCharacterAssetIds: selected }));
}

function generate(index: number) {
  const selected = props.model;
  if (!selected || !canGenerate(index)) return;
  return run("正在准备原片参考…", directory => generateShot(directory, index, selected));
}

function generateBatch() {
  const selected = props.model, queued = batchShots.value.map(row => row.index);
  if (!selected || !queued.length) return;
  return run("正在处理本集已选镜头…", async directory => {
    const failures: string[] = [];
    for (const index of queued) {
      lifetime.signal.throwIfAborted();
      progress.value = "正在换人 · 镜头 " + (index + 1);
      try {
        await generateShot(directory, index, selected);
        if (video.value?.shots[index]?.matte) await composeShot(directory, index);
      } catch (cause) {
        failures.push("镜头 " + (index + 1) + " " + (cause instanceof Error ? cause.message : "处理失败"));
      }
    }
    if (failures.length) throw new Error(failures.join("；"));
  });
}

async function generateShot(directory: string, index: number, selected: NodeMediaModel) {
  const source = video.value, current = source?.shots[index], references = roles.value;
  if (!source || !current?.selected || current.taskId || !references.length) return;
  const cut = replacementCut(current), folder = episodeFolder() + "/trials/" + crypto.randomUUID();
  const reference = folder + "/reference.mp4", taskId = crypto.randomUUID();
  const reversePrompt = sourceShotPrompt(current, sourceScenes.value.get(index));
  if (source.analysisMode === "reaVideo" && !reversePrompt?.trim()) throw new Error("请先确认该镜头的反推提示词");
  const request = sourceVideoRequest(selected, {
    directory, outputDirectory: folder, videoPath: reference, roles: references, reversePrompt,
    width: source.width, height: source.height, length: cut.duration, resolution: props.resolution, ratio: props.ratio, other: props.other,
  });
  await ensureSeriesFolders(directory, folder);
  await extractSourceReference(await ffmpeg(lifetime.signal), source.path, source.offset + cut.start, cut.duration, source.stream, reference, lifetime.signal);
  await updateShot(directory, source, index, { taskId });
  progress.value = "正在生成换人候选…";
  await finishTask(directory, index, taskId, () => ai.generateVideo(request, lifetime.signal, { taskId, onStatus }));
}

let terminal: "failed" | "cancelled" | undefined;
function onStatus(status: { state?: string; result?: { code: number } }) {
  if (status.state === "failed" || status.state === "cancelled") terminal = status.state;
  if (status.state === "interrupted" && status.result?.code === 404) terminal = "failed";
}

async function finishTask(directory: string, index: number, taskId: string, request: () => Promise<{ path: string; mimeType: string }[]>) {
  terminal = undefined;
  try {
    const result = (await request())[0];
    if (!result) throw new Error("模型没有返回视频");
    const latest = props.episode.sourceVideo;
    if (latest?.shots[index]?.taskId !== taskId) throw new Error("试片任务已变更");
    await updateShot(directory, latest, index, { candidate: { path: result.path, mimeType: result.mimeType }, taskId: undefined, proof: undefined });
  } catch (cause) {
    const latest = props.episode.sourceVideo;
    if (latest?.shots[index]?.taskId === taskId && (terminal || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected)) {
      await updateShot(directory, latest, index, { taskId: undefined });
    }
    throw cause;
  }
}

function recover(index: number) {
  const taskId = video.value?.shots[index]?.taskId;
  if (!taskId) return;
  return run("正在查询上次生成进度…", directory =>
    finishTask(directory, index, taskId, () => ai.resumeMedia(directory, taskId, lifetime.signal, { onStatus })));
}

function uploadShotFile(kind: "candidate" | "matte", event: Event) {
  const file = readFile(event, /\.mp4$/i), source = video.value, current = shot.value, index = activeShot.value;
  if (!file || !source || !current?.selected) return;
  return run("正在导入素材…", async directory => {
    const path = await uploadWorkspaceFile(useWorkspaceFiles(directory), episodeFolder() + "/trials", file);
    await updateShot(directory, source, index, kind === "candidate"
      ? { candidate: { path, mimeType: "video/mp4" }, proof: undefined }
      : { matte: path, proof: undefined });
  });
}

function compose() {
  const index = activeShot.value;
  return run("正在用原背景和原音轨合成试片…", directory => composeShot(directory, index));
}

async function composeShot(directory: string, index: number) {
  const source = video.value, current = source?.shots[index];
  if (!source || !current?.selected || !current.candidate || !current.matte) return;
  const replacement = current.candidate.path, matte = current.matte;
  const folder = episodeFolder() + "/trials";
  await ensureSeriesFolders(directory, folder);
  const output = folder + "/" + crypto.randomUUID() + ".mp4";
  await composeSourceReplacement(await ffmpeg(lifetime.signal), {
    source: source.path, replacement, matte, output, start: current.start + source.offset, end: current.end + source.offset,
    stream: source.stream, width: source.width, height: source.height,
  }, lifetime.signal);
  await updateShot(directory, source, index, { proof: output });
}

function exportEpisode() {
  const source = video.value;
  if (!source || !canExport.value) return;
  return run("正在导出本集并保留原音轨…", async directory => {
    const folder = episodeFolder() + "/exports";
    await ensureSeriesFolders(directory, folder);
    const output = folder + "/" + crypto.randomUUID() + ".mp4";
    await composeSourceEpisode(await ffmpeg(lifetime.signal), {
      source: source.path, stream: source.stream, offset: source.offset, shots: source.shots, output,
    }, lifetime.signal);
    await saveVideo(directory, { ...source, exported: output });
  });
}
defineExpose({ openDetails, selectShots, savePrompt, generate, generateBatch, recover, exportEpisode, canGenerate,
  pendingCount, hasReferences, canExport, busy, progress, error, roles });
</script>

<style scoped>
.sourceVideoPanel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-content: start; padding: 24px; }
.sourceVideoPanel h3, .sourceVideoPanel h4, .sourceVideoPanel p { margin: 0; }
.sourceVideoPanel > label { display: grid; gap: 6px; max-width: 560px; }
.sourceVideoPanel > .el-button { justify-self: start; }

.sourceError { color: var(--el-color-danger); }
.sourceDetail { padding: 0; }

.sourceActions, .sourcePreviews { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.sourceActions label { display: flex; align-items: center; gap: 8px; }
.sourceActions .el-select { width: 220px; }
.sourcePreviews > div { flex: 1 1 240px; max-width: 340px; }


</style>

