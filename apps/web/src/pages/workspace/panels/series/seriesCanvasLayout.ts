import axios from "axios";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import type { SeriesProject } from "./seriesProject";

export const seriesAssetDirectory = "assets/series";
export const seriesVideoDirectory = seriesAssetDirectory + "/videos";

export function episodeCanvasPath(number: number) { return "画布/分集/第" + String(number).padStart(3, "0") + "集.json"; }
export const overviewCanvasPath = (kind: "script" | "assets") => "画布/" + (kind === "script" ? "剧本" : "资产") + ".json";

export async function ensureSeriesFolders(directory: string, path: string) {
  const files = useWorkspaceFiles(directory);
  let folder = "";
  for (const segment of path.split("/")) {
    folder = folder ? `${folder}/${segment}` : segment;
    try { await files.mkdir(folder); }
    catch (cause) {
      if (!axios.isAxiosError(cause) || cause.response?.data?.data?.code !== "EEXIST") throw cause;
      await files.list(folder);
    }
  }
}

export async function ensureSeriesCanvasFile(directory: string, path: string) {
  const files = useWorkspaceFiles(directory);
  await ensureSeriesFolders(directory, path.slice(0, path.lastIndexOf("/")));
  try { await files.writeJson(path, { toonflowCanvas: true, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, true); }
  catch (cause) {
    if (!axios.isAxiosError(cause) || cause.response?.status !== 409 || cause.response?.data?.data?.code !== "EEXIST") throw cause;
  }
}

export const overviewAssetGroups = { character: "人物", scene: "场景", prop: "道具" } as const;

export function scriptOverviewText(episode: SeriesProject["episodes"][number]) {
  const heading = "第 " + episode.number + " 集";
  const title = episode.title.trim();
  return [
    title && title !== heading ? heading + " · " + title : heading,
    episode.summary ?? "",
    ...(episode.scenes ?? []).map((scene, index) => "\n场" + (index + 1) + " " + scene.title + "\n" + scene.summary + "\n" + scene.script),
  ].join("\n");
}
