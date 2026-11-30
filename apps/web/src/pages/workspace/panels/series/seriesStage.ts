export type SeriesStage = "script" | "outline" | "assets" | "video";
export const stageOrder: SeriesStage[] = ["script", "outline", "assets", "video"];
export function availableStage(episode: { confirmed?: boolean; scenesConfirmed?: boolean; productionStarted?: boolean; shots?: unknown[] } | undefined, mode: string, episodesLocked: boolean): SeriesStage {
  if (!episode || (mode === "full" ? !episodesLocked : !episode.confirmed)) return "script";
  if (!episode.scenesConfirmed) return "outline";
  return (episode.productionStarted ?? !!episode.shots?.length) ? "video" : "assets";
}
