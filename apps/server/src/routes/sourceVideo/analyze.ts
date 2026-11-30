import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const sourceInput = {
  directory: z.string().min(1).max(4096),
  path: z.string().max(4096).regex(/^assets\/series\/[a-f0-9-]{36}\/sourceVideos\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[^/\\]+\.mp4$/i),
};
const shotRanges = z.array(z.strictObject({ start: z.number().finite().nonnegative(), end: z.number().finite().positive() }))
  .min(1).max(500).refine(items => items.every((item, index) => item.end > item.start && item.start === (items[index - 1]?.end ?? 0)), "已有镜头时间段不连续");
const inputSchema = z.strictObject({ ...sourceInput, ranges: shotRanges.optional() });
const reportSchema = z.object({
  shots: z.array(z.object({
    index: z.number().int().positive(),
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
    assets: z.object({ sheet: z.string().regex(/^shots\/shot_\d+\.jpg$/) }),
  })).min(1).max(500),
});
const analysisTimeout = 240_000;
const maxSourceBytes = 100 * 1024 * 1024;

// ACT: This stage needs REA's exact cut detection and keyframes, not its full
// OCR, audio/stem processing and production-method classification report.
const analyzerScript = String.raw`
import json
import sys
from bisect import bisect_left
from pathlib import Path

import cv2
from rea_video.media import iter_frames, require_tools, video_info
from rea_video.shots import Shot, build_track, detect_shots
from rea_video.survey import key_frames
from rea_video.visual import shot_sheet

source, output = sys.argv[1:]
cv2.setNumThreads(2)
require_tools()
info = video_info(source)
track = build_track(source, info)
ranges = json.load(sys.stdin)

def boundary_frame(t):
    if track.times is None:
        return min(track.n, round(t * track.fps))
    return bisect_left(track.times, t - 1e-6)

if ranges is None:
    shots = detect_shots(track)
else:
    shots = [Shot(i, boundary_frame(row["start"]), boundary_frame(row["end"]), track.fps, times=track.times)
             for i, row in enumerate(ranges, 1)]
    if any(shot.end_frame <= shot.start_frame for shot in shots):
        raise ValueError("已有镜头的时间段内没有视频帧")
if not 1 <= len(shots) <= 500:
    raise ValueError("expected 1 to 500 source shots")

result, frames = [], []
picks = [set(key_frames(track, shot.start_frame, shot.end_frame, max_n=4)) for shot in shots]
current = 0
for index, frame in enumerate(iter_frames(source, info, 480)):
    selected = picks[current]
    if index not in selected:
        continue
    frames.append((frame, shots[current].t(index)))
    if index != max(selected):
        continue
    shot = shots[current]
    name = f"shots/shot_{shot.index:03d}.jpg"
    shot_sheet([f for f, _ in frames], [t for _, t in frames], Path(output) / name, cell_w=260)
    timing = ranges[current] if ranges is not None else {"start": shot.start, "end": shot.end}
    result.append({"index": shot.index, **timing, "assets": {"sheet": name}})
    current += 1
    frames.clear()
    if current == len(shots):
        break
if len(result) != len(shots):
    raise ValueError("source ended before the expected keyframes")
(Path(output) / "breakdown.json").write_text(json.dumps({"shots": result}), encoding="utf-8")
`;

function analyzerCommand() {
  if (process.env.TOONFLOW_REA_VIDEO_PYTHON) return process.env.TOONFLOW_REA_VIDEO_PYTHON;
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, "Toonflow", "reaVideo", "Scripts", "python.exe");
    if (Bun.file(installed).size > 0) return installed;
  }
  const python = Bun.which("python3") ?? Bun.which("python");
  if (python) return python;
  throw Object.assign(new Error("本机未找到 Python。请安装 rea-video 后，设置 TOONFLOW_REA_VIDEO_PYTHON 为其 Python 路径。"), { status: 503 });
}

function badMedia(message: string) {
  return Object.assign(new Error(message), { status: 400 });
}

async function validateMp4(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.size < 12 || info.size > maxSourceBytes) throw badMedia("请选择 100 MiB 内的 MP4 原片");
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(12);
    await file.read(header);
    if (header.toString("ascii", 4, 8) !== "ftyp") throw badMedia("源文件没有可识别的 MP4 文件头");
  } finally { await file.close(); }
}

async function readTail(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let tail = "";
  for await (const bytes of stream) tail = (tail + decoder.decode(bytes, { stream: true })).slice(-3000);
  return tail + decoder.decode();
}

const dialogueInput = z.strictObject({ ...sourceInput, ranges: shotRanges, videoOffset: z.number().finite().nonnegative() });
const timedDialogueLine = z.strictObject({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().nonnegative(),
  text: z.string().min(1).max(16000),
}).refine(line => line.end >= line.start);
const dialogueResult = z.strictObject({
  hasAudio: z.boolean(),
  dialogues: z.array(z.string().max(16000)).max(500),
  lines: z.array(z.array(timedDialogueLine)).max(500),
});
const dialogueScript = String.raw`
import json
import sys
from bisect import bisect_right

import av

source, model_name = sys.argv[1:]
options = json.load(sys.stdin)
ranges = options["ranges"]
with av.open(source) as media:
    audio = next(iter(media.streams.audio), None)
    if audio is None:
        print(json.dumps({"hasAudio": False, "dialogues": [], "lines": []}))
        sys.exit(0)
    audio_start = float(audio.start_time * audio.time_base) if audio.start_time is not None else 0

from faster_whisper import WhisperModel

offset = audio_start - options["videoOffset"]
ends = [row["end"] for row in ranges]
groups = [[] for _ in ranges]
lines = [[] for _ in ranges]
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
segments, _ = model.transcribe(source, beam_size=3, word_timestamps=True, vad_filter=True)
for segment in segments:
    previous_index, line_end, sentence_end = -1, 0, False
    for word in segment.words or ():
        start, end = word.start + offset, word.end + offset
        index = bisect_right(ends, (start + end) / 2)
        if index >= len(groups) or (start + end) / 2 < ranges[index]["start"] or not word.word.strip():
            continue
        groups[index].append(word.word)
        bounds = ranges[index]
        if index != previous_index or sentence_end or start - line_end > 0.65:
            lines[index].append({"start": max(bounds["start"], start), "end": min(bounds["end"], end), "text": word.word})
        else:
            line = lines[index][-1]
            line["end"] = max(line["end"], min(bounds["end"], end))
            line["text"] += word.word
        previous_index, line_end = index, end
        sentence_end = word.word.rstrip().endswith((".", "!", "?", "。", "！", "？"))

for shot_lines in lines:
    for line in shot_lines:
        line["text"] = line["text"].strip()
print(json.dumps({"hasAudio": True, "dialogues": ["".join(parts).strip() for parts in groups], "lines": lines}))
`;

function speechCommand() {
  const command = process.env.TOONFLOW_ASR_PYTHON || Bun.which(process.platform === "win32" ? "python" : "python3") || Bun.which("python");
  if (!command) throw Object.assign(new Error("请配置已安装 faster-whisper 的本机 Python"), { status: 503 });
  return command;
}

export default Router().post("/dialogue", validateFields(dialogueInput.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = dialogueInput.parse(req.body);
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, input.directory, input.path);
  await validateMp4(path);
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  const aborted = new AbortController();
  const stop = () => { if (!res.writableEnded) aborted.abort(); };
  res.once("close", stop);
  try {
    const timeout = AbortSignal.timeout(analysisTimeout);
    const signal = AbortSignal.any([aborted.signal, timeout]);
    signal.throwIfAborted();
    const child = Bun.spawn([speechCommand(), "-I", "-X", "utf8", "-c", dialogueScript, path, process.env.TOONFLOW_ASR_MODEL || "small"], {
      signal, stdin: new Blob([JSON.stringify({ ranges: input.ranges, videoOffset: input.videoOffset })]), stdout: "pipe", stderr: "pipe",
      env: { ...process.env, HF_HUB_OFFLINE: "1" },
    });
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), readTail(child.stderr)]);
    if (aborted.signal.aborted) return;
    if (timeout.aborted) throw Object.assign(new Error("原片对白转写超时"), { status: 504 });
    if (exit !== 0) {
      if (/ModuleNotFoundError|vocabulary|LocalEntryNotFoundError|unable to open file/i.test(stderr)) {
        throw Object.assign(new Error("本机语音转写模型未就绪，请检查 faster-whisper 和离线模型文件"), { status: 503 });
      }
      throw new Error("原片音轨转写失败，请检查视频音轨");
    }
    const result = dialogueResult.parse(JSON.parse(stdout));
    const count = result.hasAudio ? input.ranges.length : 0;
    if (result.dialogues.length !== count || result.lines.length !== count) throw new Error("对白和镜头数量不一致");
    if (!res.destroyed) res.json(success(result));
  } finally {
    res.off("close", stop);
    release();
  }
}).post("/", validateFields(inputSchema.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = inputSchema.parse(req.body);
  const { directory, path } = await u.workspaceFile.resolveWorkspaceFile(req, input.directory, input.path);
  await validateMp4(path);
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  const aborted = new AbortController();
  const stop = () => { if (!res.writableEnded) aborted.abort(); };
  res.once("close", stop);
  let work: string | undefined;
  try {
    const command = analyzerCommand();
    work = await mkdtemp(join(tmpdir(), "toonflowReaVideo-"));
    const timeout = AbortSignal.timeout(analysisTimeout);
    const signal = AbortSignal.any([aborted.signal, timeout]);
    signal.throwIfAborted();
    const child = Bun.spawn([command, "-I", "-X", "utf8", "-c", analyzerScript, path, work], {
      cwd: work, signal, stdin: new Blob([JSON.stringify(input.ranges ?? null)]), stdout: "ignore", stderr: "pipe",
      env: { ...process.env, PYTHONUTF8: "1" },
    });
    const [exit, stderr] = await Promise.all([child.exited, readTail(child.stderr)]);
    if (aborted.signal.aborted) return;
    if (timeout.aborted) throw Object.assign(new Error("rea-video 分析超时，可重试或选用更短的原片"), { status: 504 });
    if (exit !== 0) {
      const detail = stderr.trim().split(/\r?\n/).at(-1)?.replaceAll(path, "原片").replaceAll(work, "分析目录");
      if (stderr.includes("No module named 'rea_video'")) {
        throw Object.assign(new Error("所选 Python 未安装 rea-video。请安装后设置 TOONFLOW_REA_VIDEO_PYTHON，并重启 Toonflow。"), { status: 503 });
      }
      throw new Error("rea-video 未能分析原片" + (detail ? "：" + detail.slice(0, 320) : "，请检查本机 FFmpeg 和 rea-video"));
    }
    const reportPath = join(work, "breakdown.json");
    if ((await lstat(reportPath)).size > 64 * 1024 * 1024) throw badMedia("rea-video 分析结果过大");
    const report = reportSchema.parse(JSON.parse(await readFile(reportPath, "utf8")));
    const relativeFolder = input.path.slice(0, input.path.lastIndexOf("/")) + "/reaVideo" + randomUUID().replaceAll("-", "");
    const output = await u.workspaceFile.resolveWorkspacePath(directory, relativeFolder);
    await mkdir(output.path);
    const shots = [];
    for (const shot of report.shots) {
      signal.throwIfAborted();
      const fileName = shot.assets.sheet.split("/")[1]!;
      await copyFile(join(work, shot.assets.sheet), join(output.path, fileName));
      shots.push({ index: shot.index, start: shot.start, end: shot.end, keyframes: relativeFolder + "/" + fileName });
    }
    if (!res.destroyed) res.json(success({ shots }));
  } finally {
    res.off("close", stop);
    release();
    if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
  }
});

