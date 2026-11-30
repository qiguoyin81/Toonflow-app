import { resolve } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { loadAgentSkills } from "@/agent/skills";
import { access } from "@toonflow/file";
import { resolveWorkspacePath } from "@/utils/workspace/files";

export function boardPromptTools(cwd: string, runId: string, guide: "base" | "ref", tools: ToolDefinition[]): ToolDefinition[] {
  const skill = loadAgentSkills(cwd).skills.find(item => item.name === "h3-prompt-writing");
  if (!skill) throw new Error("请在技能设置中启用 h3-prompt-writing");
  const fileTools = tools.filter(tool => tool.name === "read" || tool.name === "write");
  if (fileTools.length !== 2) throw new Error("优化分镜需要启用工作区文件的读取和写入工具");
  const guidePath = `references/${guide}-en.txt`;
  const guideFile = resolve(skill.baseDir, guidePath);
  // Ref2VA also refers to the base guide for dialogue, camera and sound syntax.
  const guideFiles = [guideFile, ...(guide === "ref" ? [resolve(skill.baseDir, "references/base-en.txt")] : [])];
  const output = resolve(cwd, "assets/series/prompts", `${runId}.md`);
  const agentsFile = resolve(cwd, "AGENTS.md");
  let readGuide = false;
  let wroteDraft = false;
  return fileTools.map(tool => ({
    ...tool,
    description: tool.name === "read"
      ? `读取本次分镜优化资料：${guideFiles.join("、")}、${skill.filePath}、工作区根目录 AGENTS.md 或本次成稿 ${output}。不支持其他文件。`
      : `仅将本板成稿写入 ${output}，必须先读取 ${guideFile}。`,
    promptSnippet: tool.name === "read" ? "读取本板技能指南、项目规则或成稿。" : "写入本板指定的成稿文件。",
    promptGuidelines: [...(tool.promptGuidelines ?? []), `全局协作规范和存在的工作区 AGENTS.md 已由系统载入，无需重复读取。请使用 read 读取 ${guideFile} 后撰写本板成稿。`],
    async execute(id, args, signal, update, context) {
      if (!args || typeof args !== "object" || !("path" in args) || typeof args.path !== "string") throw new Error("文件路径无效");
      const path = args.path;
      if (tool.name === "read") {
        const target = guideFiles.find(file => file === resolve(skill.baseDir, path)) ?? resolve(cwd, path);
        if (target === agentsFile) {
          const { path: checkedPath } = await resolveWorkspacePath(cwd, "AGENTS.md");
          try { await access(checkedPath); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            return { content: [{ type: "text", text: `当前工作区没有 AGENTS.md。全局协作规范已由系统提供，无需创建文件；请继续读取 ${guideFile}。` }], details: {} };
          }
          return tool.execute(id, { ...args, path: checkedPath }, signal, update, context);
        }
        if (target === output) {
          if (!wroteDraft) return { content: [{ type: "text", text: "本次临时成稿尚未创建，可直接写入。" }], details: {} };
          return tool.execute(id, args, signal, update, context);
        }
        if (!guideFiles.includes(target) && target !== resolve(skill.filePath)) throw new Error(`本轮仅可读取 h3-prompt-writing 的指定指南、项目规则或成稿；请读取 ${guideFile}`);
        const result = await tool.execute(id, { ...args, path: target }, signal, update, context);
        if (target === guideFile) readGuide = true;
        return result;
      }
      if (!readGuide) throw new Error(`请先读取 ${guidePath} 再写成稿`);
      if (resolve(cwd, path) !== output) throw new Error("只能写入本次分镜指定的临时文件");
      const result = await tool.execute(id, args, signal, update, context);
      wroteDraft = true;
      return result;
    },
  }));
}
