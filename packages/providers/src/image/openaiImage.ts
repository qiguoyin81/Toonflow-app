/// <reference path="../../types.d.ts" />

export const openaiImageApiUrl = "https://api.openai.com/v1";

const sizesByRatio: Record<string, string> = {
  "1:1": "1024x1024",
  "16:9": "1536x864",
  "9:16": "864x1536",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
};

export const openaiImageRatios = Object.keys(sizesByRatio);

function imageReference(input: MediaInput) {
  if (input.type === "url") return { image_url: input.url };
  if (!["image/png", "image/jpeg", "image/webp"].includes(input.mimeType)) {
    throw new Error("OpenAI 图片参考图须为 PNG、JPEG 或 WebP");
  }
  const base64 = input.type === "binary"
    ? Buffer.from(input.data).toString("base64")
    : input.data.replace(/^data:[^;]+;base64,/, "");
  const imageUrl = `data:${input.mimeType};base64,${base64}`;
  if (imageUrl.length > 20971520) throw new Error("OpenAI 图片参考图过大，请缩小后重试");
  return { image_url: imageUrl };
}

export default {
  id: "openaiImageApi",
  label: "OpenAI 图片 API",
  rules: [{ type: "input", field: "apiKey", title: "API 密钥", value: "", props: { type: "password" } }],
  models: [
    { id: "gpt-image-2.6-flare", label: "OpenAI API · GPT-Image 2.6 Flare", type: "image" },
    { id: "gpt-image-2.6-sunburst", label: "OpenAI API · GPT-Image 2.6 Sunburst", type: "image" },
  ],
  async generateImage(request) {
    const { prompt, model, images, ratio } = request;
    if ((images?.length ?? 0) > 16) throw new Error("OpenAI 图片最多支持 16 张参考图");
    const size = ratio ? sizesByRatio[ratio] : "auto";
    if (!size) throw new Error("该 OpenAI 图片模型不支持所选比例");
    const editing = !!images?.length;
    const response = await this.tool.fetch(`${openaiImageApiUrl}/images/${editing ? "edits" : "generations"}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, prompt, size, output_format: "png",
        ...(editing ? { images: images!.map(imageReference) } : {}),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(300000),
    });
    if (!response.ok) throw new Error(`OpenAI 图片请求失败（HTTP ${response.status}）`);
    const result = await response.json() as { data?: { b64_json?: string }[] };
    const data = result.data?.[0]?.b64_json;
    if (typeof data !== "string" || !data) throw new Error("OpenAI 图片接口未返回图像数据");
    return [{ type: "base64", data, mimeType: "image/png", mediaType: "image" }];
  },
} satisfies ProviderDefinition;

