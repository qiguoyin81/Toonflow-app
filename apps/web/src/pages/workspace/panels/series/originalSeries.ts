import { z } from "@toonflow/nodes-scaffold/runtime";
import { isEqual } from "lodash-es";
import { episodeCanvasPath } from "./seriesCanvasLayout";
import { shotReferences } from "./shotReferences";
import type { SeriesAsset, SeriesProject, SeriesShot } from "./seriesProject";

const uuid = z.string().uuid();
const text = z.string().default("");
const names = z.array(z.string()).default([]);
const paths = z.record(z.string(), z.string()).optional();
const scene = z.object({ id: uuid, title: z.string(), summary: text, content: text, characters: names }).passthrough();
const board = z.object({
  id: uuid, title: z.string(), sceneIndex: z.number().int().optional(), prompt: text, dialogue: text,
  characters: names, props: names, duration: z.number().positive().default(5),
  videoPrompt: z.string().optional(), videoPath: z.string().optional(), videoNodeId: z.string().optional(),
  promptSyncedText: z.string().optional(), videoSyncedPath: z.string().optional(), durationSyncedSeconds: z.number().optional(),
  assetLinked: z.boolean().optional(), voiceLinked: z.boolean().optional(),
}).passthrough();
const episode = z.object({
  id: uuid, number: z.number().int().positive(), title: z.string(), summary: text, stage: z.string().optional(),
  outlineConfirmed: z.boolean().optional(), scriptConfirmed: z.boolean().optional(), scriptSynced: z.boolean().optional(), scenesSynced: z.boolean().optional(), canvasPrepared: z.boolean().optional(),
  canvasNodeId: z.string().min(1).optional(), scriptName: text, scriptText: text, scenes: z.array(scene).default([]), boards: z.array(board).default([]),
  assetNodeIds: paths, assetNodePaths: paths, voiceNodeIds: paths, voiceNodePaths: paths,
}).passthrough();
const asset = z.object({
  id: uuid, group: z.enum(["character", "scene", "prop"]), name: z.string().trim(), prompt: text,
  episodes: z.array(z.number().int().positive()).default([]), derivatives: names,
  canvasNodeId: z.string().min(1).optional(), canvasImageNodeId: z.string().min(1).optional(),
  imagePath: z.string().optional(), voicePath: z.string().optional(),
}).passthrough();
export const seriesVideoConfigSchema = z.object({
  providerId: z.string().min(1), modelId: z.string().min(1),
  resolution: z.string().optional(), ratio: z.string().optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
});
const original = z.object({
  toonflowSeries: z.literal(true), name: z.string().trim().min(1), createdAt: z.number().optional(),
  updatedAt: z.number().optional(), scriptMode: z.enum(["single", "full"]).default("full"),
  currentEpisodeId: uuid.nullish(), scriptName: text, scriptText: text, episodesConfirmed: z.boolean().optional(),
  canvasesPrepared: z.boolean().optional(), videoStyle: z.string().optional(), videoStyleSpec: z.string().optional(),
  assetGroupNodeIds: z.partialRecord(z.enum(["character", "scene", "prop"]), z.string()).optional(),
  episodes: z.array(episode), assets: z.array(asset).default([]),
}).passthrough();

type Row = Record<string, unknown>;
type Episode = SeriesProject["episodes"][number];
const projectFields = ["sourceVideoMode", "sourceVideoRole", "sourceVideoCharacterAssetIds", "pendingVideoNodeRemovals", "splitDraft"] as const;
const episodeFields = ["sourceVideo", "canvasTextNodes", "sceneHistory", "shotHistory", "exportTask", "exports"] as const;
const sceneFields = ["dialogue", "inferredDialogue", "sourceShot", "reversePrompt", "replacePerson"] as const;
const assetFields = ["description", "voiceDescription", "aliases", "derivativeNotes", "derivativeImages", "history", "imageTask", "images"] as const;
const boardFields = ["assetRefs", "videoPromptRefs", "promptSyncPending", "videoTask", "videos", "videoNeedsReview", "reviewIssues", "videoPromptBasis", "storyboardImages"] as const;

export function isOriginalSeries(value: unknown): value is Row {
  return typeof value === "object" && value !== null && "toonflowSeries" in value && value.toonflowSeries === true;
}

function pick(value: Row, keys: readonly string[]) {
  return Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
}

function relativeMedia(path?: string) {
  if (!path || /^[\\/]|[:\u0000-\u001f]/.test(path)) return undefined;
  const parts = path.split(/[\\/]/);
  return parts.some(part => !part || part === "." || part === "..") ? undefined : parts.join("/");
}
function mimeType(path: string, media: "image" | "audio" | "video") {
  const format = path.split(".").at(-1)?.toLowerCase() ?? "";
  const types: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", png: "image/png",
    wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac",
    webm: "video/webm", mov: "video/quicktime",
  };
  const type = types[format];
  if (type?.startsWith(media + "/")) return type;
  return { image: "image/png", audio: "audio/mpeg", video: "video/mp4" }[media];
}
async function pathIdentity(path: string) {
  // The stored document uses its filename as identity. Existing Toonflow consumers use a UUID in memory.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
function fromVideo(item: z.infer<typeof board>, timestamp: string) {
  const path = relativeMedia(item.videoPath);
  const candidates = Array.isArray(item.videos) ? item.videos as NonNullable<SeriesShot["videos"]> : [];
  const current = path && candidates.find(candidate => candidate.path === path);
  if (current) return { videos: candidates, selectedVideoId: current.id };
  if (path) return {
    videos: [...candidates.filter(candidate => candidate.id !== item.id), { id: item.id, path, mimeType: mimeType(path, "video"), importedAt: timestamp }],
    selectedVideoId: item.id,
  };
  return candidates.length ? { videos: candidates } : {};
}
function decodeBoard(item: z.infer<typeof board>, parent: z.infer<typeof episode>, assets: SeriesAsset[], path: string | undefined, timestamp: string): SeriesShot {
  const scene = parent.scenes[(item.sceneIndex ?? 0) - 1];
  const mentioned = new Set([...item.characters, ...item.props, ...(scene?.title ? [scene.title] : []),
    ...Array.from(item.prompt.matchAll(/@([^\s，。；、！？@（）()【】：:]+)/g), match => match[1]!)]);
  const group = { character: 0, scene: 1, prop: 2 };
  const associated = assets.filter(asset => asset.name && [...mentioned].some(name => name.includes(asset.name))).sort((a, b) => group[a.kind] - group[b.kind]);
  const title = scene?.title || item.title || parent.title || "分镜";
  const extra = pick(item, boardFields) as Partial<SeriesShot>;
  const shot: SeriesShot = {
    ...extra, id: item.id, boardTitle: item.title, scene: title, description: item.prompt || title,
    duration: item.duration, dialogue: item.dialogue, videoPrompt: item.videoPrompt,
    assetRefs: extra.assetRefs ?? associated.map(asset => ({ assetId: asset.id, imageId: asset.selectedImageId })),
    ...fromVideo(item, timestamp),
    videoStatus: typeof item.videoStatus === "string" ? item.videoStatus : undefined,
    ...(item.videoStatus === "failed" && !extra.videoTask ? {
      nativeVideoFailure: { message: typeof item.videoError === "string" ? item.videoError : undefined },
    } : {}),
  };
  const references = shotReferences(shot, assets);
  if (item.videoPrompt && !shot.videoPromptRefs) shot.videoPromptRefs = references.available;
  if (path && item.videoNodeId) shot.canvas = {
    canvasId: path, nodeId: item.videoNodeId, lastPrompt: item.promptSyncedText, lastVideoPath: relativeMedia(item.videoSyncedPath),
    assetNodes: Array.isArray(item.assetNodes) ? item.assetNodes as NonNullable<SeriesShot["canvas"]>["assetNodes"]
      : item.assetLinked ? references.images.flatMap(ref => {
        const nodeId = parent.assetNodeIds?.[ref.assetId];
        return nodeId ? [{ assetId: ref.assetId, derivative: ref.derivative, imageId: ref.imageId, nodeId, ready: true }] : [];
      }) : undefined,
  };
  return shot;
}

export async function readOriginalSeries(raw: unknown, path: string): Promise<SeriesProject> {
  const data = original.parse(raw);
  const id = await pathIdentity(path);
  const when = new Date(data.createdAt ?? 0);
  const timestamp = Number.isFinite(when.getTime()) ? when.toISOString() : new Date(0).toISOString();
  const episodeIds = new Map(data.episodes.map(item => [item.number, item.id]));
  const assets: SeriesAsset[] = data.assets.map(item => {
    const imagePath = relativeMedia(item.imagePath), voicePath = relativeMedia(item.voicePath);
    const extra = pick(item, assetFields) as Partial<SeriesAsset>;
    const images = extra.images ?? [];
    const selected = imagePath && images.find(image => image.path === imagePath);
    const actual = imagePath && !selected ? { id: item.id, path: imagePath, mimeType: mimeType(imagePath, "image") } : undefined;
    return {
      description: "", ...extra, canvasNodeId: item.canvasNodeId, canvasImageNodeId: item.canvasImageNodeId, id: item.id, kind: item.group, name: item.name, prompt: item.prompt,
      episodeIds: [...new Set(item.episodes)].flatMap(number => episodeIds.get(number) ?? []),
      derivatives: [...new Set(item.derivatives.map(name => name.trim()).filter(Boolean))],
      images: actual ? [...images.filter(image => image.id !== actual.id), actual] : images, selectedImageId: selected ? selected.id : actual?.id,
      ...(voicePath ? { voice: { path: voicePath, mimeType: mimeType(voicePath, "audio") } } : {}),
    };
  });
  const sources = data.episodes.map(item => ({ id: item.id, name: item.scriptName || item.title, text: item.scriptText, importedAt: timestamp }));
  if (data.scriptMode === "full" || data.scriptText) sources.push({ id, name: data.scriptName || data.name, text: data.scriptText, importedAt: timestamp });
  const episodes: Episode[] = data.episodes.map(item => {
    const canvasPath = item.canvasPrepared ? episodeCanvasPath(item.number) : undefined;
    const shots = item.boards.map(board => decodeBoard(board, item, assets, canvasPath, timestamp));
    const canvasAssets = assets.flatMap(asset => {
      const nodeId = item.assetNodeIds?.[asset.id], media = relativeMedia(item.assetNodePaths?.[asset.id]);
      const image = asset.images.find(image => media ? image.path === media : image.id === asset.selectedImageId);
      return nodeId && image ? [{ assetId: asset.id, imageId: image.id, nodeId, ready: !!media }] : [];
    });
    const canvasVoices = assets.flatMap(asset => {
      const nodeId = item.voiceNodeIds?.[asset.id], media = relativeMedia(item.voiceNodePaths?.[asset.id]);
      const path = media ?? asset.voice?.path;
      return nodeId && path ? [{ assetId: asset.id, nodeId, path, mimeType: mimeType(path, "audio"), ready: !!media }] : [];
    });
    return {
      ...pick(item, episodeFields), id: item.id, number: item.number, title: item.title || "第 " + item.number + " 集", summary: item.summary,
      canvasPath, canvasAssets, canvasVoices, canvasNodeId: item.canvasNodeId, nativeScriptSynced: item.scriptSynced || undefined,
      nativeScenesSynced: item.scenesSynced && !item.canvasTextNodes || undefined, sourceId: item.id, script: item.scriptText,
      confirmed: data.scriptMode === "single" ? item.scriptConfirmed === true : (item.scriptConfirmed ?? data.episodesConfirmed), scenesConfirmed: item.outlineConfirmed,
      completed: item.stage === "done", productionStarted: item.stage === "production" || item.stage === "done" || shots.length > 0,
      scenes: item.scenes.map(scene => ({ ...pick(scene, sceneFields), id: scene.id, title: scene.title, script: scene.content, summary: scene.summary, characters: scene.characters })),
      shots, shotsConfirmed: typeof item.shotsConfirmed === "boolean" ? item.shotsConfirmed : shots.length > 0,
    };
  });
  if (Array.isArray(data.sources)) {
    // Existing import history stays in the same document. The original scriptText fields remain authoritative.
    const retained = data.sources as SeriesProject["sources"];
    for (const entry of retained) if (!sources.some(candidate => candidate.id === entry.id)) sources.push(entry);
  }
  const mode = data.scriptMode;
  const originalModel = z.object({ providerId: z.string().min(1), modelId: z.string().min(1) });
  const promptModel = originalModel.safeParse(data.promptModel), outlineModel = originalModel.safeParse(data.outlineModel);
  const videoConfig = seriesVideoConfigSchema.safeParse(data.videoConfig);
  const originalAuto = z.object({
    videoProviderId: z.string().optional(), videoModelId: z.string().optional(),
    videoResolution: z.string().optional(), videoRatio: z.string().optional(), videoConcurrency: z.number().optional(),
  }).safeParse(data.autoRunConfig).data;
  const allVideosConfig = seriesVideoConfigSchema.safeParse(data.allVideosConfig).data;
  const olderVideoConfig = seriesVideoConfigSchema.safeParse(originalAuto?.videoProviderId && originalAuto.videoModelId ? {
    providerId: originalAuto.videoProviderId, modelId: originalAuto.videoModelId,
    resolution: originalAuto.videoResolution, ratio: originalAuto.videoRatio, concurrency: originalAuto.videoConcurrency,
  } : data.allVideosConfig).data;
  const splitDraft = data.splitDraft && typeof data.splitDraft === "object" ? { ...data.splitDraft, sourceId: id } : undefined;
  return {
    ...pick(data, projectFields), splitDraft: splitDraft as SeriesProject["splitDraft"], id, version: 1, title: data.name, scriptMode: mode, episodesLocked: data.episodesConfirmed,
    currentEpisodeId: data.currentEpisodeId ?? undefined, visualStyle: data.videoStyle, visualStyleSpec: data.videoStyleSpec,
    scriptSourceId: sources.some(source => source.id === id) ? id : undefined, overviewCanvases: data.canvasesPrepared ? true : undefined,
    outlineModel: outlineModel.data, promptModel: promptModel.data, videoConfig: videoConfig.data ?? olderVideoConfig, allVideosConfig, assetGroupNodeIds: data.assetGroupNodeIds, sources, episodes, assets,
  };
}

function keyed(rows: unknown) {
  return new Map<string, Row>(Array.isArray(rows) ? rows.flatMap(row => row && typeof row.id === "string" ? [[row.id, row as Row] as const] : []) : []);
}
function mergeFields<T extends object>(target: Row, previous: T | undefined, next: T, fields: readonly (keyof T & string)[]) {
  for (const field of fields) {
    if (next[field] !== undefined) target[field] = next[field];
    else if (previous?.[field] !== undefined) delete target[field];
  }
}
function mediaBinding<T extends { assetId: string; ready: boolean }>(bindings: T[] | undefined, select: (binding: T) => string | undefined) {
  return Object.fromEntries((bindings ?? []).flatMap(binding => {
    const value = binding.ready && select(binding);
    return value ? [[binding.assetId, value]] : [];
  }));
}

export function writeOriginalSeries(project: SeriesProject, raw: Row = {}, baseline?: SeriesProject) {
  const result: Row = { ...raw, toonflowSeries: true, name: project.title, createdAt: raw.createdAt ?? Date.now(), updatedAt: Date.now() };
  const full = project.sources.find(source => source.id === project.scriptSourceId);
  if (project.scriptMode !== baseline?.scriptMode || !baseline) result.scriptMode = project.scriptMode ?? "single";
  if (!baseline || project.currentEpisodeId !== baseline.currentEpisodeId) result.currentEpisodeId = project.currentEpisodeId ?? null;
  if (!baseline || project.episodesLocked !== baseline.episodesLocked) result.episodesConfirmed = project.episodesLocked === true;
  if (!baseline || project.overviewCanvases !== baseline.overviewCanvases) result.canvasesPrepared = project.overviewCanvases === true;
  if (!baseline || project.visualStyle !== baseline.visualStyle) result.videoStyle = project.visualStyle;
  if (!baseline || project.visualStyleSpec !== baseline.visualStyleSpec) result.videoStyleSpec = project.visualStyleSpec;
  const previousFull = baseline?.sources.find(source => source.id === baseline.scriptSourceId);
  if (!isEqual(full, previousFull) || !baseline) { result.scriptName = full?.name ?? ""; result.scriptText = full?.text ?? ""; }
  if (!isEqual(project.promptModel, baseline?.promptModel)) result.promptModel = project.promptModel;
  if (!isEqual(project.videoConfig, baseline?.videoConfig)) result.videoConfig = project.videoConfig;
  if (!isEqual(project.allVideosConfig, baseline?.allVideosConfig)) result.allVideosConfig = project.allVideosConfig;
  if (!isEqual(project.autoRunConfig, baseline?.autoRunConfig)) result.autoRunConfig = project.autoRunConfig;
  mergeFields(result, baseline, project, [...projectFields, "assetGroupNodeIds"]);
  if (!isEqual(project.sources, baseline?.sources)) {
    const retained = project.sources.filter(item => item.id !== project.scriptSourceId && !project.episodes.some(episode => episode.sourceId === item.id));
    result.sources = retained.length ? retained : undefined;
  }
  const storedAssets = keyed(raw.assets), previousAssets = new Map((baseline?.assets ?? []).map(item => [item.id, item]));
  if (!baseline || !isEqual(project.assets, baseline.assets)) result.assets = (project.assets ?? []).map(asset => {
    const old = storedAssets.get(asset.id), previous = previousAssets.get(asset.id);
    if (old && isEqual(asset, previous)) return old;
    const image = asset.images.find(image => image.id === asset.selectedImageId);
    const next: Row = { ...old, id: asset.id, group: asset.kind, name: asset.name, prompt: asset.prompt,
      episodes: project.episodes.filter(episode => asset.episodeIds?.includes(episode.id)).map(episode => episode.number),
      imagePath: image?.path, voicePath: asset.voice?.path, derivatives: asset.derivatives,
      canvasNodeId: asset.canvasNodeId, canvasImageNodeId: asset.canvasImageNodeId,
    };
    mergeFields(next, previous, asset, assetFields);
    return next;
  });
  const storedEpisodes = keyed(raw.episodes), previousEpisodes = new Map((baseline?.episodes ?? []).map(item => [item.id, item]));
  if (!baseline || !isEqual(project.episodes, baseline.episodes) || !isEqual(project.sources, baseline.sources)) result.episodes = project.episodes.map(episode => {
    const old = storedEpisodes.get(episode.id), previous = previousEpisodes.get(episode.id);
    const source = project.sources.find(source => source.id === episode.sourceId);
    const previousSource = baseline?.sources.find(source => source.id === previous?.sourceId);
    if (old && isEqual(episode, previous) && isEqual(source?.name, previousSource?.name)) return old;
    const sameStage = old && previous && episode.completed === previous.completed && episode.productionStarted === previous.productionStarted
      && episode.scenesConfirmed === previous.scenesConfirmed && !!episode.shots?.length === !!previous.shots?.length;
    const next: Row = { ...old, id: episode.id, number: episode.number, title: episode.title, summary: episode.summary ?? "",
      ...(sameStage ? {} : { stage: episode.completed ? "done" : episode.productionStarted || episode.shots?.length ? "production" : "outline" }),
      scriptName: source?.name ?? "", scriptText: episode.script, scriptConfirmed: episode.confirmed === true, outlineConfirmed: episode.scenesConfirmed === true,
      canvasPrepared: !!episode.canvasPath,
    };
    if (!previous || previous.canvasNodeId !== episode.canvasNodeId) next.canvasNodeId = episode.canvasNodeId;
    if (!previous || previous.nativeScriptSynced !== episode.nativeScriptSynced) next.scriptSynced = episode.nativeScriptSynced;
    if (!previous || previous.shotsConfirmed !== episode.shotsConfirmed) next.shotsConfirmed = episode.shotsConfirmed;
    mergeFields(next, previous, episode, episodeFields);
    if (!previous || !isEqual(previous.canvasAssets, episode.canvasAssets)) {
      next.assetNodeIds = Object.fromEntries((episode.canvasAssets ?? []).filter(binding => !binding.derivative).map(binding => [binding.assetId, binding.nodeId]));
      next.assetNodePaths = mediaBinding(episode.canvasAssets, binding => project.assets?.find(asset => asset.id === binding.assetId)?.images.find(image => image.id === binding.imageId)?.path);
    }
    if (!previous || !isEqual(previous.canvasVoices, episode.canvasVoices)) {
      next.voiceNodeIds = Object.fromEntries((episode.canvasVoices ?? []).map(binding => [binding.assetId, binding.nodeId]));
      next.voiceNodePaths = mediaBinding(episode.canvasVoices, binding => binding.path);
    }
    if (!previous || !isEqual(previous.scenes, episode.scenes)) {
      const scenes = keyed(old?.scenes);
      next.scenes = (episode.scenes ?? []).map(({ script, ...scene }) => ({ ...scenes.get(scene.id), ...scene, content: script }));
    }
    if (!previous || !isEqual(previous.shots, episode.shots)) {
      const boards = keyed(old?.boards), priorBoards = new Map((previous?.shots ?? []).map(shot => [shot.id, shot]));
      next.boards = (episode.shots ?? []).map(shot => {
        const current = boards.get(shot.id), prior = priorBoards.get(shot.id);
        if (current && isEqual(prior, shot)) return current;
        const video = shot.videos?.find(video => video.id === shot.selectedVideoId);
        const index = episode.scenes?.findIndex(scene => scene.title === shot.scene) ?? -1;
        const refs = (shot.assetRefs ?? []).map(ref => project.assets?.find(asset => asset.id === ref.assetId));
        const row: Row = { ...current, id: shot.id, title: shot.boardTitle ?? shot.scene, sceneIndex: index >= 0 ? index + 1 : current?.sceneIndex,
          prompt: shot.description, dialogue: shot.dialogue, duration: shot.duration, videoPrompt: shot.videoPrompt,
          characters: current?.characters ?? refs.flatMap(asset => asset?.kind === "character" ? [asset.name] : []),
          props: current?.props ?? refs.flatMap(asset => asset?.kind === "prop" ? [asset.name] : []),
          videoNodeId: shot.canvas?.nodeId, promptSyncedText: shot.canvas?.lastPrompt, videoSyncedPath: shot.canvas?.lastVideoPath,
          videoPath: video?.path, videoStatus: shot.videoStatus,
          videoError: shot.videoTask ? shot.videoTask.message : shot.nativeVideoFailure?.message ?? current?.videoError,
        };
        mergeFields(row, prior, shot, boardFields);
        if (!isEqual(prior?.canvas?.assetNodes, shot.canvas?.assetNodes)) row.assetNodes = shot.canvas?.assetNodes;
        if (!isEqual(prior?.canvas?.assetNodes, shot.canvas?.assetNodes)) row.assetLinked = shot.canvas?.assetNodes?.every(binding => binding.ready) ?? false;
        return row;
      });
    }
    return next;
  });
  return result;
}
