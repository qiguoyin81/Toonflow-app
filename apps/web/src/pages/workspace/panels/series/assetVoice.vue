<template>
  <span><audio v-if="url" :src="url" :aria-label="`${label}音色`" controls preload="metadata" /><span v-else>{{ error || "音色加载中…" }}</span></span>
</template>
<script setup lang="ts">
import { ref, watch } from "vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
const props = defineProps<{ directory: string; voice: { path: string; mimeType: string }; label: string }>();
const url = ref(""), error = ref("");
watch(() => [props.directory, props.voice.path, props.voice.mimeType] as const, ([directory, path, mime], _previous, cleanup) => {
  url.value = ""; error.value = ""; let disposed = false;
  const handle = useWorkspaceFiles(directory).acquireUrl(path, mime);
  cleanup(() => { disposed = true; handle.release(); });
  void handle.url.then(value => { if (!disposed) url.value = value; }, () => { if (!disposed) error.value = "音色读取失败"; });
}, { immediate: true });
</script>
