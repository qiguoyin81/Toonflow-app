import { shotReferences } from "./shotReferences";
import { z } from "@toonflow/nodes-scaffold/runtime";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { ensureSeriesFolders } from "./seriesCanvasLayout";
import { isOriginalSeries, readOriginalSeries, seriesVideoConfigSchema, writeOriginalSeries } from "./originalSeries";
import { sourceVideoRolesSchema, sourceVideoSchema } from "./sourceVideoSchema";

const sourceSchema = z.object({ id: z.string().uuid(), name: z.string(), text: z.string(), importedAt: z.string() }).strict();
const sceneSchema = z.object({
  id: z.string().uuid(), title: z.string(), summary: z.string(), script: z.string(), characters: z.array(z.string()),
  dialogue: z.string().max(32000).optional(), inferredDialogue: z.string().max(32000).optional(),
  sourceShot: z.number().int().nonnegative().optional(), reversePrompt: z.string().max(8000).optional(), replacePerson: z.boolean().optional(),
}).strict();
const assetTaskSchema = z.object({ taskId: z.string().uuid(), state: z.enum(["pending", "succeeded", "failed", "cancelled"]), providerId: z.string().min(1), modelId: z.string().min(1), prompt: z.string().min(1), size: z.string().optional(), ratio: z.string().optional(), createdAt: z.string(), message: z.string().optional() }).strict();
const assetImageSchema = z.object({ id: z.string().uuid(), path: z.string().min(1).refine(path => !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== ".."), "资产路径必须是工作区相对路径"), mimeType: z.string().regex(/^image\/[a-z0-9.+-]+$/i), taskId: z.string().uuid().optional() }).strict();
const derivativeImageSchema = z.object({ name: z.string().trim().min(1), images: z.array(assetImageSchema), selectedImageId: z.string().uuid().optional(), imageTask: assetTaskSchema.optional() }).strict().superRefine((item, ctx) => {
  if (new Set(item.images.map(image => image.id)).size !== item.images.length) ctx.addIssue({ code: "custom", message: "衍生图片标识重复" });
  if (item.selectedImageId && !item.images.some(image => image.id === item.selectedImageId)) ctx.addIssue({ code: "custom", message: "衍生采用图片不存在" });
});
const assetSchema = z.object({ canvasNodeId: z.string().min(1).optional(), canvasImageNodeId: z.string().min(1).optional(), voice: z.object({ path: z.string().min(1).refine(path => !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== "..")), mimeType: z.string().regex(/^audio\/[a-z0-9.+-]+$/i) }).strict().optional(), id: z.string().uuid(), kind: z.enum(["character", "scene", "prop"]), name: z.string().trim(), description: z.string(), prompt: z.string(), voiceDescription: z.string().trim().min(1).max(500).optional(), aliases: z.array(z.string().trim().min(1)).optional(), derivatives: z.array(z.string().trim().min(1)).optional(), derivativeNotes: z.record(z.string().trim().min(1), z.string().trim().min(1).max(500)).optional(), derivativeImages: z.array(derivativeImageSchema).optional(), episodeIds: z.array(z.string().uuid()).optional(), history: z.array(z.object({ name: z.string(), description: z.string(), prompt: z.string(), savedAt: z.string() }).strict()).optional(), imageTask: assetTaskSchema.optional(), images: z.array(assetImageSchema), selectedImageId: z.string().uuid().optional() }).strict().superRefine((asset, ctx) => {
  if (new Set((asset.derivativeImages ?? []).map(item => item.name)).size !== (asset.derivativeImages ?? []).length || asset.derivativeImages?.some(item => !asset.derivatives?.includes(item.name))) ctx.addIssue({ code: "custom", message: "衍生项不存在或重复" });
  if (new Set(asset.images.map(image => image.id)).size !== asset.images.length) ctx.addIssue({ code: "custom", message: "资产图片标识重复" });
  if (asset.selectedImageId && !asset.images.some(image => image.id === asset.selectedImageId)) ctx.addIssue({ code: "custom", message: "资产采用图片不存在" });
});
const videoTaskSchema = z.object({ voiceReferences: z.array(z.object({ assetId: z.string().uuid(), path: z.string().min(1), mimeType: z.string().startsWith("audio/") }).strict()).optional(), taskId: z.string().uuid(), state: z.enum(["pending", "succeeded", "failed", "cancelled"]), providerId: z.string().min(1), modelId: z.string().min(1), prompt: z.string().min(1), duration: z.number().positive(), ratio: z.string(), resolution: z.string().optional(), mode: z.union([z.string(), z.array(z.string())]).optional(), references: z.array(z.object({ assetId: z.string().uuid(), imageId: z.string().uuid(), path: z.string().min(1), mimeType: z.string().startsWith("image/") }).strict()), createdAt: z.string(), message: z.string().optional() }).strict();
const shotSchema = z.object({ boardTitle: z.string().optional(), reviewIssues: z.array(z.string().trim().min(1)).optional(), videoPromptBasis: z.string().optional(), storyboardImages: z.array(z.object({ label: z.string().min(1), path: z.string().min(1), mimeType: z.string().regex(/^image\/[a-z0-9.+-]+$/i), basis: z.string(), canvasId: z.string().min(1).optional(), nodeId: z.string().min(1).optional(), syncedPath: z.string().optional() }).strict()).optional(), id: z.string().uuid(), scene: z.string().min(1), description: z.string().min(1), dialogue: z.string(), duration: z.number().positive().finite(), videoPrompt: z.string().optional(), videoPromptRefs: z.array(z.object({ assetId: z.string().uuid(), name: z.string(), kind: z.enum(["image", "audio"]) }).strict()).optional(), promptSyncPending: z.union([z.boolean(), z.literal("reset")]).optional(), canvas: z.object({ canvasId: z.string().min(1), nodeId: z.string().min(1), lastPrompt: z.string().optional(), lastVideoPath: z.string().optional(), assetNodes: z.array(z.object({ assetId: z.string().uuid(), derivative: z.string().min(1).optional(), imageId: z.string().uuid(), nodeId: z.string().min(1), ready: z.boolean() }).strict()).optional() }).strict().optional(), assetRefs: z.array(z.object({ assetId: z.string().uuid(), derivative: z.string().min(1).optional(), needsReview: z.boolean().optional(), imageId: z.string().uuid().optional() }).strict()).optional(), videoTask: videoTaskSchema.optional(), videoStatus: z.string().optional(), nativeVideoFailure: z.object({ message: z.string().optional() }).strict().optional(), videos: z.array(z.object({ id: z.string().uuid(), path: z.string().min(1).refine(path => !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== ".."), "视频路径必须是工作区相对路径"), mimeType: z.string().regex(/^video\/[a-z0-9.+-]+$/i), task: videoTaskSchema.optional(), importedAt: z.string().optional() }).strict().refine(video => !!video.task !== !!video.importedAt, "视频候选需要明确的生成或导入来源")).optional(), selectedVideoId: z.string().uuid().optional(), videoNeedsReview: z.boolean().optional() }).strict().superRefine((shot, ctx) => {
  if (new Set((shot.videos ?? []).map(video => video.id)).size !== (shot.videos ?? []).length) ctx.addIssue({ code: "custom", message: "视频候选标识重复" });
  if (shot.selectedVideoId && !shot.videos?.some(video => video.id === shot.selectedVideoId)) ctx.addIssue({ code: "custom", message: "分镜采用的视频不存在" });
});
const exportTaskSchema = z.object({ id: z.string().uuid(), state: z.enum(["pending", "succeeded", "failed"]), path: z.string().min(1).refine(path => !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== "..")), clipIds: z.array(z.string().uuid()).min(1), ratio: z.enum(["9:16", "16:9"]), createdAt: z.string(), message: z.string().optional() }).strict();
const episodeSchema = z.object({ canvasNodeId: z.string().min(1).optional(), nativeScriptSynced: z.boolean().optional(), nativeScenesSynced: z.boolean().optional(), sourceVideo: sourceVideoSchema.optional(), productionStarted: z.boolean().optional(), canvasTextNodes: z.array(z.object({ key: z.string().min(1), nodeId: z.string().min(1), lastText: z.string().optional() }).strict()).optional(), canvasVoices: z.array(z.object({ assetId: z.string().uuid(), nodeId: z.string().min(1), path: z.string().min(1), mimeType: z.string().regex(/^audio\/[a-z0-9.+-]+$/i), ready: z.boolean() }).strict()).optional(), id: z.string().uuid(), number: z.number().int().positive(), title: z.string(), summary: z.string().optional(), canvasPath: z.string().min(1).refine(path => !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== ".."), "画布路径必须是工作区相对路径").optional(), canvasAssets: z.array(z.object({ assetId: z.string().uuid(), derivative: z.string().min(1).optional(), imageId: z.string().uuid(), nodeId: z.string().min(1), ready: z.boolean() }).strict()).optional(), sourceId: z.string().uuid(), script: z.string(), confirmed: z.boolean().optional(), completed: z.boolean().optional(), scenes: z.array(sceneSchema).optional(), scenesConfirmed: z.boolean().optional(), sceneHistory: z.array(z.object({ scenes: z.array(sceneSchema), confirmed: z.boolean(), savedAt: z.string() }).strict()).optional(), shots: z.array(shotSchema).optional(), shotsConfirmed: z.boolean().optional(), shotHistory: z.array(z.object({ shots: z.array(shotSchema), confirmed: z.boolean(), savedAt: z.string() }).strict()).optional(), exportTask: exportTaskSchema.optional(), exports: z.array(z.object({ task: exportTaskSchema, duration: z.number().positive().finite() }).strict()).optional() }).strict();
const draftSchema = z.object({ sourceId: z.string().uuid(), episodes: z.array(z.object({ title: z.string().min(1), script: z.string().min(1) }).strict()).min(1).max(100) }).strict();
const autoRunConfigSchema = z.object({ visualStyle: z.string().min(1).max(4000), textModel: z.string().min(1), imageModel: z.string().min(1), fallbackImageModel: z.string(), imageRatio: z.string(), videoModel: z.string(), videoResolution: z.string(), videoRatio: z.string(), generateVideos: z.boolean(), videoConcurrency: z.number().int().min(1).max(10) }).strict();
const projectSchema = z.object({ assetGroupNodeIds: z.partialRecord(z.enum(["character", "scene", "prop"]), z.string()).optional(), sourceVideoMode: z.literal(true).optional(), sourceVideoRole: sourceVideoRolesSchema.optional(), sourceVideoCharacterAssetIds: z.array(z.string().uuid()).max(2).refine(ids => new Set(ids).size === ids.length).optional(), autoRunConfig: autoRunConfigSchema.optional(), videoConfig: seriesVideoConfigSchema.optional(), allVideosConfig: seriesVideoConfigSchema.optional(), currentEpisodeId: z.string().uuid().optional(), overviewCanvases: z.literal(true).optional(), pendingVideoNodeRemovals: z.array(z.object({ canvasId: z.string().min(1), nodeId: z.string().min(1) }).strict()).optional(), version: z.literal(1), id: z.string().uuid(), title: z.string().min(1), outlineModel: z.object({ providerId: z.string().min(1), modelId: z.string().min(1) }).strict().optional(), promptModel: z.object({ providerId: z.string().min(1), modelId: z.string().min(1) }).strict().optional(), scriptMode: z.enum(["single", "full"]).optional(), scriptSourceId: z.string().uuid().optional(), episodesLocked: z.boolean().optional(), visualStyle: z.string().max(4000).optional(), visualStyleSpec: z.string().max(12000).optional(), sources: z.array(sourceSchema), episodes: z.array(episodeSchema), assets: z.array(assetSchema).optional(), splitDraft: draftSchema.optional() }).strict().superRefine((project, ctx) => {
  const sourceIds = new Set(project.sources.map(source => source.id));
  if (sourceIds.size !== project.sources.length) ctx.addIssue({ code: "custom", message: "剧本来源标识重复" });
  if (new Set(project.episodes.map(episode => episode.id)).size !== project.episodes.length || new Set(project.episodes.map(episode => episode.number)).size !== project.episodes.length) ctx.addIssue({ code: "custom", message: "分集标识或集号重复" });
  if (project.episodes.some(episode => !sourceIds.has(episode.sourceId))) ctx.addIssue({ code: "custom", message: "分集引用的剧本来源不存在" });
  if (project.scriptSourceId && !sourceIds.has(project.scriptSourceId)) ctx.addIssue({ code: "custom", message: "整本剧本来源不存在" });
  if (project.splitDraft && !sourceIds.has(project.splitDraft.sourceId)) ctx.addIssue({ code: "custom", message: "分集草稿引用的剧本来源不存在" });
  if (new Set((project.assets ?? []).map(asset => asset.id)).size !== (project.assets ?? []).length) ctx.addIssue({ code: "custom", message: "资产标识重复" });
  const episodeIds = new Set(project.episodes.map(episode => episode.id));
  if (project.assets?.some(asset => asset.episodeIds?.some(id => !episodeIds.has(id)))) ctx.addIssue({ code: "custom", message: "资产引用的分集不存在" });
  for (const episode of project.episodes) for (const shot of episode.shots ?? []) {
    if (new Set((shot.assetRefs ?? []).map(ref => ref.assetId)).size !== (shot.assetRefs ?? []).length) ctx.addIssue({ code: "custom", message: "分镜中资产引用重复" });
    for (const ref of shot.assetRefs ?? []) {
      const asset = project.assets?.find(item => item.id === ref.assetId);
      if (!asset || ref.derivative && !asset.derivatives?.includes(ref.derivative) || ref.imageId && !(ref.derivative ? asset.derivativeImages?.find(item => item.name === ref.derivative)?.images : asset.images)?.some(image => image.id === ref.imageId)) ctx.addIssue({ code: "custom", message: "分镜引用的资产或图片不存在" });
    }
  }
});

export type SeriesProject = z.infer<typeof projectSchema>;
export type SeriesShot = z.infer<typeof shotSchema>;
export type ShotVideoTask = z.infer<typeof videoTaskSchema>;
export type EpisodeExportTask = z.infer<typeof exportTaskSchema>;
export type SeriesScene = z.infer<typeof sceneSchema>;
export type SeriesAsset = z.infer<typeof assetSchema>;

export function currentAssetImage(asset: SeriesAsset) {
  return asset.images.find(image => image.id === asset.selectedImageId) ?? asset.images.at(-1);
}
export type AssetImageTask = z.infer<typeof assetTaskSchema>;
const projectsDirectory = "剧集";
export function originalSeriesFilename(title: string) {
  return title.replace(/[\\/:*?"<>|]/g, " ").trim() || "未命名剧集";
}
export async function newSeriesProjectPath(directory: string, title: string) {
  await ensureSeriesFolders(directory, projectsDirectory);
  const { entries } = await useWorkspaceFiles(directory).list(projectsDirectory);
  const occupied = new Set(entries.map(entry => entry.name.toLowerCase()));
  const name = originalSeriesFilename(title);
  let candidate = name + ".json";
  for (let suffix = 2; occupied.has(candidate.toLowerCase()); suffix++) candidate = name + " " + suffix + ".json";
  return projectsDirectory + "/" + candidate;
}
export type SeriesProjectEntry = { path: string; title: string };
export async function listSeriesProjects(directory: string): Promise<SeriesProjectEntry[]> {
  const files = useWorkspaceFiles(directory);
  const root = await files.list();
  if (!root.entries.some(entry => entry.type === "directory" && entry.name === projectsDirectory)) return [];
  const { entries } = await files.list(projectsDirectory);
  const projects = await Promise.all(entries.filter(entry => entry.type === "file" && /\.json$/i.test(entry.name)).map(async entry => {
    let value: unknown;
    try { value = await files.readJson(entry.path); }
    catch (cause) { if (cause instanceof SyntaxError) return; throw cause; }
    if (!isOriginalSeries(value)) return;
    const project = projectSchema.parse(await readOriginalSeries(value, entry.path));
    return { entry: { path: entry.path, title: project.title }, updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0 };
  }));
  return projects.flatMap(project => project ? [project] : []).sort((a, b) => b.updatedAt - a.updatedAt).map(project => project.entry);
}

export function createSeriesProject(title: string): SeriesProject {
  return projectSchema.parse({ version: 1, id: crypto.randomUUID(), title: title.trim(), sources: [], episodes: [] });
}

export function setVisualStyle(project: SeriesProject, visualStyle: string): SeriesProject {
  return projectSchema.parse({ ...project, visualStyle: visualStyle.trim(), ...(project.visualStyle?.trim() !== visualStyle.trim() ? { visualStyleSpec: undefined } : {}) });
}

/** Locate model-proposed boundaries against the original text, retaining all characters. */
function splitOriginal(text: string, starts: string[]): string[] {
  if (starts[0] !== "") throw new Error("第一段的起始标记必须为空");
  const boundaries = [0];
  for (const marker of starts.slice(1)) {
    if (marker.length < 4 || marker.length > 160) throw new Error("起始标记长度须为 4 至 160 个字符");
    const index = text.indexOf(marker, boundaries[boundaries.length - 1]! + 1);
    if (index < 0 || text.indexOf(marker, index + 1) >= 0) throw new Error("AI 给出的起始标记不存在或不唯一，请重试或手动调整");
    boundaries.push(index);
  }
  const sections = starts.map((_, index) => text.slice(boundaries[index], boundaries[index + 1] ?? text.length));
  if (sections.some(section => !section.trim())) throw new Error("AI 给出了空段，请重试");
  return sections;
}

export function splitFromMarkers(project: SeriesProject, sourceId: string, output: unknown): SeriesProject {
  const source = project.sources.find(item => item.id === sourceId);
  if (!source) throw new Error("剧本来源不存在，请重新选择");
  const result = z.object({ episodes: z.array(z.object({ title: z.string().trim().min(1), start: z.string() }).strict()).min(1).max(100) }).strict().parse(output);
  const sections = splitOriginal(source.text, result.episodes.map(item => item.start));
  const episodes = result.episodes.map((item, index) => ({ title: item.title, script: sections[index]! }));
  return setSplitDraft(project, sourceId, { episodes });
}

/** Model output is untrusted. Preserve every non-whitespace source character in order. */
export function setSplitDraft(project: SeriesProject, sourceId: string, output: unknown): SeriesProject {
  const source = project.sources.find(item => item.id === sourceId);
  if (!source) throw new Error("剧本来源不存在，请重新选择");
  if (project.episodes.some(item => item.sourceId === sourceId)) throw new Error("该来源已有分集，不能覆盖已有内容");
  const result = z.object({ episodes: draftSchema.shape.episodes }).strict().parse(output);
  const compact = (text: string) => text.replace(/\s/gu, "");
  if (compact(result.episodes.map(item => item.script).join("")) !== compact(source.text)) throw new Error("AI 分集结果没有按顺序完整保留原文，请缩小剧本范围后重试");
  return projectSchema.parse({ ...project, splitDraft: { sourceId, episodes: result.episodes } });
}

export function confirmSplit(project: SeriesProject): SeriesProject {
  const draft = project.splitDraft;
  if (!draft) throw new Error("没有待确认的分集草稿");
  const checked = setSplitDraft(project, draft.sourceId, { episodes: draft.episodes });
  const next = Math.max(0, ...project.episodes.map(item => item.number)) + 1;
  const episodes = checked.splitDraft!.episodes.map((item, index) => ({ id: crypto.randomUUID(), number: next + index, title: item.title, sourceId: draft.sourceId, script: item.script, confirmed: true, shots: [], shotsConfirmed: false }));
  const { splitDraft: _draft, ...rest } = checked;
  return projectSchema.parse({ ...rest, episodes: [...project.episodes, ...episodes] });
}

export function updateEpisode(project: SeriesProject, episodeId: string, change: { canvasNodeId?: string; nativeScriptSynced?: boolean; title?: string; summary?: string; script?: string; sourceVideo?: SeriesProject["episodes"][number]["sourceVideo"]; productionStarted?: boolean; confirmed?: boolean; completed?: boolean; scenes?: SeriesScene[]; scenesConfirmed?: boolean; shots?: SeriesShot[]; shotsConfirmed?: boolean }): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode) throw new Error("分集不存在");
  if (change.shots && episode.shots?.some(shot => shot.videoTask?.state === "pending" && !change.shots!.some(next => next.id === shot.id))) throw new Error("存在未核查的视频任务，不能删除或替换所属分镜");
  const changedScript = change.script !== undefined && change.script !== episode.script;
  const changedScenes = change.scenes !== undefined && JSON.stringify(change.scenes) !== JSON.stringify(episode.scenes ?? []);
  const sceneHistory = changedScenes && episode.scenes?.length ? [...(episode.sceneHistory ?? []), { scenes: episode.scenes, confirmed: episode.scenesConfirmed === true, savedAt: new Date().toISOString() }] : episode.sceneHistory;
  const changedShots = change.shots !== undefined && JSON.stringify(change.shots) !== JSON.stringify(episode.shots ?? []);
  const shotHistory = changedShots && episode.shots?.length ? [...(episode.shotHistory ?? []), { shots: episode.shots, confirmed: episode.shotsConfirmed === true, savedAt: new Date().toISOString() }] : episode.shotHistory;
  const proposedShots = change.shots ?? episode.shots;
  const reviewedShots = proposedShots?.map(shot => {
    const previous = episode.shots?.find(item => item.id === shot.id);
    const contentChanged = previous && JSON.stringify([previous.scene, previous.description, previous.dialogue, previous.duration, previous.videoPrompt, previous.assetRefs]) !== JSON.stringify([shot.scene, shot.description, shot.dialogue, shot.duration, shot.videoPrompt, shot.assetRefs]);
    return (changedScript || changedScenes || contentChanged) && shot.selectedVideoId ? { ...shot, videoNeedsReview: true } : shot;
  });
  const next = { ...episode, ...change, ...(reviewedShots ? { shots: reviewedShots } : {}), ...(sceneHistory ? { sceneHistory } : {}), ...(shotHistory ? { shotHistory } : {}), ...(changedScript ? { confirmed: false, scenesConfirmed: false, shotsConfirmed: false } : {}), ...(changedScenes ? { scenesConfirmed: false, shotsConfirmed: false } : {}), ...(changedShots ? { shotsConfirmed: false } : {}), ...(changedScript || changedScenes ? { productionStarted: false } : {}), ...(changedScript || changedScenes || changedShots ? { completed: false } : {}) };
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? next : item) });
}

export function setEpisodeCanvas(project: SeriesProject, episodeId: string, canvasPath: string): SeriesProject {
  if (!project.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
  const key = (path: string) => path.replaceAll("\\", "/").toLocaleLowerCase();
  if (project.episodes.some(episode => episode.id !== episodeId && episode.canvasPath && key(episode.canvasPath) === key(canvasPath))) throw new Error("此画布已关联其他分集");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(episode => episode.id === episodeId ? { ...episode, canvasPath } : episode) });
}

export function setEpisodeCanvasTextNodes(project: SeriesProject, episodeId: string, canvasTextNodes: NonNullable<SeriesProject["episodes"][number]["canvasTextNodes"]>): SeriesProject {
  if (!project.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
  if (new Set(canvasTextNodes.map(item => item.key)).size !== canvasTextNodes.length || new Set(canvasTextNodes.map(item => item.nodeId)).size !== canvasTextNodes.length) throw new Error("分集文本节点关联重复");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, canvasTextNodes } : item) });
}

export function setPromptSyncPending(project: SeriesProject, episodeId: string, shotId: string, pending: boolean): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode?.shots?.some(shot => shot.id === shotId)) throw new Error("分镜不存在");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, shots: item.shots!.map(shot => shot.id === shotId ? { ...shot, promptSyncPending: pending || undefined } : shot) } : item) });
}

export function setShotCanvas(project: SeriesProject, episodeId: string, shotId: string, canvas: NonNullable<SeriesShot["canvas"]>, prompt?: Pick<SeriesShot, "videoPrompt" | "videoPromptRefs">): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode?.shots?.some(shot => shot.id === shotId)) throw new Error("分镜不存在");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, shots: item.shots!.map(shot => shot.id === shotId ? { ...shot, ...prompt, canvas } : shot) } : item) });
}

// 只更新分镜图，不触发分镜确认状态、历史或视频复核。
export function setShotStoryboardImages(project: SeriesProject, episodeId: string, shotId: string, images: NonNullable<SeriesShot["storyboardImages"]>): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode?.shots?.some(shot => shot.id === shotId)) throw new Error("分镜不存在");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, shots: item.shots!.map(shot => shot.id === shotId ? { ...shot, storyboardImages: images.length ? images : undefined } : shot) } : item) });
}

export function setEpisodeCanvasAssets(project: SeriesProject, episodeId: string, canvasAssets: NonNullable<SeriesProject["episodes"][number]["canvasAssets"]>): SeriesProject {
  if (!project.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
  if (new Set(canvasAssets.map(item => JSON.stringify([item.assetId, item.derivative ?? null]))).size !== canvasAssets.length || new Set(canvasAssets.map(item => item.nodeId)).size !== canvasAssets.length) throw new Error("分集资产节点关联重复");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(episode => episode.id === episodeId ? { ...episode, canvasAssets } : episode) });
}

export function setEpisodeCanvasVoices(project: SeriesProject, episodeId: string, canvasVoices: NonNullable<SeriesProject["episodes"][number]["canvasVoices"]>): SeriesProject {
  if (!project.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
  if (new Set(canvasVoices.map(item => item.assetId)).size !== canvasVoices.length || new Set(canvasVoices.map(item => item.nodeId)).size !== canvasVoices.length) throw new Error("音色节点关联重复");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, canvasVoices } : item) });
}

export function mergeAssets(project: SeriesProject, episodeId: string, output: unknown): SeriesProject {
  if (!project.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
  const parsed = z.object({ assets: z.array(z.object({ kind: z.enum(["character", "scene", "prop"]), name: z.string().trim().min(1), description: z.string(), prompt: z.string(), aliases: z.array(z.string().trim().min(1)).optional(), derivatives: z.array(z.string().trim().min(1)).optional(), derivativeNotes: z.record(z.string().trim().min(1), z.string().trim().min(1).max(500)).optional(), voiceDescription: z.string().trim().min(1).max(500).optional() }).strict()).max(500) }).strict().parse(output);
  const assets = [...(project.assets ?? [])];
  const key = (name: string) => name.trim().toLocaleLowerCase();
  for (const item of parsed.assets) {
    const names = new Set([item.name, ...(item.aliases ?? [])].map(key));
    const exact = assets.find(asset => asset.kind === item.kind && key(asset.name) === key(item.name));
    const matches = exact ? [exact] : assets.filter(asset => asset.kind === item.kind && [asset.name, ...(asset.aliases ?? [])].some(name => names.has(key(name))));
    if (matches.length > 1) throw new Error(`资产“${item.name}”的别名匹配多个已有资产，请核对后重试`);
    const asset = matches[0];
    if (asset) {
      const aliases = [...new Set([...(asset.aliases ?? []), item.name, ...(item.aliases ?? [])])].filter(name => key(name) !== key(asset.name) && (!assets.some(other => other.id !== asset.id && other.kind === asset.kind && key(other.name) === key(name)) || (asset.aliases ?? []).some(existing => key(existing) === key(name))));
      const derivatives = [...new Set([...(asset.derivatives ?? []), ...(item.derivatives ?? [])])];
      // 已有描述可能经人工核对，只补充新衍生项的描述。
      const derivativeNotes = { ...item.derivativeNotes, ...asset.derivativeNotes };
      const prompt = asset.prompt.trim() ? asset.prompt : item.prompt.trim() || asset.prompt;
      const description = asset.description.trim() ? asset.description : item.description.trim() || asset.description;
      const voiceDescription = asset.voiceDescription ?? item.voiceDescription;
      assets[assets.indexOf(asset)] = { ...asset, prompt, description, ...(voiceDescription ? { voiceDescription } : {}), ...(aliases.length ? { aliases } : {}), ...(derivatives.length ? { derivatives } : {}), ...(Object.keys(derivativeNotes).length ? { derivativeNotes } : {}), episodeIds: [...new Set([...(asset.episodeIds ?? []), episodeId])] };
    } else {
      const aliases = [...new Set(item.aliases ?? [])].filter(name => key(name) !== key(item.name));
      const derivatives = [...new Set(item.derivatives ?? [])];
      assets.push({ ...item, ...(aliases.length ? { aliases } : {}), ...(derivatives.length ? { derivatives } : {}), id: crypto.randomUUID(), episodeIds: [episodeId], images: [] });
    }
  }
  return projectSchema.parse({ ...project, assets });
}

export function updateAsset(project: SeriesProject, assetId: string, change: { name?: string; description?: string; prompt?: string; derivativeNotes?: Record<string, string>; voiceDescription?: string }): SeriesProject {
  const original = project.assets?.find(asset => asset.id === assetId);
  if (!original) throw new Error("资产不存在");
  const name = (change.name ?? original.name).trim();
  const nameChanged = name !== original.name;
  const contentChanged = (change.description ?? original.description) !== original.description || (change.prompt ?? original.prompt) !== original.prompt;
  const changed = nameChanged || contentChanged;
  const needsShotReview = contentChanged || (nameChanged && !!original.name && !!name);
  const next = project.assets!.map(asset => asset.id === assetId ? { ...asset, ...change, ...(change.derivativeNotes && !Object.keys(change.derivativeNotes).length ? { derivativeNotes: undefined } : {}), ...(change.voiceDescription !== undefined && !change.voiceDescription.trim() ? { voiceDescription: undefined } : {}), ...(changed ? { history: [...(asset.history ?? []), { name: asset.name, description: asset.description, prompt: asset.prompt, savedAt: new Date().toISOString() }] } : {}) } : asset);
  const keys = next.filter(asset => asset.name.trim()).map(asset => `${asset.kind}:${asset.name.trim().toLocaleLowerCase()}`);
  if (new Set(keys).size !== keys.length) throw new Error("相同类别的资产名称不能重复");
  return projectSchema.parse({ ...project, assets: next, episodes: needsShotReview ? project.episodes.map(episode => episode.shots?.some(shot => shot.assetRefs?.some(ref => ref.assetId === assetId)) ? { ...episode, shotsConfirmed: false, shots: episode.shots.map(shot => shot.assetRefs?.some(ref => ref.assetId === assetId) && shot.selectedVideoId ? { ...shot, videoNeedsReview: true } : shot) } : episode) : project.episodes });
}

export function detachEpisodeAsset(project: SeriesProject, episodeId: string, assetId: string): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode || !project.assets?.some(asset => asset.id === assetId)) throw new Error("分集或资产不存在");
  if (episode.shots?.some(shot => shot.videoTask?.state === "pending" && shot.assetRefs?.some(ref => ref.assetId === assetId))) throw new Error("该资产存在未核查的视频任务");
  const affected = episode.shots?.some(shot => shot.assetRefs?.some(ref => ref.assetId === assetId)) ?? false;
  const shots = episode.shots?.map(shot => {
    const linked = shot.assetRefs?.some(ref => ref.assetId === assetId) ?? false;
    return { ...shot, ...(shot.assetRefs ? { assetRefs: shot.assetRefs.filter(ref => ref.assetId !== assetId) } : {}), ...(shot.canvas?.assetNodes ? { canvas: { ...shot.canvas, assetNodes: shot.canvas.assetNodes.filter(node => node.assetId !== assetId) } } : {}), ...(linked && shot.selectedVideoId ? { videoNeedsReview: true } : {}) };
  });
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id !== episodeId ? item : { ...item, ...(shots ? { shots } : {}), ...(affected ? { shotsConfirmed: false } : {}), ...(item.canvasAssets ? { canvasAssets: item.canvasAssets.filter(node => node.assetId !== assetId) } : {}), ...(item.canvasVoices ? { canvasVoices: item.canvasVoices.filter(node => node.assetId !== assetId) } : {}) }) });
}
export function removeSeriesAsset(project: SeriesProject, assetId: string): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset) throw new Error("资产不存在");
  if (asset.imageTask?.state === "pending" || asset.derivativeImages?.some(item => item.imageTask?.state === "pending")) throw new Error("该资产有未核查的图片任务");
  if (project.episodes.some(episode => episode.shots?.some(shot => shot.assetRefs?.some(ref => ref.assetId === assetId)) || episode.canvasAssets?.some(item => item.assetId === assetId) || episode.canvasVoices?.some(item => item.assetId === assetId))) throw new Error("请先清理分镜和画布关联");
  const sourceVideoCharacterAssetIds = project.sourceVideoCharacterAssetIds?.filter(id => id !== assetId);
  return projectSchema.parse({ ...project, ...(sourceVideoCharacterAssetIds ? { sourceVideoCharacterAssetIds } : {}),
    assets: project.assets!.filter(item => item.id !== assetId) });
}

export function setAssetVoice(project: SeriesProject, assetId: string, voice?: { path: string; mimeType: string }): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset || asset.kind !== "character") throw new Error("人物资产不存在");
  if (project.episodes.some(episode => episode.shots?.some(shot => shot.videoTask?.state === "pending" && shot.assetRefs?.some(ref => ref.assetId === assetId)))) throw new Error("该人物存在未核查的视频任务，请先检查任务");
  const changed = JSON.stringify(asset.voice) !== JSON.stringify(voice);
  return projectSchema.parse({ ...project, assets: project.assets!.map(item => item.id === assetId ? { ...item, voice } : item), episodes: changed ? project.episodes.map(episode => ({ ...episode, shots: episode.shots?.map(shot => shot.selectedVideoId && shot.assetRefs?.some(ref => ref.assetId === assetId) ? { ...shot, videoNeedsReview: true } : shot) })) : project.episodes });
}

export function updateDerivativeImage(project: SeriesProject, assetId: string, name: string, update: (item: z.infer<typeof derivativeImageSchema>) => z.infer<typeof derivativeImageSchema>): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset?.derivatives?.includes(name)) throw new Error("衍生项不存在");
  const items = [...(asset.derivativeImages ?? [])];
  const index = items.findIndex(item => item.name === name);
  const previous = index < 0 ? { name, images: [] } : items[index]!;
  const next = update(previous);
  if (next.name !== name) throw new Error("衍生项名称不匹配");
  if (previous.imageTask?.state === "pending" && previous.imageTask.taskId !== next.imageTask?.taskId) throw new Error("衍生项存在待核查的任务");
  if (index < 0) items.push(next); else items[index] = next;
  const changed = next.selectedImageId && next.selectedImageId !== previous.selectedImageId;
  const episodes = changed ? project.episodes.map(episode => ({ ...episode, shots: episode.shots?.map(shot => shot.assetRefs?.some(ref => ref.assetId === assetId && ref.derivative === name && !ref.needsReview && ref.imageId !== next.selectedImageId) ? { ...shot, assetRefs: shot.assetRefs.map(ref => ref.assetId === assetId && ref.derivative === name && !ref.needsReview ? { ...ref, imageId: next.selectedImageId } : ref), ...(shot.selectedVideoId ? { videoNeedsReview: true } : {}) } : shot) })) : project.episodes;
  return projectSchema.parse({ ...project, episodes, assets: project.assets!.map(item => item.id === assetId ? { ...item, derivativeImages: items } : item) });
}

export function addAssetImage(project: SeriesProject, assetId: string, path: string, mimeType: string): SeriesProject {
  if (!project.assets?.some(asset => asset.id === assetId)) throw new Error("资产不存在");
  const image = { id: crypto.randomUUID(), path, mimeType };
  return selectAssetImage(projectSchema.parse({ ...project, assets: project.assets.map(asset => asset.id === assetId ? { ...asset, images: [...asset.images, image] } : asset) }), assetId, image.id);
}

export function setAssetTask(project: SeriesProject, assetId: string, task: AssetImageTask): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset) throw new Error("资产不存在");
  if (asset.imageTask?.state === "pending" && asset.imageTask.taskId !== task.taskId) throw new Error("资产存在未确认的生成任务，请先检查任务");
  return projectSchema.parse({ ...project, assets: project.assets!.map(item => item.id === assetId ? { ...item, imageTask: task } : item) });
}

export function completeAssetTask(project: SeriesProject, assetId: string, taskId: string, files: { path: string; mimeType: string; mediaType: string }[]): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset?.imageTask || asset.imageTask.taskId !== taskId) throw new Error("生成任务与当前资产不匹配");
  if (!files.length || files.some(file => file.mediaType !== "image")) throw new Error("任务没有返回有效图片");
  const images = [...asset.images];
  for (const file of files) if (!images.some(image => image.path === file.path)) images.push({ id: crypto.randomUUID(), path: file.path, mimeType: file.mimeType, taskId });
  const completed = projectSchema.parse({ ...project, assets: project.assets!.map(item => item.id === assetId ? { ...item, images, imageTask: { ...asset.imageTask!, state: "succeeded" } } : item) });
  return selectAssetImage(completed, assetId, images.find(image => image.path === files[0]!.path)!.id);
}

export function selectAssetImage(project: SeriesProject, assetId: string, imageId: string): SeriesProject {
  const asset = project.assets?.find(item => item.id === assetId);
  if (!asset?.images.some(image => image.id === imageId)) throw new Error("资产图片不存在");
  const changed = asset.selectedImageId !== imageId;
  return projectSchema.parse({ ...project, assets: project.assets!.map(item => item.id === assetId ? { ...item, selectedImageId: imageId, ...(changed ? { canvasImageNodeId: undefined } : {}) } : item), episodes: changed ? project.episodes.map(episode => ({ ...episode, shots: episode.shots?.map(shot => shot.assetRefs?.some(ref => ref.assetId === assetId && !ref.derivative && !ref.needsReview && ref.imageId !== imageId) ? { ...shot, assetRefs: shot.assetRefs.map(ref => ref.assetId === assetId && !ref.derivative && !ref.needsReview ? { ...ref, imageId } : ref), ...(shot.selectedVideoId ? { videoNeedsReview: true } : {}) } : shot) })) : project.episodes });
}

function updateShotProduction(project: SeriesProject, episodeId: string, shotId: string, update: (shot: SeriesShot) => SeriesShot): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  const shot = episode?.shots?.find(item => item.id === shotId);
  if (!episode || !shot) throw new Error("分集或分镜不存在");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, shots: item.shots!.map(value => value.id === shotId ? update(value) : value) } : item) });
}

export function saveShotPrompt(project: SeriesProject, episodeId: string, shotId: string, prompt: Pick<SeriesShot, "videoPrompt" | "videoPromptRefs">): SeriesProject {
  return updateShotProduction(project, episodeId, shotId, shot => ({ ...shot, ...prompt, promptSyncPending: true }));
}

export function recordCanvasVideo(project: SeriesProject, episodeId: string, shot: SeriesShot, file: { url: string; mimeType: string }): SeriesProject {
  const selected = currentShotVideo(shot);
  if (!shot.canvas || (shot.canvas.lastVideoPath === file.url && selected?.path === file.url)) return project;
  return updateShotProduction(project, episodeId, shot.id, current => {
    if (!current.canvas || current.canvas.canvasId !== shot.canvas!.canvasId || current.canvas.nodeId !== shot.canvas!.nodeId)
      throw new Error("分镜已关联到其他画布，请重新同步");
    const videos = [...(current.videos ?? [])];
    let candidate = videos.find(video => video.path === file.url);
    if (!candidate) {
      candidate = { id: crypto.randomUUID(), path: file.url, mimeType: file.mimeType, importedAt: new Date().toISOString() };
      videos.push(candidate);
    }
    return { ...current, videos, selectedVideoId: candidate.id, videoStatus: adoptedVideoStatus(current), canvas: { ...current.canvas, lastVideoPath: file.url },
      videoNeedsReview: selected?.path === file.url ? current.videoNeedsReview : !!current.assetRefs?.some(ref => ref.needsReview) };
  });
}

export function setVideoTask(project: SeriesProject, episodeId: string, shotId: string, task: ShotVideoTask): SeriesProject {
  const updated = updateShotProduction(project, episodeId, shotId, shot => {
    if (shot.videoTask?.state === "pending" && shot.videoTask.taskId !== task.taskId) throw new Error("本板存在未确认的生成任务，请先检查任务");
    return { ...shot, videoTask: task, videoStatus: task.state, nativeVideoFailure: undefined };
  });
  if (task.state === "pending" && !updated.episodes.find(episode => episode.id === episodeId)?.shotsConfirmed) {
    return updateEpisode(updated, episodeId, { shotsConfirmed: true });
  }
  return updated;
}

export function completeVideoTask(project: SeriesProject, episodeId: string, shotId: string, taskId: string, files: { path: string; mimeType: string; mediaType: string }[]): SeriesProject {
  if (!files.length || files.some(file => file.mediaType !== "video")) throw new Error("任务没有返回有效视频");
  return updateShotProduction(project, episodeId, shotId, shot => {
    if (shot.videoTask?.taskId !== taskId) throw new Error("生成任务与当前分镜不匹配");
    const task = { ...shot.videoTask, state: "succeeded" as const };
    const videos = [...(shot.videos ?? [])];
    for (const file of files) if (!videos.some(video => video.path === file.path)) videos.push({ id: crypto.randomUUID(), path: file.path, mimeType: file.mimeType, task });
    const current = videos.find(video => video.path === files[files.length - 1]!.path)!;
    const { images, voices } = shotReferences(shot, project.assets ?? []);
    const submittedVoices = task.voiceReferences ?? [];
    const sameImages = images.length === task.references.length && images.every((image, index) => {
      const submitted = task.references[index]!;
      return image.assetId === submitted.assetId && image.imageId === submitted.imageId && image.path === submitted.path && image.mimeType === submitted.mimeType;
    });
    const sameVoices = voices.length === submittedVoices.length && voices.every((voice, index) => {
      const submitted = submittedVoices[index]!;
      return voice.assetId === submitted.assetId && voice.path === submitted.path && voice.mimeType === submitted.mimeType;
    });
    const videoNeedsReview = !sameImages || !sameVoices || !!shot.assetRefs?.some(ref => ref.needsReview) ||
      (!!shot.videoNeedsReview && !project.episodes.find(episode => episode.id === episodeId)?.shotsConfirmed);
    return { ...shot, videoTask: task, videoStatus: task.state, videos, selectedVideoId: current.id, videoNeedsReview };
  });
}

function adoptedVideoStatus(shot: SeriesShot) {
  return shot.videoTask?.state ?? (shot.nativeVideoFailure ? "failed" : "succeeded");
}

export function selectShotVideo(project: SeriesProject, episodeId: string, shotId: string, videoId: string): SeriesProject {
  return updateShotProduction(project, episodeId, shotId, shot => {
    if (!shot.videos?.some(video => video.id === videoId)) throw new Error("视频候选不存在");
    return { ...shot, selectedVideoId: videoId, videoStatus: adoptedVideoStatus(shot), videoNeedsReview: false };
  });
}

export function addShotVideo(project: SeriesProject, episodeId: string, shotId: string, path: string, mimeType: string): SeriesProject {
  return updateShotProduction(project, episodeId, shotId, shot => ({ ...shot, videos: [...(shot.videos ?? []), { id: crypto.randomUUID(), path, mimeType, importedAt: new Date().toISOString() }] }));
}

export function currentShotVideo(shot: SeriesShot) {
  const selected = shot.videos?.find(video => video.id === shot.selectedVideoId);
  if (selected) return selected;
  if (shot.videoTask?.state !== "succeeded") return undefined;
  return shot.videos?.findLast(video => video.task?.taskId === shot.videoTask?.taskId);
}

export function reviewedShotVideo(shot: SeriesShot) {
  return shot.videoNeedsReview ? undefined : currentShotVideo(shot);
}

export function shotReadyForEpisodeCompletion(shot: SeriesShot) {
  return shot.videoStatus === "succeeded";
}

export function episodeExportInputs(project: SeriesProject, episodeId: string) {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode?.shotsConfirmed || !episode.shots?.length) throw new Error("请先确认本集分镜");
  return episode.shots.map((shot, index) => {
    const video = reviewedShotVideo(shot);
    if (!video) throw new Error(`第 ${index + 1} 板尚未采用视频或视频待复核`);
    return { shotId: shot.id, videoId: video.id, path: video.path };
  });
}

export function setEpisodeExportTask(project: SeriesProject, episodeId: string, task: EpisodeExportTask): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  if (!episode) throw new Error("分集不存在");
  if (episode.exportTask?.state === "pending" && episode.exportTask.id !== task.id) throw new Error("本集有未核查的导出任务");
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, exportTask: task } : item) });
}

export function completeEpisodeExport(project: SeriesProject, episodeId: string, taskId: string, duration: number): SeriesProject {
  const episode = project.episodes.find(item => item.id === episodeId);
  const task = episode?.exportTask;
  if (!task || task.id !== taskId || task.state !== "pending") throw new Error("导出任务与当前分集不匹配");
  const currentIds = episodeExportInputs(project, episodeId).map(item => item.videoId);
  if (JSON.stringify(currentIds) !== JSON.stringify(task.clipIds)) throw new Error("分镜选片已变化，无法将成片登记为当前版本");
  const completed = { ...task, state: "succeeded" as const };
  return projectSchema.parse({ ...project, episodes: project.episodes.map(item => item.id === episodeId ? { ...item, exportTask: completed, exports: [...(item.exports ?? []), { task: completed, duration }] } : item) });
}

export function parseStoryboard(output: unknown, scenes: SeriesScene[], assets: SeriesAsset[]): SeriesShot[] {
  if (!scenes.length) throw new Error("请先生成分场大纲");
  const board = z.object({
    sceneIndex: z.number().int().min(1).max(scenes.length),
    title: z.string().trim().min(1), prompt: z.string().trim().min(1),
    dialogue: z.string(), duration: z.number().finite().positive().max(15),
    characters: z.array(z.string()).default([]), props: z.array(z.string()).default([]),
    derivatives: z.record(z.string(), z.string()).catch({}).default({}),
  });
  const boards = z.array(board).min(1).max(500).safeParse(output);
  if (!boards.success) throw new Error("分镜板解析失败，请重新生成");
  return boards.data.map(item => {
    const scene = scenes[item.sceneIndex - 1]!.title;
    const key = (name: string) => name.trim().toLocaleLowerCase();
    const aliases = (asset: SeriesAsset) => [asset.name, ...(asset.aliases ?? [])].map(key).filter(Boolean);
    // 名单字段按名称或别名完全匹配；@引用后可能紧跟正文，取开头命中的最长名称；场景再用分场标题的地点部分兜底。
    const exact = new Set([...item.characters, ...item.props, ...Object.keys(item.derivatives)].map(key));
    const mentions = Array.from(item.prompt.matchAll(/@([^\s@，。！？、；：,.!?;:()（）【】]+)/g), match => key(match[1]!));
    // 单字名称容易是其他词的开头，只接受完全一致。
    const hit = (mention: string, name: string) => mention === name || name.length >= 2 && mention.startsWith(name);
    const mentioned = new Set(mentions.flatMap(mention => {
      const hits = assets.filter(asset => aliases(asset).some(name => hit(mention, name)));
      const longest = Math.max(0, ...hits.flatMap(asset => aliases(asset).filter(name => hit(mention, name)).map(name => name.length)));
      return hits.filter(asset => aliases(asset).some(name => hit(mention, name) && name.length === longest)).map(asset => asset.id);
    }));
    const place = key(scene.split("·")[0]!.replace(/\s*\d+$/, ""));
    const assetRefs = assets.filter(asset => asset.name.trim() && (aliases(asset).some(name => exact.has(name)) || mentioned.has(asset.id)
      || asset.kind === "scene" && place.length >= 2 && aliases(asset).some(name => name.length >= 2 && (place.includes(name) || name.includes(place))))).map(asset => {
      // 模型可能照抄设定中的「状态名（描述）」，只取括号前的名称；不在已有衍生中的状态按原资产处理。
      const state = Object.entries(item.derivatives).find(([key]) => [asset.name, ...(asset.aliases ?? [])].some(name => name.trim() === key))?.[1].replace(/[（(].*$/, "").trim();
      const derivative = state && asset.derivatives?.includes(state) ? state : undefined;
      const imageId = derivative ? asset.derivativeImages?.find(image => image.name === derivative)?.selectedImageId : asset.selectedImageId;
      return { assetId: asset.id, ...(derivative ? { derivative } : {}), ...(imageId ? { imageId } : {}) };
    });
    return { id: crypto.randomUUID(), boardTitle: item.title, scene, description: item.prompt, dialogue: item.dialogue, duration: item.duration, assetRefs };
  });
}

export function importScript(project: SeriesProject, name: string, text: string, episodeNumber?: number): SeriesProject {
  if (!name.trim() || !text.trim()) throw new Error("剧本名称和内容不能为空");
  if (episodeNumber !== undefined && (!Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || project.episodes.some(episode => episode.number === episodeNumber))) throw new Error("集号无效或已存在");
  const source = { id: crypto.randomUUID(), name: name.trim(), text, importedAt: new Date().toISOString() };
  return projectSchema.parse({ ...project, sources: [...project.sources, source], episodes: episodeNumber === undefined ? project.episodes : [...project.episodes, { id: crypto.randomUUID(), number: episodeNumber, title: `第 ${episodeNumber} 集`, sourceId: source.id, script: text }] });
}

export function seriesStorage(directory: string, projectPath: string) {
  const files = useWorkspaceFiles(directory);
  async function fromRaw(raw: unknown) {
    if (!isOriginalSeries(raw)) throw new Error("不是有效的原版剧集文件");
    const project = projectSchema.parse(await readOriginalSeries(raw, projectPath));
    const autoRunConfig = autoRunConfigSchema.safeParse(raw.autoRunConfig);
    return autoRunConfig.success ? { ...project, autoRunConfig: autoRunConfig.data } : project;
  }
  return {
    async create(project: SeriesProject) {
      await files.writeJson(projectPath, writeOriginalSeries(projectSchema.parse(project)), true);
    },
    async remove() { await files.remove(projectPath); },
    async load() {
      const snapshot = await files.readTextSnapshot(projectPath);
      const project = await fromRaw(JSON.parse(snapshot.text));
      return { project, snapshot };
    },
    async save(project: SeriesProject, snapshot: { revision: string; encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" }) {
      const current = await files.readTextSnapshot(projectPath);
      if (current.revision !== snapshot.revision) throw new Error("项目已在其他位置修改，请重新打开项目");
      const raw: unknown = JSON.parse(current.text);
      if (!isOriginalSeries(raw)) throw new Error("不是有效的原版剧集文件");
      const baseline = await fromRaw(raw);
      const text = JSON.stringify(writeOriginalSeries(projectSchema.parse(project), raw, baseline), null, 2) + "\n";
      return files.writeTextSnapshot(projectPath, text, snapshot);
    },
  };
}
