# 剧集资源组织实施计划

> **执行流程** 使用 Superpowers 的 `superpowers:executing-plans`，或在明确选择分派执行时使用 `superpowers:subagent-driven-development`。以下复选框用于记录实施和验收结果。

**目标** 让 Toonflow 的「文档」和「画布」按剧集名浏览资源，延续按剧集 ID 隔离的存储结构，并保护旧画布和素材。

**架构** 剧集 JSON 维护剧集 ID、显示名称、分集画布原路径和项目资产引用。两棵树消费同一份目录映射。新建项目素材集中保存，分集节点通过现有 ID 和文件引用接入，历史载入仍以已保存的路径为准。

**技术栈** Vue 3、TypeScript、Element Plus、Vue Flow、Bun、现有工作区文件和媒体任务接口。

**规格** 本文的[目标结构](#目标结构)和[全局约束](#全局约束)记录上轮已确认方案。本计划日期为 2026-11-19。

## 对标依据

- 原版「文档」树可展开 `剧集/剧集名称.json`、`画布/剧本.json`、`画布/资产.json` 和 `画布/分集/第001集.json`。展开一集画布可以查看分场、资产和视频分镜节点。 [REA 文档树](G:/work/rea/.cache/documentTreeReaOriginalEvidence.json)
- 原版「齐说汉字」第 1、2 集分别持有本集图片节点，节点引用同一个 `assets/series/` 中的文件。原版的名称文件和固定画布目录对应观测到的工作区。Toonflow 仍允许一个工作区内有多个剧集，所以底层沿用稳定的剧集 ID。 [原版项目](G:/work/toonflow/齐说汉字/剧集/齐说汉字.json)
- Toonflow「1111」已经有总剧本和总资产，且两集旧画布可在画布面板按剧集名打开。在该基线上补文档入口。 [1111 基线验收](G:/work/rea/.cache/1111CanvasCompleteResult.txt)

## 目标结构

| 内容 | 界面展示 | 磁盘与引用 |
| --- | --- | --- |
| 剧集项目 | 文档页 `剧集/1111.json` | 现有 `剧集/series-<剧集ID>.json` |
| 总剧本、总资产 | 两个面板均可进入 `画布/1111/` | `画布/<剧集ID>/剧本.json` 和 `资产.json` |
| 分集 | `画布/1111/分集/第001集.json` 等，文档页可展开各集节点 | 新画布存入 `画布/<剧集ID>/分集/`。旧入口解析为剧集 JSON 中保存的原始 `canvasPath` |
| 图片与音色 | 按剧集查找对应资产 | 新图存入 `assets/series/<剧集ID>/images/<资产ID>/`，新音色存入 `assets/series/<剧集ID>/voices/<资产ID>/`。资产记录保存本体与衍生图各自的实际路径和采用版本 |
| 视频素材与成片 | 沿用已有分镜选片与逐集导出入口 | 未来的新分镜素材归入 `assets/series/<剧集ID>/videos/<分集ID>/<分镜ID>/`，新导出归入 `assets/series/<剧集ID>/exports/<分集ID>/<导出ID>/`。既有选片和导出按记录路径读取 |

## 全局约束

- 保留旧画布、素材和视觉风格。兼容旧项目 JSON 和已在执行的任务。分组入口只增加显示关系，旧文件无需批量迁移。
- 新项目维持现有创建时机。草稿阶段可显示项目文件，确认剧本或分集后再按现有逻辑准备总画布与分集画布。
- 普通画布管理、节点私有 `assets/<节点ID>/` 及 Agent 临时提示词目录保持各自的文件管理逻辑。
- 文件读写经过现有工作区路径校验。对共享资产的界面操作以解除引用为限，原文件保留。
- 每项以手动复现、修改和同路径复验为检查周期。遵循 Toonflow `AGENTS.md` 的「测试与检查边界」，业务仓库不添加测试模块、脚本或测试依赖。
- 验收用已有视频，允许核对请求路径和历史预览。本轮视频生成请求数为 0。

## 评审重点

1. 同名、长名称和跨工作区切换时，界面展示名仍能定位到正确的 ID。任务 1 验收。
2. 文档节点和旧分集入口定位到原文件，旧分集缺文件时可明确看到原因。任务 2 验收。
3. 新素材归类后，旧任务能按原请求找回结果，补存失败可重试。任务 3 验收。
4. 替换或移除一集的引用后，另一集仍可访问图片、衍生图及音色，共享目录也不会被普通画布清理误删。任务 4 验收。
5. 同名剧集、多次同步和重载后，两棵树指向同一份资源，且已有媒体校验值一致。任务 5 验收。

## 任务 1　统一剧集目录映射

**改动文件** [seriesProject.ts](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/seriesProject.ts)、[seriesCanvasLayout.ts](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/seriesCanvasLayout.ts)、[剧集面板](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/index.vue)、[工作区](F:/work/Toonflow-app/apps/web/src/pages/workspace/index.vue)。

**接口** 扩展现有 `SeriesCanvasFolder`，交付 `ReadonlyMap<string, SeriesCanvasFolder>`，键为 `seriesCanvasDirectory(id)`。值保留 `title` 和 `legacyEpisodes`，另提供 `id`、`projectPath` 供文档树消费。剧集面板维护映射，工作区沿用 `canvasSeriesFolders` 注入。

- [ ] 在隔离工作区建两个同名剧集，记录其已有的不同 ID、各自项目路径及初始文档显示。查阅「1111」既有分集绑定作对照。
- [ ] 统一由现有 `seriesProjectEntry(path, project)` 和画布目录派生。加载、新建、保存及切换工作区时刷新映射。名称冲突时在列表可见处补充可区分的 ID，搜索仍允许输入完整名称。
- [ ] 重载并切换工作区，以相同名称打开两份项目，核对访问路径与 ID 各自对应。再用会截断显示的长名称验证完整名称仍可搜索，详情可看到实际路径。
- [ ] 评审本任务的目录数据契约。建议提交主题 `refactor: share series resource catalog`。

## 任务 2　对齐文档树与画布入口

**改动文件** [文档文件树](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/document/components/fileTree.vue)、[画布菜单](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/canvas/components/canvasMenu.vue)。工作区沿用现有画布定位能力。

**接口** 两棵树消费任务 1 的映射。文档树沿用 `FileTreeItem.displayLabel` 展示名称，文件项的 `path` 仍用于读取。旧分集入口单独保存 `targetPath`，节点展开和定位把该真实路径交给现有 `readCanvasItems` 和 `TreeSelection`。

- [ ] 记录当前「文档」搜索 `1111` 的结果、原始剧集 JSON 标签和分集节点入口，以「画布」页可打开的 4 张画布为验收基线。
- [ ] 为文档树中的项目文件、剧集目录和旧分集入口应用同一份标签。搜索可按剧集名发现总览与分集，文件详情仍显示实际路径。旧分集入口只能打开和展开，复制、移动、删除等文件动作仍由实际文件项处理。
- [ ] 验证目录先折叠后搜索、两个同名剧集、普通画布以及新旧分集混用的情况。逐张打开「1111」的两张总览、两张分集并展开节点。用隔离工作区中的失效引用确认会显示原路径及找不到目标的提示。
- [ ] 评审文档与画布的搜索和操作边界。建议提交主题 `feat: show named series resources in document tree`。

## 任务 3　集中分配新资源落盘路径

**改动文件** [seriesCanvasLayout.ts](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/seriesCanvasLayout.ts)、[剧集面板](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/index.vue)、[媒体执行入口](F:/work/Toonflow-app/apps/server/src/utils/media/generation.ts)。媒体执行入口用于核对恢复约束，沿用其现有输出目录接口。

**接口** 在剧集路径模块提供 `seriesMediaDirectory(seriesId: string, target): string`，`target` 接受 `{ kind: "image" | "voice"; assetId: string }`、`{ kind: "video"; episodeId: string; shotId: string }` 或 `{ kind: "export"; episodeId: string; exportId: string }`。返回值按目标结构拼成工作区相对目录，资产展示名不参与路径。基础图和衍生图共用资产目录，文件及选用版本由各自的记录区分。

- [ ] 查清单张和批量生成、主图和衍生图、音色及图片上传、已有视频导入和逐集导出各自的输出路径及保存入口。锁定当前任务状态读取和历史引用的回归基线。
- [ ] 将剧集的新写入接入统一路径。上传复用现有工作区文件校验和写入，保留唯一文件名和失败处理。服务端接受已有媒体请求的 `outputDirectory`，任务恢复使用原请求和任务状态返回的路径。旧文件读取继续直接使用原值。
- [ ] 在隔离工作区上传已有图片、音频和视频文件，检查实际目录及项目记录。单张与批量图片生成如获授权可用真实图片模型验收。视频只验证已有文件导入、请求路径和历史选片读取。检查生成文件已经保存但项目关联未保存的恢复场景。
- [ ] 确认媒体目录和旧任务恢复验证通过。建议提交主题 `feat: organize new media by series identity`。

## 任务 4　核对跨集复用和文件保护

**改动文件** [seriesProject.ts](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/seriesProject.ts)、[剧集同步入口](F:/work/Toonflow-app/apps/web/src/pages/workspace/panels/series/index.vue)、[普通画布清理范围](F:/work/Toonflow-app/apps/web/src/pages/workspace/canvasFile.ts)。

**接口** 复用现有 `mergeAssets`、`syncAssetCanvases`、`syncEpisodeAssets` 和 `getCanvasAssetDirectories`。项目资产负责保存本体、采用版本、衍生图及音色。分集画布节点和边继续按已有资产引用关联。

- [ ] 在两集引用同一素材，记录两集节点 ID、素材相对路径和各自的分镜连线数量，另记录主图与独立衍生图的文件路径。
- [ ] 核对路径变更的调用链。保留已有的同名与别名处理，保持每集每个被采用的参考图节点可连到多个分镜。只有现有实现被路径调整打断时才修复相应读写点。清理函数仍以节点私有目录为边界。
- [ ] 在隔离项目执行换当前图、重连后重复同步、移除单集引用及删除测试用普通画布。另一集仍能读取同一图片、衍生图和音色。重复同步时节点和边计数不增加，手工编辑和旧文件校验值保持一致。
- [ ] 评审共享文件保护和重试结果。若有代码改动，建议提交主题 `fix: preserve shared series resources during canvas sync`。

## 任务 5　发布前验收

**验收环境** 隔离工作区覆盖创建和写入。「1111」覆盖真实旧项目的浏览和校验，保留之前的总览内容及旧分集路径。当前本机入口为 [3000 端口](http://127.0.0.1:3000/)。

- [ ] 在 Web 目录运行 `bun run typecheck --noEmit` 和 `bun run build`。若服务端有改动，再在 Server 目录运行 `bun run typecheck --noEmit` 和 `bun run build`。检查通过以命令退出码 0 为准。
- [ ] 完成新剧集、同名剧集和「1111」的浏览验证。记录查找、打开、切集、跨集复用、重复同步、旧路径及校验值、视频生成请求计数。
- [ ] 验收通过后更新 3000 端口，核对实际页面加载的是本次构建，并从该入口重跑名称搜索和打开旧分集。记录更新前版本入口。需要回退时切回该入口，原有资源继续留在原路径。
