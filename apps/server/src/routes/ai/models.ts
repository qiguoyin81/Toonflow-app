import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";
import { getRuntimePlatform } from "@/lib/platform";

export default Router().get("/", async (req, res) => {
  const models = await u.ai.listAiModels();
  let chatgptIssue: "temporarilyUnavailable" | "authorizationExpired" | "accessDenied" | undefined;
  if (getRuntimePlatform().local && !u.multiTenant.isEnabled() && u.workspace.isLocalWorkspaceRequest(req)
    && !req.get("forwarded") && !req.get("x-forwarded-for") && !req.get("x-real-ip")) {
    try {
      const status = await u.chatgpt.getChatgptStatus();
      if (status.connected) {
        const available = await u.chatgpt.listChatgptModels();
        for (const model of available) {
          const limits = u.ai.getModelLimits("toonflowChatgpt", model);
          models.push({ providerId: "toonflowChatgpt", providerLabel: "ChatGPT", protocol: "openai-responses", modelId: model.id,
            label: model.label, contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens,
            reasoningLevels: u.ai.getModelReasoning("toonflowChatgpt", model, "openai-responses").reasoningLevels });
        }
      }
    } catch (cause) {
      const status = (cause as { status?: number } | null)?.status;
      chatgptIssue = status === 401 ? "authorizationExpired" : status === 403 ? "accessDenied" : "temporarilyUnavailable";
    }
  }
  res.set("Cache-Control", "no-store").json({ ...success(models), ...(chatgptIssue ? { chatgptIssue } : {}) });
});
