export function createComfyProviderSource(template: string, id: string, name: string): string {
  const label = name.trim();
  if (!/^comfyServer[a-zA-Z0-9]+$/.test(id) || !label || label.length > 80) throw new Error("请输入不超过 80 字的服务器名称");
  const originalId = 'id: "chenyuComfy"';
  const originalLabel = 'label: "ComfyUI · MOSS / MiniMax H3"';
  const originalUrl = 'value: "https://b775e96ce2314e63899f4011f4598b7b88.gz13.chenyu.cn"';
  if (![originalId, originalLabel, originalUrl].every(value => template.includes(value))) throw new Error("ComfyUI 模板已变更，无法创建服务器");
  const modelsStart = template.indexOf("  models: [{");
  const modelsEnd = template.indexOf("  async getModels(", modelsStart);
  if (modelsStart < 0 || modelsEnd < 0) throw new Error("ComfyUI 模板已变更，无法创建服务器");
  template = template.slice(0, modelsStart) + "  models: [],\n" + template.slice(modelsEnd);
  return template.replace(originalId, `id: ${JSON.stringify(id)}`).replace(originalLabel, `label: ${JSON.stringify(`ComfyUI · ${label}`)}`).replace(originalUrl, 'value: ""');
}
export function validateComfyServerUrl(value: string): string {
  if (!value.trim()) return "";
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请输入有效的 HTTP(S) 服务器地址"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("服务器地址须为不含账号、密码、查询参数的 HTTP(S) 地址");
  return url.href.replace(/\/$/, "");
}
