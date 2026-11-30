<template>
  <el-card shadow="never">
    <div class="providerHeader">
      <strong>{{ openaiImage.label }}</strong>
      <el-button :icon="IconEdit" @click="openEditor">{{ savedKey ? '编辑' : '配置' }}</el-button>
    </div>
    <el-text type="info">{{ savedKey ? `已配置密钥 · ${savedModels.length} 个模型` : '尚未配置 API 密钥' }}</el-text>
    <div v-if="savedModels.length" class="modelList">
      <el-tag v-for="model in savedModels" :key="model.id" type="info">{{ model.id }}</el-tag>
    </div>
  </el-card>

  <el-dialog v-model="editing" title="配置 OpenAI 图片 API" width="min(620px, calc(100vw - 32px))"
    alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!saving" :showClose="!saving">
    <el-form labelPosition="top" :disabled="saving || fetching" @submit.prevent>
      <el-form-item label="API 地址">
        <el-input :modelValue="openaiImageApiUrl" readonly dir="ltr" />
      </el-form-item>
      <el-form-item label="API 密钥">
        <el-input v-model="keyDraft" type="password" showPassword autocomplete="off" dir="ltr"
          :placeholder="savedKey ? '已保存密钥，留空继续使用' : '填写 OpenAI API Key'" />
      </el-form-item>
      <div class="providerHeader">
        <strong>模型列表</strong>
        <el-button :icon="IconDownload" :loading="fetching" :disabled="!effectiveKey" @click="fetchModels">获取模型列表</el-button>
      </div>
      <el-checkbox-group v-model="selectedIds" class="modelList" aria-label="启用的图片模型">
        <el-checkbox v-for="model in availableModels" :key="model.id" :value="model.id">{{ model.id }}</el-checkbox>
      </el-checkbox-group>
      <el-alert v-if="message" :title="message" :type="messageType" :closable="false" showIcon />
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="editing = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="fetching || !effectiveKey || !selectedIds.length" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { IconDownload, IconEdit } from "@tabler/icons-vue";
import axios from "axios";
import openaiImage, { openaiImageApiUrl } from "@toonflow/providers/image/openaiImage";
import { saveSettings, settings } from "@/stores/settings";

const providerConfig = computed(() => {
  const configs = settings.value.mediaProviderConfigs as Record<string, { apiKey?: unknown; modelIds?: unknown }> | undefined;
  return configs?.[openaiImage.id];
});
const savedKey = computed(() => typeof providerConfig.value?.apiKey === "string" ? providerConfig.value.apiKey.trim() : "");
const savedModels = computed(() => {
  const ids = providerConfig.value?.modelIds;
  return openaiImage.models.filter(model => Array.isArray(ids) && ids.includes(model.id));
});
const editing = ref(false);
const saving = ref(false);
const fetching = ref(false);
const keyDraft = ref("");
const effectiveKey = computed(() => keyDraft.value.trim() || savedKey.value);
const selectedIds = ref<string[]>([]);
const availableModels = ref(openaiImage.models);
const message = ref("");
const messageType = ref<"info" | "error">("info");
let modelRequest: AbortController | undefined;

function openEditor() {
  keyDraft.value = "";
  selectedIds.value = savedModels.value.map(model => model.id);
  availableModels.value = openaiImage.models;
  message.value = "";
  editing.value = true;
}

watch(editing, value => {
  if (!value) {
    modelRequest?.abort();
    keyDraft.value = "";
  }
});
onScopeDispose(() => modelRequest?.abort());

async function fetchModels() {
  if (fetching.value || saving.value || !effectiveKey.value) return;
  const request = new AbortController();
  modelRequest = request;
  fetching.value = true;
  message.value = "";
  try {
    const { data } = await axios.post<{ code: number; data: { id: string }[] }>("/api/providers/models", {
      apiUrl: openaiImageApiUrl, protocol: "openai-completions", apiKey: effectiveKey.value,
    }, { signal: request.signal, timeout: 35000 });
    request.signal.throwIfAborted();
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error("获取模型列表失败");
    const remoteIds = new Set(data.data.map(model => model.id));
    availableModels.value = openaiImage.models.filter(model => remoteIds.has(model.id));
    selectedIds.value = selectedIds.value.filter(id => remoteIds.has(id));
    messageType.value = "info";
    if (!availableModels.value.length) message.value = "此 API 项目未返回受支持的图片模型";
  } catch (error) {
    if (!request.signal.aborted) {
      messageType.value = "error";
      message.value = axios.isAxiosError(error) ? error.response?.data?.message || "获取模型列表失败，请检查网络和密钥" : "获取模型列表失败";
    }
  } finally {
    fetching.value = false;
    modelRequest = undefined;
  }
}

async function save() {
  const apiKey = effectiveKey.value;
  const modelIds = availableModels.value.filter(model => selectedIds.value.includes(model.id)).map(model => model.id);
  if (saving.value || fetching.value || !apiKey || !modelIds.length) return;
  if (apiKey.length > 8192) {
    messageType.value = "error";
    message.value = "API 密钥过长";
    return;
  }
  saving.value = true;
  message.value = "";
  try {
    await saveSettings(current => ({
      mediaProviderConfigs: { ...(current.mediaProviderConfigs as Record<string, unknown> | undefined), [openaiImage.id]: { apiKey, modelIds } },
    }));
    editing.value = false;
  } catch (error) {
    messageType.value = "error";
    message.value = error instanceof Error ? error.message : "保存图片模型失败";
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.providerHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.modelList {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 10px 0;
}
</style>

