import { z } from "zod";
import { requestNetwork } from "@/utils/network/transport";
import { getChatgptAccessToken } from "./auth";

const catalogSchema = z.object({
  models: z.array(z.object({
    slug: z.string().min(1).max(500), display_name: z.string().min(1).max(500), visibility: z.string(),
  })).max(10000),
});

export async function listChatgptModels(signal?: AbortSignal) {
  const token = await getChatgptAccessToken();
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
  let response: Response;
  try {
    response = await requestNetwork("https://api.openai.com/v1/models", {
      headers: { authorization: `Bearer ${token}` }, signal: requestSignal, redirect: "error",
    });
  } catch (cause) {
    if (requestSignal.aborted || !(cause instanceof TypeError) || !/fetch failed/i.test(cause.message)) throw cause;
    throw new Error("读取 ChatGPT 模型列表时网络请求失败", { cause });
  }
  if (!response.ok) {
    const message = response.status === 401 ? "ChatGPT 授权已过期，请重新连接"
      : response.status === 403 ? "ChatGPT 模型访问被拒绝，请检查账号和套餐授权" : "暂时无法读取 ChatGPT 模型列表";
    throw Object.assign(new Error(message), { status: response.status });
  }
  const catalog = catalogSchema.parse(await response.json());
  return catalog.models.filter(model => model.visibility === "list").map(model => ({ id: model.slug, label: model.display_name }));
}
