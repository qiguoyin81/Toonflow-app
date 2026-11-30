const layouts = {
  character: "角色设定资料图，同一画面从左至右依次为面部近景、正面全身、侧面全身、背面全身；面部近景从完整头顶至锁骨，脸部足够大；三个全身从头顶到脚底完整，不裁掉发型、衣摆和鞋。四视角是同一人物、同一发型、同一套服装与站姿，钮扣、衣襟、口袋、腰带、鞋和配饰位置一致；侧面约 90°，背面约 180°，前后左右特征相互对应。表情中性自然，背景简洁干净、与主体有足够明度区别（背景色调与表现媒介遵循提示词开头的项目风格，不另起画风），灯光均匀保留结构；不加入剧情环境或手持道具，不加标签叠字。",
  scene: "单幅空间主视图，平视或能清楚交代布局的视角，主体结构清楚；无人、无人影或人体轮廓，不拼成多视图，不加画外叠字。",
  prop: "独立静物展示，结构对应、完整入画；无人、无手、无佩戴或握持动作。简洁背景与真实承载面，柔和光照与接触投影，关键细节清楚不被景深虚化，不加标签水印。",
};
export function assetLayout(kind: keyof typeof layouts) { return layouts[kind]; }

// 角色设定图要横排四个视角，宜用横幅；场景跟随视频画幅；道具接近方形。模型未声明比例或没有合适比例时用页面选择的比例兜底。
export function assetImageRatio(kind: keyof typeof layouts, ratios: readonly string[] | undefined, fallback: string, videoRatio?: string) {
  if (!ratios?.length) return fallback;
  const shape = (ratio: string) => { const [width, height] = ratio.split(/[:：x×]/).map(Number); return width! > 0 && height! > 0 ? width! / height! : NaN; };
  if (kind === "character") {
    const preferred = ["16:9", "21:9", "2:1", "3:2"].find(ratio => ratios.includes(ratio));
    const widest = [...ratios].filter(ratio => shape(ratio) > 1.2).sort((a, b) => shape(b) - shape(a))[0];
    return preferred ?? widest ?? fallback;
  }
  if (kind === "scene") return videoRatio && ratios.includes(videoRatio) ? videoRatio : fallback;
  return ["1:1", "4:3", "3:4"].find(ratio => ratios.includes(ratio)) ?? fallback;
}

export function assetImagePrompt(kind: keyof typeof layouts, style: string, prompt: string) {
  return [prompt.trim(), layouts[kind], style.trim()].filter(Boolean).join("\n\n");
}
export class VideoBatchCancellation {
  stopped = false;
  private active = new Map<string, AbortController>();
  private pending = new Map<string, Promise<boolean>>();
  constructor(private cancelTask: (id: string) => Promise<void>) {}
  register(id: string): AbortSignal {
    const controller = new AbortController();
    this.active.set(id, controller);
    if (this.stopped) this.stopOne(id, controller);
    return controller.signal;
  }
  finish(id: string) { this.active.delete(id); }
  private stopOne(id: string, controller: AbortController) {
    controller.abort();
    let request = this.pending.get(id);
    if (!request) {
      request = this.cancelTask(id).then(() => true, () => {
        this.pending.delete(id);
        return false;
      });
      this.pending.set(id, request);
    }
    return request;
  }
  async cancelOne(id: string) {
    const controller = this.active.get(id);
    if (controller && !await this.stopOne(id, controller)) {
      throw new Error("取消请求失败，请检查任务状态");
    }
  }
  async cancel() {
    this.stopped = true;
    const requests = [...this.active].map(([id, controller]) => this.stopOne(id, controller));
    if ((await Promise.all(requests)).includes(false)) throw new Error("部分任务取消请求失败，请检查任务状态");
  }
}
