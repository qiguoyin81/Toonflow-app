import type { SeriesAsset, SeriesShot } from "./seriesProject";

type Slot = NonNullable<SeriesShot["videoPromptRefs"]>[number];

function referenceNamesPattern(slots: Slot[]) {
  return [...new Set(slots.map(slot => slot.name).filter(Boolean))].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "(?!)";
}

// 说话人按名称或别名在全部人物中匹配（画外音、电话等不在画面里的人物也算），模糊匹配只限本板关联的人物。
// 有音色文件的提交音频参考；没有的按人物的声音设定写进提示词。
function shotDialogueVoices(shot: SeriesShot, assets: SeriesAsset[]) {
  const all = assets.filter(asset => asset.kind === "character");
  const characters = all.filter(asset => shot.assetRefs?.some(ref => ref.assetId === asset.id));
  const speakers = new Set(shot.dialogue.split(/\r?\n/).map(line => line.split(/[：:]/, 2)).filter(parts => parts.length === 2)
    .map(([label]) => label?.split(/[（(]/, 1)[0]?.trim()).filter((name): name is string => !!name));
  const labels = new Map<string, string>(), described = new Map<string, string>();
  for (const speaker of speakers) {
    const named = all.find(asset => asset.name === speaker);
    const aliases = all.filter(asset => asset.aliases?.includes(speaker));
    const partial = named || aliases.length ? [] : characters.filter(asset => [asset.name, ...(asset.aliases ?? [])].some(name => name && (name.includes(speaker) || speaker.includes(name))));
    const match = named ?? (aliases.length === 1 ? aliases[0] : partial.length === 1 ? partial[0] : undefined);
    if (match?.voice) labels.set(speaker, match.id);
    else if (match?.voiceDescription) described.set(speaker, match.voiceDescription);
  }
  const referenced = new Set(labels.values());
  return { assets: all.filter(asset => referenced.has(asset.id)), labels, described };
}

export function shotVoiceAssets(shot: SeriesShot, assets: SeriesAsset[]) {
  return shotDialogueVoices(shot, assets).assets;
}

export function referenceImage(asset: SeriesAsset, ref: { derivative?: string; imageId?: string }) {
  return (ref.derivative ? asset.derivativeImages?.find(item => item.name === ref.derivative)?.images : asset.images)?.find(image => image.id === ref.imageId);
}

export function shotReferences(shot: SeriesShot, assets: SeriesAsset[]) {
  const slots: Slot[] = [];
  const images = (shot.assetRefs ?? []).flatMap(ref => {
    const asset = assets.find(item => item.id === ref.assetId);
    const name = asset?.name || ref.assetId;
    slots.push({ assetId: ref.assetId, name, kind: "image" });
    if (!asset || ref.needsReview) return [];
    const selected = ref.derivative ? asset.derivativeImages?.find(item => item.name === ref.derivative)?.selectedImageId : asset.selectedImageId;
    if (!selected || (ref.imageId && ref.imageId !== selected)) return [];
    const image = referenceImage(asset, { ...ref, imageId: selected });
    return image ? [{ assetId: asset.id, name, derivative: ref.derivative, imageId: image.id, path: image.path, mimeType: image.mimeType }] : [];
  });
  const dialogueVoices = shotDialogueVoices(shot, assets);
  const voices = dialogueVoices.assets.map(asset => ({ assetId: asset.id, name: asset.name || asset.id, ...asset.voice! }));
  const voiceSlots = voices.map(({ assetId, name }) => ({ assetId, name, kind: "audio" as const }));
  const available: Slot[] = [...images.map(({ assetId, name }) => ({ assetId, name, kind: "image" as const })), ...voiceSlots];
  return { images, voices, voiceLabels: dialogueVoices.labels, voiceDescriptions: dialogueVoices.described, available, legacy: [...slots, ...voiceSlots] };
}

// 视频提示词生成时所依据的分镜内容；之后场景、画面、对白、时长或关联资产变化，提示词即未随分镜更新。
// 音色文件或声音设定变化也会改变提示词所需的声音说明；没有任何声音信息时沿用旧格式，避免已有提示词被误判过期。
export function promptBasis(shot: SeriesShot, assets: SeriesAsset[]) {
  const base = [shot.scene, shot.description, shot.dialogue, shot.duration, [...new Set((shot.assetRefs ?? []).map(ref => ref.assetId))].sort()];
  const voices = shotDialogueVoices(shot, assets);
  const sound = [...[...voices.labels].map(([speaker, assetId]) => [speaker, assetId, assets.find(asset => asset.id === assetId)?.voice?.path ?? ""]), ...[...voices.described].map(([speaker, text]) => [speaker, text])];
  return JSON.stringify(sound.length ? [...base, sound] : base);
}

// 未记录依据的旧提示词无法判断，按未过期处理。
export function promptOutdated(shot: SeriesShot, assets: SeriesAsset[]) {
  return !!shot.videoPrompt?.trim() && !!shot.videoPromptBasis && shot.videoPromptBasis !== promptBasis(shot, assets);
}

function voiceDescriptionLine(refs: ReturnType<typeof shotReferences>) {
  return refs.voiceDescriptions.size ? [`【声音设定】${[...refs.voiceDescriptions].map(([speaker, text]) => `${speaker}：${text}`).join("；")}`] : [];
}

export function shotReferencePrompt(shot: SeriesShot, refs: ReturnType<typeof shotReferences>) {
  const saved = shot.videoPrompt && normalizeBoardMediaSlots(shot.videoPrompt).trim();
  if (!saved && shot.boardTitle) return nativeBoardTemplate(shot, refs);
  // Older boards numbered all associated assets, including assets without images.
  const previous = shot.videoPromptRefs ?? refs.legacy;
  const images = refs.legacy.filter(slot => slot.kind === "image");
  const escaped = referenceNamesPattern([...previous, ...images]);
  const pattern = new RegExp(`(?:@?(${escaped})[ \\t]*)?\\{\\{ref\\s+(\\d+)\\}\\}|@(${escaped})`, "g");
  const format = (slot: Slot, includeName: boolean) => {
    const index = refs.available.findIndex(current => current.kind === slot.kind && current.assetId === slot.assetId);
    const name = refs.available[index]?.name ?? slot.name;
    if (index < 0) return `@${name}`;
    return `${includeName ? name : ""}{{ref ${index + 1}}}`;
  };
  const draft = [`场景：${shot.scene}`, shot.description, shot.dialogue && `对白和声音：${shot.dialogue}`].filter(Boolean).join("\n");
  const body = (saved || draft).replace(pattern, (match, prefix: string | undefined, number: string | undefined, mention: string | undefined) => {
    const slot = number ? previous[Number(number) - 1] : images.find(item => item.name === mention);
    if (!slot) return match;
    const rendered = format(slot, slot.kind === "image" || !!prefix);
    if (number && prefix && prefix !== slot.name && !refs.available.some(item => item.assetId === slot.assetId && item.name === prefix)) {
      return match.slice(0, match.indexOf("{{")) + rendered;
    }
    return rendered;
  });
  if (saved) return body;
  const extra = images.filter(slot => !draft.includes(`@${slot.name}`)).map(slot => `参考素材：${format(slot, true)}`);
  const voices = [...refs.voiceLabels].flatMap(([speaker, assetId]) => {
    const index = refs.available.findIndex(slot => slot.kind === "audio" && slot.assetId === assetId);
    return index < 0 ? [] : [`${speaker}＝{{ref ${index + 1}}}`];
  });
  return [
    "【参考图使用规则】按角色参考图和设定保持人物的五官、发型、体型与服装一致。场景和道具遵循参考图的结构、材质与外观。角色有音色参考时，全程使用对应的声音。缺少参考素材时沿用该资产的文字设定。",
    `总时长：${shot.duration}s`,
    "台词按自然语速完成，余下时间用动作或镜头收尾，避免拖慢语速或留出空白。",
    body, ...extra, ...(voices.length ? [`【音色】${voices.join("、")}`] : []), ...voiceDescriptionLine(refs),
  ].join("\n");
}

function normalizeBoardMediaSlots(prompt: string) {
  return prompt.replace(/@(?:图片|视频|音频)\s*(\d+)/g, "{{ref $1}}");
}

export function validateBoardReferences(prompt: string, baseline: string, refs: ReturnType<typeof shotReferences>) {
  const numbers = (value: string) => new Set([...normalizeBoardMediaSlots(value).matchAll(/\{\{ref\s+(\d+)\}\}/g)].map(match => Number(match[1])));
  const actual = numbers(prompt);
  for (const number of actual) {
    if (!refs.available[number - 1]) throw new Error(`优化结果引用了本板不存在的素材编号 ${number}，未保存`);
  }
  for (const number of numbers(baseline)) {
    if (refs.available[number - 1] && !actual.has(number)) throw new Error(`优化结果遗漏了参考素材编号 ${number}，未保存`);
  }
  const names = referenceNamesPattern(refs.legacy);
  const bindings = new RegExp(`@?(${names})[ \\t]*\\{\\{ref\\s+(\\d+)\\}\\}`, "g");
  for (const match of normalizeBoardMediaSlots(prompt).matchAll(bindings)) {
    if (refs.available[Number(match[2]) - 1]?.name !== match[1]) {
      throw new Error(`优化结果将「${match[1]}」绑定到错误的素材编号 ${match[2]}，未保存`);
    }
  }
  const mentions = (value: string) => new Set([...value.matchAll(new RegExp(`@(${names})`, "g"))].map(match => match[1]));
  const before = mentions(baseline), after = mentions(prompt);
  for (const slot of refs.legacy.filter(slot => slot.kind === "image" && !refs.images.some(image => image.assetId === slot.assetId))) {
    if (before.has(slot.name) && !after.has(slot.name)) throw new Error("优化结果遗漏了未配图的资产引用，请重试");
  }
}

export function boardPromptForCanvasSync(shot: SeriesShot, refs: ReturnType<typeof shotReferences>) {
  if (shot.videoPrompt?.trim()) return normalizeBoardMediaSlots(shot.videoPrompt);
  return shotReferencePrompt(shot, refs);
}

function nativeBoardTemplate(shot: SeriesShot, refs: ReturnType<typeof shotReferences>) {
  // Match complete known names once; a character name may prefix a prop name, including an unpictured prop.
  const prompt = shot.description.replace(new RegExp(`@(${referenceNamesPattern(refs.legacy.filter(slot => slot.kind === "image"))})`, "g"), (mention, name: string) => {
    const index = refs.images.findIndex(image => image.name === name);
    return index < 0 ? mention : `${name}{{ref ${index + 1}}}`;
  });
  const voices = [...refs.voiceLabels].flatMap(([speaker, assetId]) => {
    const index = refs.voices.findIndex(voice => voice.assetId === assetId);
    return index === -1 ? [] : [speaker + "＝{{ref " + (refs.images.length + index + 1) + "}}"];
  });
  return [
    "【参考图使用规则】人物身份、五官、发型、体型和服饰必须以对应角色参考图及角色设定为准，并在所有镜头中保持一致；场景与道具的结构、材质与外观以对应参考图为准。角色台词的音色以【音色】标注的对应音频参考为准，同一角色的音色在所有镜头中保持一致。没有对应参考图或音频时遵循资产文字设定。",
    "总时长：" + shot.duration + "s",
    "台词按自然语速完成，剩余时间用于动作与镜头收尾，不得拖长语速或静默填充",
    prompt,
    ...(voices.length ? ["【音色】" + voices.join("、")] : []),
    ...voiceDescriptionLine(refs),
  ].join("\n");
}
