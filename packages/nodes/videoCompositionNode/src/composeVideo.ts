import type { BrowserFfmpegFactory, FfprobeData } from "@toonflow/ffmpeg/browser";
import type { WorkspaceFiles } from "@toonflow/nodes-scaffold/runtime";

export function parseSubtitles(srt: string, duration: number) {
  if (srt.length > 100000) throw new Error("字幕不能超过 10 万字符");
  const text = srt.replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  if (!text) throw new Error("请填写双语 SRT 字幕，或关闭添加字幕");
  let previousEnd = 0;
  return text.split(/\n\s*\n/).map((block, index) => {
    const lines = block.split("\n");
    if (/^\d+$/.test(lines[0]!.trim())) lines.shift();
    const match = lines.shift()?.match(/^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})\s*-->\s*(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/);
    if (!match) throw new Error(`第 ${index + 1} 条字幕时间格式无效`);
    const time = (offset: number) => Number(match[offset]) * 3600 + Number(match[offset + 1]) * 60 + Number(match[offset + 2]) + Number(match[offset + 3]) / 1000;
    const start = time(1), end = time(5);
    if (start < previousEnd || end <= start || end > duration + 0.01 || !lines.join("").trim()) {
      throw new Error(`第 ${index + 1} 条字幕为空、重叠或超出成片时长（${duration.toFixed(2)} 秒）`);
    }
    previousEnd = end;
    return { start, end, text: lines.join("\n") };
  });
}

function assTime(seconds: number) {
  const value = Math.round(seconds * 100);
  return `${Math.floor(value / 360000)}:${String(Math.floor(value / 6000) % 60).padStart(2, "0")}:${String(Math.floor(value / 100) % 60).padStart(2, "0")}.${String(value % 100).padStart(2, "0")}`;
}

export async function composeVideo(ffmpeg: BrowserFfmpegFactory, files: WorkspaceFiles, sources: string[], subtitles: string | undefined, signal: AbortSignal, report: (message: string, percent: number) => void, options: { narration?: string; music?: string; durations?: number[]; ambientVolume?: number; musicVolume?: number; upperSubtitles?: string; soundBridge?: number } = {}) {
  if (sources.length < 1 || sources.length > 16) throw new Error("请连接1至16个视频输入");
  if (options.durations && (options.durations.length !== sources.length || options.durations.some(value => !Number.isFinite(value) || value <= 0 || value > 15))) throw new Error("镜头时长须对应每个输入且不超过15秒");
  const ambientVolume = options.ambientVolume ?? 1, musicVolume = options.musicVolume ?? 0.15;
  const soundBridge = options.soundBridge ?? 0;
  if (!Number.isFinite(soundBridge) || soundBridge < 0 || soundBridge > 1) throw new Error("环境声提前量须在0至1秒之间");
  if ([ambientVolume, musicVolume].some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new Error("音量须在0至1之间");
  for (const path of [...sources, ...[options.narration, options.music].filter((path): path is string => !!path)]) {
    if (!path || /[\x00-\x1f]/.test(path) || /^(?:[\\/]|[a-z][a-z\d+.-]*:)/i.test(path) || path.split(/[\\/]+/).includes("..")) throw new Error("视频必须是当前工作区内的相对路径");
  }
  const probe = (path: string) => new Promise<FfprobeData>((resolve, reject) => {
    signal.throwIfAborted();
    ffmpeg(path).ffprobe((error, result) => error ? reject(error) : resolve(result));
  });
  const media = [];
  for (const [index, source] of sources.entries()) {
    report(`读取镜头 ${index + 1}`, 0);
    const info = await probe(source);
    const video = info.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const duration = Number(video?.duration ?? info.format.duration);
    if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error(`镜头 ${index + 1} 没有有效视频`);
    // ACT: 接受 24fps 模型常见的两帧尾差；仅裁末尾，不切分镜头或拉伸时长。
    if (duration > 15.1) throw new Error(`镜头 ${index + 1} 为 ${duration.toFixed(2)} 秒，超过 15 秒上限，请先截取`);
    const requested = options.durations?.[index] ?? Math.min(15, duration);
    if (requested > duration + 0.05) throw new Error(`镜头 ${index + 1} 素材不足 ${requested} 秒，不会拉伸或冻结补时`);
    media.push({ duration: Math.min(requested, duration), audio: info.streams.some(stream => stream.codec_type === "audio") });
  }
  const duration = media.reduce((sum, item) => sum + item.duration, 0);
  if (soundBridge && media.some(item => item.duration <= soundBridge * 2)) throw new Error("镜头时长须超过环境声提前量的两倍");
  for (const path of [options.narration, options.music]) {
    if (!path) continue;
    const info = await probe(path);
    if (!info.streams.some(stream => stream.codec_type === "audio") || !(Number(info.format.duration) > 0)) throw new Error("旁白或配乐文件无有效音轨");
    if (path === options.narration && Number(info.format.duration) > duration + 0.1) throw new Error("旁白长于画面，请调整镜头时长，避免截断旁白");
  }
  const cues = subtitles === undefined ? [] : parseSubtitles(subtitles, duration);
  const upperCues = options.upperSubtitles?.trim() ? parseSubtitles(options.upperSubtitles, duration) : [];
  signal.throwIfAborted();
  await files.mkdir("assets").catch(error => { if (error?.response?.data?.data?.code !== "EEXIST") throw error; });
  const directory = `assets/composition${crypto.randomUUID().replaceAll("-", "")}`;
  await files.mkdir(directory);
  const subtitlePath = `${directory}/subtitles.ass`;
  if (cues.length || upperCues.length) {
    const body = [...cues.map(cue => ({...cue, style: "Default"})), ...upperCues.map(cue => ({...cue, style: "Keyword"}))].map(cue => `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},${cue.style},,0,0,0,,${cue.text.replace(/<[^>]*>/g, "").replace(/[{}\\]/g, "").replaceAll("\n", "\\N")}`).join("\n");
    await files.write(subtitlePath, `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Microsoft YaHei,48,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,60,60,220,1\nStyle: Keyword,KaiTi,78,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,2,8,70,70,560,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${body}\n`, true);
    if (cues.length) await files.write(`${directory}/subtitles.srt`, subtitles!, true);
    if (upperCues.length) await files.write(`${directory}/keywords.srt`, options.upperSubtitles!, true);
  }
  const command = ffmpeg();
  for (const source of sources) command.input(source);
  if (options.narration) command.input(options.narration);
  if (options.music) command.input(options.music).inputOptions("-stream_loop", "-1");
  const filters = media.flatMap((item, i) => [
    `[${i}:v:0]trim=duration=${item.duration},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}]`,
    item.audio
      ? `[${i}:a:0]atrim=duration=${item.duration + (i ? soundBridge : 0)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${item.duration + (i ? soundBridge : 0)}[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${item.duration + (i ? soundBridge : 0)},asetpts=PTS-STARTPTS[a${i}]`,
  ]);
  if (soundBridge) {
    filters.push(`${media.map((_, i) => `[v${i}]`).join("")}concat=n=${media.length}:v=1:a=0[joined]`);
    let start = 0;
    for (const [i, item] of media.entries()) {
      const lead = i ? soundBridge : 0;
      const fadeIn = i ? `afade=t=in:d=${soundBridge},` : "";
      const fadeOut = i < media.length - 1 ? `afade=t=out:st=${item.duration + lead - soundBridge}:d=${soundBridge},` : "";
      filters.push(`[a${i}]${fadeIn}${fadeOut}adelay=${Math.round((start - lead) * 1000)}:all=1[bridge${i}]`);
      start += item.duration;
    }
    filters.push(`${media.map((_, i) => `[bridge${i}]`).join("")}amix=inputs=${media.length}:normalize=0:duration=longest,atrim=duration=${duration}[environment]`);
  } else {
    filters.push(`${media.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${media.length}:v=1:a=1[joined][environment]`);
  }
  filters.push(`[environment]volume=${ambientVolume}[ambient]`);
  const audioLabels = ["[ambient]"];
  let audioIndex = sources.length;
  if (options.narration) {
    filters.push(`[${audioIndex++}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${duration}[narration]`);
    audioLabels.push("[narration]");
  }
  if (options.music) {
    filters.push(`[${audioIndex}:a:0]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=${duration},volume=${musicVolume},afade=t=in:d=1,afade=t=out:st=${Math.max(0, duration - 2)}:d=2[music]`);
    audioLabels.push("[music]");
  }
  filters.push(`${audioLabels.join("")}amix=inputs=${audioLabels.length}:normalize=0:duration=longest,alimiter=limit=0.95:level=false:latency=true[audio]`);
  filters.push(cues.length || upperCues.length ? `[joined]subtitles=filename=${subtitlePath}[video]` : "[joined]null[video]");
  const path = `${directory}/final.mp4`;
  command.complexFilter(filters).output(path).videoCodec("libx264").audioCodec("aac").audioBitrate(192)
    .outputOptions("-map", "[video]", "-map", "[audio]", "-preset", "fast", "-crf", "20", "-movflags", "+faststart", "-threads", "4", "-filter_complex_threads", "2").duration(duration).format("mp4");
  report("正在合成并烧录字幕", 1);
  await new Promise<void>((resolve, reject) => {
    command.on("progress", progress => {
      const seconds = progress.timemark.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      report("正在合成并烧录字幕", Math.min(99, Math.max(1, Math.round(seconds / duration * 100))));
    });
    command.on("error", reject).on("end", () => resolve()).run();
  });
  signal.throwIfAborted();
  const result = await probe(path);
  const actualDuration = Number(result.format.duration);
  if (!Number.isFinite(actualDuration) || Math.abs(actualDuration - duration) > 0.15 || !result.streams.some(stream => stream.codec_type === "video") || !result.streams.some(stream => stream.codec_type === "audio")) throw new Error("成片时长或音视频轨道不正确，未替换上次结果");
  await files.writeJson(`${directory}/composition.json`, { sources, duration: actualDuration, options, subtitles: cues.length || upperCues.length ? subtitlePath : null }, true);
  return { path, duration: actualDuration };
}
