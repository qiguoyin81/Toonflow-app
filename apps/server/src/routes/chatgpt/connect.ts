import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", async (req, res) => {
  u.chatgpt.assertChatgptRequest(req);
  res.set("Cache-Control", "no-store").json(success(await u.chatgpt.startChatgptSignIn()));
});
