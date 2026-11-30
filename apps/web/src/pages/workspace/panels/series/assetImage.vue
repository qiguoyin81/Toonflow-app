<template>
  <figure class="assetImage">
    <img v-if="url" :src="url" :alt="label" />
    <figcaption v-if="error" role="alert">{{ error }}</figcaption>
    <slot />
  </figure>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";

const props = defineProps<{ directory: string; path: string; mimeType: string; label: string }>();
const url = ref(""), error = ref("");
watch(() => [props.directory, props.path, props.mimeType] as const, ([directory, path, mimeType], _previous, onCleanup) => {
  url.value = ""; error.value = "";
  let disposed = false;
  const handle = useWorkspaceFiles(directory).acquireUrl(path, mimeType);
  onCleanup(() => { disposed = true; handle.release(); });
  void handle.url.then(value => { if (!disposed) url.value = value; }, cause => { if (!disposed) error.value = cause instanceof Error ? cause.message : "图片读取失败"; });
}, { immediate: true });
</script>

<style scoped>
.assetImage { display: inline-flex; flex-direction: column; gap: 4px; margin: 4px; max-width: 180px; }
.assetImage img { max-width: 180px; max-height: 180px; object-fit: contain; }
</style>
