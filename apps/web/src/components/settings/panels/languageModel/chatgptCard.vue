<template>
  <el-card v-if="available" class="providerItem" shadow="never">
    <div class="providerHeader">
      <div class="providerInfo">
        <div class="providerHeading"><el-text class="providerName" tag="strong">ChatGPT</el-text></div>
        <el-text type="info">{{ status.connected ? (status.email || '已连接') : '使用 ChatGPT 套餐' }}</el-text>
      </div>
    </div>
    <div class="providerFooter">
      <el-text v-if="message || chatgptModelNotice" type="danger">{{ message || chatgptModelNotice }}</el-text>
      <el-space class="itemActions" wrap>
        <el-button :loading="loading" @click="connect">{{ status.connecting ? '继续授权' : '连接 ChatGPT' }}</el-button>
        <el-link v-if="authorizationUrl" :href="authorizationUrl" target="_blank" rel="noopener noreferrer">继续使用 ChatGPT 登录</el-link>
        <el-button text :loading="checking" @click="refresh">刷新状态</el-button>
      </el-space>
    </div>
  </el-card>
</template>

<script setup lang="ts">
import axios from "axios";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/nodeAi";
import { chatgptModelNotice, refreshModelChoices } from "@/stores/settings";

const available = ref(true);
const loading = ref(false);
const checking = ref(false);
const message = ref("");
const authorizationUrl = ref("");
const status = ref({ connected: false, connecting: false, email: "", error: "" });
const headers = { "x-toonflow-workspace": "1" };
let timer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;

async function refresh() {
  if (checking.value) return;
  clearTimeout(timer);
  checking.value = true;
  try {
    const { data } = await axios.get<{ data: typeof status.value }>("/api/chatgpt/status", { headers });
    const wasConnecting = status.value.connecting;
    status.value = data.data;
    message.value = data.data.error;
    if (!data.data.connecting) authorizationUrl.value = "";
    if (!data.data.connecting) {
      if (wasConnecting && data.data.connected && !data.data.error) invalidateNodeModels("language");
      await refreshModelChoices(true);
    }
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 403) available.value = false;
    else if (!chatgptModelNotice.value) message.value = "读取 ChatGPT 连接状态失败";
  } finally {
    checking.value = false;
    if (!disposed && status.value.connecting) timer = setTimeout(() => void refresh(), 2000);
  }
}

async function connect() {
  if (loading.value) return;
  loading.value = true;
  message.value = "";
  try {
    const { data } = await axios.post<{ data: { url: string } }>("/api/chatgpt/connect", null, { headers });
    const url = new URL(data.data.url);
    if (url.origin !== "https://auth.openai.com") throw new Error("授权地址无效");
    authorizationUrl.value = url.href;
    await refresh();
  } catch (error) {
    message.value = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || "无法连接 ChatGPT" : "无法连接 ChatGPT";
  } finally { loading.value = false; }
}

onMounted(() => void refresh());
onBeforeUnmount(() => { disposed = true; clearTimeout(timer); });
</script>

<style lang="scss" scoped src="../../providerList.scss"></style>
