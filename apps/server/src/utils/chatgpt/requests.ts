function compatibleToolSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleToolSchema);
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    // ACT: 套餐接口不接受正则环视；工具执行仍由原始服务端 schema 完整校验。
    if (key === "pattern" && typeof item === "string" && /\(\?(?:[=!]|<[=!])/.test(item)) continue;
    result[key] = compatibleToolSchema(item);
  }
  return result;
}

export function prepareChatgptPayload(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("ChatGPT 请求格式无效");
  const body = { ...payload as Record<string, unknown> };
  if (!Array.isArray(body.input)) throw new Error("ChatGPT 请求缺少上下文");
  const input = body.input.map(item => item && typeof item === "object" && item.role === "system" ? { ...item, role: "developer" } : item);
  body.input = input;
  const pending = [...input];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) { pending.push(...value); continue; }
    const item = value as Record<string, unknown>;
    if (["input_audio", "input_video", "video_url"].includes(String(item.type)) ||
      (typeof item.file_data === "string" && /^data:(audio|video)\//i.test(item.file_data)) ||
      ((item.type === "input_file" || item.type === "input_image") && item.file_id !== undefined)) {
      throw new Error("ChatGPT 套餐暂不支持音视频或文件上传引用");
    }
    pending.push(...Object.values(item));
  }
  if (Array.isArray(body.tools)) {
    if (body.tools.some(tool => !tool || typeof tool !== "object" || !["function", "custom"].includes(tool.type))) {
      throw new Error("ChatGPT 套餐不支持当前工具类型");
    }
    // 套餐接口省略 strict 时会将可选参数视为必填；明确保留原 schema 的省略语义。
    const tools = body.tools.map(tool => tool.type === "function" ? { ...tool, strict: tool.strict ?? false } : tool);
    if (tools.length) body.tools = [{ type: "namespace", name: "toonflow", description: "Toonflow 创作工具", tools: compatibleToolSchema(tools) }];
  }
  for (const field of ["background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "multi_agent",
    "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user", "previous_response_id"]) delete body[field];
  body.store = false;
  body.stream = true;
  return body;
}
