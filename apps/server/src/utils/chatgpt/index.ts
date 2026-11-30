import type { Request } from "express";
import { getRuntimePlatform } from "@/lib/platform";
import { isLocalWorkspaceRequest } from "@/utils/workspace";
import { isEnabled } from "@/utils/multiTenant/mode";

export { getChatgptStatus, startChatgptSignIn } from "./auth";
export { listChatgptModels } from "./models";

export function assertChatgptRequest(req: Request) {
  if (!getRuntimePlatform().local || isEnabled() || !isLocalWorkspaceRequest(req)
    || req.get("forwarded") || req.get("x-forwarded-for") || req.get("x-real-ip")) {
    throw Object.assign(new Error("ChatGPT 账号仅可由本机独立模式访问"), { status: 403 });
  }
}
