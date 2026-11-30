import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", async (req, res) => {
  let localCodex = false;
  try { u.chatgpt.assertChatgptRequest(req); localCodex = true; } catch { /* 远程请求不展示本机账号模型。 */ }
  res.json(success(await u.mediaGeneration.listMediaModels(localCodex)));
});
