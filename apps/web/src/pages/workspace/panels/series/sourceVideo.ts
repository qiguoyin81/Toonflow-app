import type { BrowserFfmpegFactory, NodeMediaModel, NodeVideoRequest } from "@toonflow/nodes-scaffold/runtime";
import { runFfmpeg } from "@toonflow/node-shared/videoAnalysis";
import type { SourceVideoRole, SourceVideoShot } from "./sourceVideoSchema";

export function sourceShotPrompt(shot: SourceVideoShot, scene?: { reversePrompt?: string }) {
  return shot.optimizedPrompt ?? scene?.reversePrompt ?? shot.reversePrompt ?? "";
}

export function replacementCut(shot: { start: number; end: number; selected: boolean }) {
  if (!shot.selected) throw new Error("请先勾选需要换人的镜头");
  const duration = Number((shot.end - shot.start).toFixed(6));
  if (!Number.isFinite(duration) || !Number.isFinite(shot.start) || shot.start < 0 || duration < 2 || duration > 15) {
    throw new Error("参考片段需要在 2 至 15 秒之间");
  }
  return { start: shot.start, duration };
}

export function replacementDurations(model: Pick<NodeMediaModel, "durationResolutionMap">, length: number, resolution?: string) {
  const options = (model.durationResolutionMap ?? []).flatMap(item => {
    const durations = Array.isArray(item.duration) ? item.duration : [item.duration];
    const resolutions = Array.isArray(item.resolution) ? item.resolution : [item.resolution];
    const available = resolution ? resolutions.filter(item => item === resolution) : resolutions;
    return durations.map(duration => ({ duration: Number(duration), resolution: available[0] }));
  }).filter(item => item.duration >= length && item.resolution);
  options.sort((left, right) => left.duration - right.duration);
  if (!options[0]) throw new Error("视频模型没有支持此镜头时长和分辨率的档位");
  return options[0];
}

export function isH3Model(model: { modelId: string; label: string } | undefined) {
  return !!model && /minimax[\s._-]*h3/i.test([model.modelId, model.label].join(" "));
}

export function sourceVideoModel(model: NodeMediaModel) {
  return isH3Model(model)
    && model.mode?.some(mode => Array.isArray(mode) && mode.some(item => item.startsWith("videoReference:"))
      && mode.some(item => item.startsWith("imageReference:")));
}

export function sourceVideoRequest(
  model: NodeMediaModel,
  input: { directory: string; outputDirectory: string; videoPath: string; roles: readonly SourceVideoRole[]; reversePrompt?: string; width: number; height: number; length: number; resolution?: string; ratio?: string; other?: Record<string, unknown> },
): NodeVideoRequest {
  const mode = model.mode?.find((mode): mode is string[] => Array.isArray(mode)
    && mode.some(item => item.startsWith("videoReference:"))
    && mode.some(item => item.startsWith("imageReference:") && Number(item.split(":")[1]) >= input.roles.length));
  if (!input.roles.length || !mode) throw new Error("此模型不支持同时引用原片和所需数量的人物参考图");
  const roleMappings = input.roles.map((role, index) =>
    "仅将原片中的「" + role.subject + "」换成 {{ref " + (index + 2) + "}} 中的人物。");
  const ratio = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].map(label => {
    const [width, height] = label.split(":").map(Number);
    return { label, difference: Math.abs(Math.log((width! / height!) / (input.width / input.height))) };
  }).sort((left, right) => left.difference - right.difference)[0]!.label;
  return {
    providerId: model.providerId,
    modelId: model.providerId === "multiTenant" ? model.routeId ?? model.modelId : model.modelId,
    directory: input.directory,
    outputDirectory: input.outputDirectory,
    videos: [{ path: input.videoPath, mimeType: "video/mp4" }],
    images: input.roles.map(role => role.image),
    referenceOrder: [{ type: "video", index: 0 }, ...input.roles.map((_, index) => ({ type: "image" as const, index }))],
    mode: mode as NodeVideoRequest["mode"],
    ratio: input.ratio && model.imageRatios?.includes(input.ratio) ? input.ratio : ratio,
    ...replacementDurations(model, input.length, input.resolution),
    ...(input.other ? { other: input.other } : {}),
    prompt: [
      "编辑原镜头 {{ref 1}}，以原镜头的时间顺序、画幅和构图为准。",
      ...roleMappings,
      ...(input.reversePrompt?.trim() ? ["原镜头分场提示词：" + input.reversePrompt.trim()] : []),
      "每张人物参考图仅提供对应角色的外貌。每个角色沿用原镜头中的位置、服装、表演和嘴型。角色没有出现在原镜头时不要新增，也不要交换两位角色的外貌。",
      "逐帧保持镜头运动、背景、路人、前景遮挡、片头和字幕的位置。",
    ].join("\n"),
  };
}

export function replacementFilter(stream: number, duration: number, width: number, height: number) {
  return [
    "[0:" + stream + "]setpts=PTS-STARTPTS,format=yuv420p[base]",
    "[1:v:0]setpts=PTS-STARTPTS,scale=" + width + ":" + height + ":flags=bicubic,setsar=1,format=yuv420p[replacement]",
    "[2:v:0]setpts=PTS-STARTPTS,format=yuv420p,lutyuv=y='clip((val-16)*255/219,0,255)',extractplanes=y,split=3[maskY][maskUFull][maskVFull]",
    "[maskUFull]scale=" + width / 2 + ":" + height / 2 + ":flags=neighbor[maskU]",
    "[maskVFull]scale=" + width / 2 + ":" + height / 2 + ":flags=neighbor[maskV]",
    "[maskY][maskU][maskV]mergeplanes=mapping=0x001020:format=yuv420p[matte]",
    "[base][replacement][matte]maskedmerge=planes=15,trim=duration=" + duration + "[video]",
  ];
}

export function probeVideo(ffmpeg: BrowserFfmpegFactory, path: string) {
  return new Promise<import("@toonflow/nodes-scaffold/runtime").FfprobeData>((resolve, reject) => {
    ffmpeg(path).ffprobe((error, result) => error ? reject(error) : resolve(result));
  });
}

export async function extractSourceReference(
  ffmpeg: BrowserFfmpegFactory, path: string, start: number, duration: number, stream: number, output: string, signal: AbortSignal,
) {
  // Very short original segments remain valid references; output generation duration is chosen separately.
  await runFfmpeg(ffmpeg(path).seekInput(start).duration(duration).noAudio().videoCodec("libx264")
    .outputOptions("-map", "0:" + stream, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-r", "24", "-movflags", "+faststart").output(output), signal);
}

export async function composeSourceEpisode(
  ffmpeg: BrowserFfmpegFactory,
  input: { source: string; output: string; stream: number; offset: number; shots: { start: number; end: number; selected: boolean; proof?: string }[] },
  signal: AbortSignal,
) {
  const selected = input.shots.filter(shot => shot.selected);
  if (!selected.length || selected.some(shot => !shot.proof)) throw new Error("请先完成所有已选镜头的合成试片");
  if (selected.length > 128) throw new Error("单次整集导出最多合成 128 个已选镜头");
  const media = await probeVideo(ffmpeg, input.source);
  signal.throwIfAborted();
  const timeBase = media.streams.find(stream => stream.index === input.stream)?.time_base;
  if (!timeBase || !/^[1-9]\d*\/[1-9]\d*$/.test(timeBase)) throw new Error("无法读取原片视频的时间基准");
  const [timeBaseNumerator, timeBaseDenominator] = timeBase.split("/").map(Number) as [number, number];
  const tick = timeBaseNumerator / timeBaseDenominator;
  const command = ffmpeg(input.source);
  const filter = ["[0:" + input.stream + "]format=yuv420p[base]"];
  for (const [index, shot] of selected.entries()) {
    command.input(shot.proof!);
    const start = Math.round((shot.start + input.offset) / tick);
    const end = Math.round((shot.end + input.offset) / tick);
    const overlay = "shot" + index, output = "layer" + index;
    const previous = index === 0 ? "base" : "layer" + (index - 1);
    filter.push("[" + (index + 1) + ":v:0]settb=" + timeBase + ",setpts=PTS-STARTPTS+" + start + ",format=yuv420p[" + overlay + "]");
    filter.push("[" + previous + "][" + overlay + "]overlay=eof_action=repeat:repeatlast=1:enable='gte(t," + ((start - 0.5) * tick).toFixed(12) + ")*lt(t," + ((end - 0.5) * tick).toFixed(12) + ")'[" + output + "]");
  }
  await runFfmpeg(command.complexFilter(filter)
    .videoCodec("libx264").audioCodec("copy")
    .outputOptions("-map", "[layer" + (selected.length - 1) + "]", "-map", "0:a?", "-crf", "0", "-pix_fmt", "yuv420p", "-enc_time_base:v", timeBase, "-fps_mode", "passthrough", "-movflags", "+faststart")
    .output(input.output), signal);
}

export async function composeSourceReplacement(
  ffmpeg: BrowserFfmpegFactory,
  input: { source: string; replacement: string; matte: string; output: string; start: number; end: number; stream: number; width: number; height: number },
  signal: AbortSignal,
) {
  const duration = Number((input.end - input.start).toFixed(6));
  const [generated, matte] = await Promise.all([probeVideo(ffmpeg, input.replacement), probeVideo(ffmpeg, input.matte)]);
  signal.throwIfAborted();
  const check = (media: typeof generated) => {
    const video = media.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const length = Number(video?.duration ?? media.format.duration);
    if (!video?.width || !video.height || !Number.isFinite(length) || length + 0.04 < duration) throw new Error("候选或遮罩时长不足，无法完整覆盖原镜头");
    return video;
  };
  check(generated);
  const maskStream = check(matte);
  if (maskStream.width !== input.width || maskStream.height !== input.height) throw new Error("遮罩尺寸必须与原片一致");
  if (input.width % 2 || input.height % 2) throw new Error("试片暂只支持宽高均为偶数的原视频");
  const command = ffmpeg(input.source);
  if (input.start > 0) command.seekInput(input.start);
  await runFfmpeg(command.input(input.replacement).input(input.matte)
    .complexFilter(replacementFilter(input.stream, duration, input.width, input.height))
    .videoCodec("libx264").audioCodec("copy").duration(duration)
    .outputOptions("-map", "[video]", "-map", "0:a?", "-crf", "0", "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-movflags", "+faststart")
    .output(input.output), signal);
}

