import { z } from "@toonflow/nodes-scaffold/runtime";

const workspacePath = z.string().min(1).refine(path =>
  !/^[\\/]|[:\u0000-\u001f]/.test(path) && path.split(/[\\/]/).every(part => part && part !== "." && part !== ".."),
);
const media = z.object({ path: workspacePath, mimeType: z.string().min(1) }).strict();
const time = z.number().finite().nonnegative();

const shotSchema = z.object({
  start: time,
  end: time,
  clip: workspacePath.optional(),
  keyframes: workspacePath.optional(),
  reversePrompt: z.string().max(8000).optional(),
  optimizedPrompt: z.string().max(8000).optional(),
  selected: z.boolean(),
  candidate: media.optional(),
  matte: workspacePath.optional(),
  proof: workspacePath.optional(),
  taskId: z.string().uuid().optional(),
}).strict().refine(shot => shot.end > shot.start);

export const sourceVideoSchema = z.object({
  analysisMode: z.literal("reaVideo").optional(),
  hasAudio: z.boolean().optional(),
  name: z.string().min(1),
  path: workspacePath,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  duration: z.number().positive().finite(),
  offset: time,
  stream: z.number().int().nonnegative(),
  shots: z.array(shotSchema),
  exported: workspacePath.optional(),
}).strict().refine(video => video.shots.length === 0 ? video.analysisMode === "reaVideo"
  : video.shots[0]?.start === 0 && video.shots.at(-1)?.end === video.duration
    && video.shots.every((shot, index) => (video.analysisMode === "reaVideo" || !!shot.clip)
      && (index === 0 || video.shots[index - 1]?.end === shot.start)));

const sourceVideoRoleSchema = z.object({
  subject: z.string().trim().min(1).max(500),
  image: media,
}).strict();

export const sourceVideoRolesSchema = z.union([
  z.array(sourceVideoRoleSchema).min(1).max(2),
  sourceVideoRoleSchema.transform(role => [role]),
]);

export type SourceVideo = z.infer<typeof sourceVideoSchema>;
export type SourceVideoShot = z.infer<typeof shotSchema>;
export type SourceVideoRole = z.infer<typeof sourceVideoRoleSchema>;

