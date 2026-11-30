<template>
  <div class="videoPreview">
    <audio v-if="url && audioOnly" :key="mediaUrl" :src="mediaUrl" controls preload="metadata" aria-label="本场原片声音" />
    <video v-else-if="url" :src="mediaUrl" controls :preload="preload" aria-label="分镜视频候选" />
    <a v-if="url && showDownload !== false" :href="url" :download="name">下载视频</a>
    <p v-if="error" role="alert">{{ error }}</p>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
const props = withDefaults(defineProps<{ directory: string; path: string; mimeType: string; name: string; showDownload?: boolean; audioOnly?: boolean; range?: [number, number]; preload?: "none" | "metadata" }>(), { showDownload: true, preload: "metadata" });
const url = ref(""), error = ref("");
const mediaUrl = computed(() => props.range ? url.value + "#t=" + props.range.join(",") : url.value);
watch(() => [props.directory, props.path, props.mimeType] as const, ([directory, path, mimeType], _previous, onCleanup) => {
  url.value = ""; error.value = "";
  let disposed = false;
  const handle = useWorkspaceFiles(directory).acquireUrl(path, mimeType);
  onCleanup(() => { disposed = true; handle.release(); });
  void handle.url.then(value => { if (!disposed) url.value = value; }, cause => { if (!disposed) error.value = cause instanceof Error ? cause.message : "视频读取失败"; });
}, { immediate: true });
</script>

<style scoped>
.videoPreview { display: inline-flex; flex-direction: column; gap: 6px; width: min(320px, 100%); padding: 8px; }
.videoPreview video { width: 100%; max-height: 360px; background: #000; }
</style>
