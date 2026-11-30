import openaiImage, { openaiImageRatios } from "@toonflow/providers/image/openaiImage";
import openaiImageSource from "@toonflow/providers/image/openaiImage" with { type: "text" };
import type { MediaModel } from "@toonflow/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { loadMediaProviderSource } from "./provider";

export const openaiImageProviderId = openaiImage.id;

function readConfig() {
  const stored = conf.get("settings", {}).mediaProviderConfigs as Record<string, { apiKey?: unknown; modelIds?: unknown }> | undefined;
  const config = stored?.[openaiImageProviderId];
  return {
    apiKey: typeof config?.apiKey === "string" ? config.apiKey.trim() : "",
    modelIds: Array.isArray(config?.modelIds) ? config.modelIds : [],
  };
}

export function listOpenaiImageModels(): MediaModel[] {
  const { apiKey, modelIds } = readConfig();
  if (!apiKey) return [];
  return openaiImage.models.filter(model => modelIds.includes(model.id)).map(model => ({
    providerId: openaiImage.id, providerLabel: openaiImage.label, modelId: model.id, label: model.label,
    type: "image", supportsPrice: false, mode: ["text", "singleImage", "multiReference"],
    imageSizes: ["自动"], imageRatios: openaiImageRatios,
  }));
}

export async function createOpenaiImageProvider(modelId: string, signal?: AbortSignal) {
  const { apiKey, modelIds } = readConfig();
  if (!apiKey || !modelIds.includes(modelId) || !openaiImage.models.some(model => model.id === modelId)) {
    throw Object.assign(new Error("请先在「图片模型」设置中配置 OpenAI API 密钥并启用该模型"), { status: 400 });
  }
  return loadMediaProviderSource(openaiImageSource as unknown as string, { apiKey }, signal);
}

