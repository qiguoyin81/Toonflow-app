<template>
  <section class="seriesPanel" aria-label="剧集制作">
    <p v-if="loading" role="status">正在读取剧集项目…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="!loading && !project && missing" class="seriesEmpty">
      <el-empty description="还没有剧集项目" :imageSize="96">
        <el-button type="primary" :icon="IconPlus" :loading="busy" :disabled="seriesCreateDialogOpen" @click="promptNewSeriesProject()">新建剧集项目</el-button>
        <el-button :disabled="busy || seriesCreateDialogOpen" @click="promptNewSeriesProject(true)">新建视频剧集</el-button>
      </el-empty>
    </div>
    <template v-if="project">
      <div class="seriesHeader">
        <el-select :modelValue="activeSeriesPath" class="projectSelect" aria-label="切换剧集项目" :disabled="busy || autoRunning || loading" @visible-change="projectSelectorOpen = $event" @update:modelValue="openSeriesProject">
          <el-option v-for="item in seriesProjects" :key="item.path" :value="item.path" :label="item.title" />
        </el-select>
        <el-button text :disabled="busy || autoRunning || loading" aria-label="新建剧集项目" @click="promptNewSeriesProject()">＋</el-button>
        <el-button text :disabled="busy || autoRunning || loading" @click="promptNewSeriesProject(true)">新建视频剧集</el-button>
        <el-button text :icon="IconTrash" :disabled="busy || autoRunning || loading" aria-label="删除剧集项目" title="删除剧集项目" @click="deleteSeriesProject" />
        <div class="headerDivider"></div>
        <label class="episodeSelector">
          <el-select :modelValue="selectedId" placeholder="选择分集" :disabled="busy || autoRunning" aria-label="选择分集" @visible-change="episodeSelectorOpen = $event" @update:modelValue="selectEpisode">
            <el-option v-for="episode in orderedEpisodes" :key="episode.id" :value="episode.id" :label="episode.title" />
          </el-select>
        </label>
        <el-button :disabled="busy" aria-label="新建一集" @click="addEmptyEpisode">＋</el-button>
        <el-button v-if="autoRunning" :disabled="autoStop" @click="stopAutoProduction">停止自动做剧</el-button>
        <el-button v-if="!project.sourceVideoMode" class="syncButton" :disabled="busy || !project?.episodes.some(episode => episode.confirmed)" @click="syncAllEpisodeCanvases()">一键同步画布</el-button>
      </div>
      <div v-if="autoRunning" class="videoEditorActions">
        <p role="status">{{ autoProgress }}<template v-if="autoVideoProgress"> · {{ autoVideoProgress }}</template></p>
        <label v-if="autoGenerateVideos">视频并发 <el-input-number v-model="autoVideoConcurrency" aria-label="自动做剧运行中视频并发" size="small" controls-position="right" :min="1" :max="maxVideoConcurrency" :precision="0" :disabled="autoStop" /></label>
      </div>
      <div v-if="allVideosRunning" class="videoEditorActions">
        <p role="status">{{ progress }}</p>
        <label>视频并发 <el-input-number v-model="allVideoConcurrency" aria-label="全剧视频运行中并发数" size="small" controls-position="right" :min="1" :max="maxVideoConcurrency" :precision="0" :disabled="batchStop" /></label>
        <el-button type="danger" plain :disabled="batchStop" @click="cancelVideoBatch">停止全剧视频排队</el-button>
      </div>
      <div class="seriesSteps" role="tablist" aria-label="剧集制作阶段">
        <button v-for="(step, index) in seriesSteps" :key="step.value" type="button" role="tab" :aria-selected="seriesStage === step.value" :disabled="busy || index > stageOrder.indexOf(unlockedStage)" :class="{ active: seriesStage === step.value, completed: seriesStage !== step.value && (index < stageOrder.indexOf(unlockedStage) || step.value === 'video' && selectedEpisode?.completed) }" @click="seriesStage = step.value"><span class="stepNumber">{{ seriesStage !== step.value && (index < stageOrder.indexOf(unlockedStage) || step.value === 'video' && selectedEpisode?.completed) ? '✓' : index + 1 }}</span><span class="stepText"><strong>{{ project.sourceVideoMode && step.value === "script" ? "本集原片" : step.label }}</strong><small>当前集</small></span></button>
      </div>

      <div v-if="!project.sourceVideoMode" v-show="seriesStage === 'script'" class="scriptWorkspace">
        <div class="scriptModeBar">
          <el-radio-group :modelValue="scriptMode" :disabled="busy || scriptModeLocked" aria-label="剧本方案" @update:modelValue="changeScriptMode">
            <el-radio-button label="single">逐集上传</el-radio-button><el-radio-button label="full">整本上传</el-radio-button>
          </el-radio-group>
          <span>{{ scriptModeLocked ? '剧本方案已锁定' : scriptMode === 'single' ? '一集一集上传剧本，做完一集后在顶部新建一集。' : '上传整本剧本，按「第 N 集」或「Episode N」标记自动分集。' }}</span>
        </div>
        <section class="scriptSection">
          <h3>{{ scriptMode === 'single' ? `第 ${selectedEpisode?.number ?? '?'} 集剧本` : '整本剧本' }}</h3>
          <div v-if="scriptMode === 'single' && !selectedEpisode" class="scriptUpload"><p>请先新建或选择一集。</p><el-button :disabled="busy" @click="addEmptyEpisode">新建一集</el-button></div>
          <template v-else>
            <div v-if="scriptHasText || scriptPasting" class="scriptMeta"><span>{{ sourceName || '粘贴的文本' }}</span><span>{{ scriptMode === 'single' ? episodeScript.length : sourceText.length }} 字</span><el-button text :disabled="busy" @click="clearScript">清空</el-button></div>
            <template v-if="scriptHasText || scriptPasting">
              <el-input v-if="scriptMode === 'single'" v-model="episodeScript" type="textarea" :rows="12" aria-label="剧本文本" :disabled="busy" @focusout="saveScriptOnBlur" />
              <el-input v-else v-model="sourceText" type="textarea" :rows="12" aria-label="剧本文本" :disabled="busy" @focusout="saveScriptOnBlur" />
            </template>
            <div v-else class="scriptUpload">
              <input ref="scriptFileInput" type="file" accept=".txt,.md,text/plain,text/markdown" class="scriptFileInput" :disabled="busy" aria-label="选择剧本文件" @change="readScriptFile" />
              <el-button :disabled="busy" @click="scriptFileInput?.click()">选择剧本文件（.txt / .md）</el-button>
              <el-button :disabled="busy" @click="scriptPasting = true">粘贴文本</el-button>
              <p>{{ scriptMode === 'single' ? '上传或粘贴本集的剧本文本。' : '上传或粘贴小说、剧本全文。' }}</p>
            </div>
          </template>
        </section>
        <section v-if="scriptMode === 'full'" class="episodeSection">
          <div class="episodeSectionHeader"><h3>分集大纲</h3><div><el-button :disabled="busy || !sourceText.trim()" @click="splitFullScript">自动分集</el-button><el-button :disabled="busy" @click="addEmptyEpisode">添加一集</el-button></div></div>
          <div v-for="episode in orderedEpisodes" :key="episode.id" class="episodeCard">
            <div class="episodeCardHead"><strong>第 {{ episode.number }} 集</strong><el-input :modelValue="episode.title" aria-label="集标题" placeholder="集标题" :disabled="busy" @change="saveFullEpisode(episode.id, { title: String($event) })" /><el-button text :icon="IconWand" :loading="optimizingEpisodeId === episode.id" :disabled="busy || !!project.episodesLocked || !episode.script.trim()" :title="project.episodesLocked ? '分集已确认，不能再优化' : 'AI 优化本集剧本'" :aria-label="`AI 优化第 ${episode.number} 集剧本`" @click="optimizeScript(episode.id)">优化</el-button><el-button text type="danger" :disabled="busy" @click="removeFullEpisode(episode.id)">删除本集</el-button></div>
            <el-input :modelValue="episode.summary ?? ''" type="textarea" :rows="2" aria-label="本集剧情梗概" placeholder="本集剧情梗概（来源章节、核心事件）" :disabled="busy" @change="saveFullEpisode(episode.id, { summary: String($event) })" />
            <el-input :modelValue="episode.script" type="textarea" :rows="4" aria-label="本集剧本正文" placeholder="本集剧本正文" :disabled="busy" @change="saveFullEpisode(episode.id, { script: String($event) })" />
            <span v-if="episode.scenes?.length" class="episodeScenes">{{ episode.scenes.length }} 个分场 · {{ episode.completed ? "已完成" : episode.shots?.length ? "视频生成" : episode.scenesConfirmed ? "资产设定" : "分场大纲" }}</span>
          </div>
          <p v-if="!orderedEpisodes.length" class="scriptHint">还没有分集。点击「自动分集」按剧本中的标记拆分，也可以手动添加。</p>
        </section>
        <div class="scriptConfirm">
          <el-button v-if="scriptMode === 'single'" data-script-optimize :icon="IconWand" :loading="optimizingScript && !optimizingEpisodeId" :disabled="busy || !episodeScript.trim() || !!selectedEpisode?.confirmed" :title="selectedEpisode?.confirmed ? '剧本已确认，不能再优化' : undefined" @click="optimizeScript()">AI 优化剧本</el-button>
          <el-button data-script-confirm type="primary" :disabled="busy || (scriptMode === 'single' ? !episodeScript.trim() : !sourceText.trim() || !orderedEpisodes.length)" @click="confirmScriptPage">{{ scriptMode === 'single' ? '确认剧本，进入分场 →' : '确认分集，制作第 1 集 →' }}</el-button>
        </div>
      </div>
      <div v-if="selectedEpisode" class="draft episodeDraft">
        <div v-show="seriesStage === 'outline'" class="outlineWorkspace">
          <div class="outlineToolbar">
            <el-select v-model="modelKey" class="outlineModel" aria-label="分场模型" placeholder="AI 模型" filterable :disabled="busy">
              <el-option v-for="model in modelChoices" :key="model.value" :label="model.label" :value="model.value" />
            </el-select>
            <el-button type="primary" :loading="progress === sceneGenerationProgress" :disabled="busy || !model || (!!selectedEpisode.sourceVideo && !outlineReady)" @click="selectedEpisode.sourceVideo ? generateVideoOutline() : generateScenes()">{{ modelChoices.length ? 'AI 生成分场' : '未配置语言模型' }}</el-button>
            <el-button v-if="!autoRunning" :disabled="busy || !!autoProductionBlockedReason" :title="autoProductionBlockedReason || (busy ? '当前有任务正在处理' : undefined)" @click="openAutoProductionDialog">自动做剧</el-button>
            <el-button v-if="autoRunning" :disabled="autoStop" @click="stopAutoProduction">停止自动做剧</el-button>
            <el-button :disabled="busy || project.sourceVideoMode" :title="project.sourceVideoMode ? '请在视频生成页选择镜头制作' : undefined" @click="openAllVideosDialog">生成全部剧集视频</el-button>
            <el-button :disabled="busy || !outlineReady" @click="addScene">＋ 添加分场</el-button>
            <el-button v-if="batchRunning && !allVideosRunning" @click="cancelVideoBatch">取消生成</el-button>
            <span class="outlineHint" aria-live="polite">{{ chatgptModelNotice || "AI 生成本集分场，生成后可手动调整。" }}<template v-if="autoProductionBlockedReason"> {{ autoProductionBlockedReason }}。</template></span>
          </div>
          <p v-if="autoRunning" role="status">{{ autoProgress }}</p>
          <div class="outlineContent">
            <div class="sceneLayout">
              <div class="sceneListColumn">
                <h4>分场列表</h4>
                <div class="sceneList" aria-label="分场列表">
                  <button v-for="(scene, index) in scenes" :key="scene.id" type="button" :class="{ active: selectedSceneId === scene.id }" @click="selectedSceneId = scene.id">
                    <strong>场 {{ index + 1 }} · {{ scene.title || '未命名' }}</strong>
                    <span>{{ scene.characters.length ? scene.characters.join('、') : '未填写出场人物' }}</span>
                    <span>{{ scene.script ? `正文 ${scene.script.length} 字` : '无正文' }}</span>
                  </button>
                </div>
                <p v-if="!scenes.length" class="outlineEmpty">把本集剧情拆成若干场；确认资产后将在视频生成阶段生成分镜板。</p>
              </div>
              <div v-if="!scenes.length" class="outlineEditorEmpty">选择或添加一个分场</div>
              <div v-for="(scene, index) in scenes" v-show="selectedSceneId === scene.id" :key="scene.id" class="sceneEditor">
                <div class="sceneFields">
                  <label>场景标题 <el-input v-model="scene.title" @input="scheduleSceneSave" placeholder="例如：山林·漫天飞雪·日·外" aria-label="场景标题" :disabled="busy"><template #prepend>场 {{ index + 1 }}</template></el-input></label>
                  <label>出场人物 <el-input :model-value="scene.characters.join('、')" placeholder="出场人物，顿号分隔" aria-label="出场人物" :disabled="busy" @change="setSceneCharacters(scene, String($event))" /></label>
                  <el-button text type="danger" :icon="IconTrash" :disabled="busy" aria-label="删除本分场" @click="removeScene(index)" />
                </div>
                <label>本场剧本正文 <el-input v-model="scene.script" @input="scheduleSceneSave" type="textarea" :rows="14" resize="vertical" placeholder="本场对应的剧本内容" aria-label="本场剧本正文" :disabled="busy" /></label>
                <label>剧情概要 <el-input v-model="scene.summary" @input="scheduleSceneSave" type="textarea" :rows="2" resize="none" placeholder="一句话概要" aria-label="剧情概要" :disabled="busy" /></label>
                <template v-if="reaVideoEpisode && scene.sourceShot !== undefined">
                  <label>原片对白 <el-input v-model="scene.dialogue" @input="scheduleSceneSave" type="textarea" :rows="3" placeholder="每行填写「人物：台词」，保留原语言" aria-label="原片对白" :disabled="busy" /></label>
                  <videoPreview v-if="selectedSceneId === scene.id && originalAudioRange && selectedEpisode.sourceVideo?.hasAudio !== false && workspace.project" :directory="workspace.project.directory"
                    :path="selectedEpisode.sourceVideo!.path" mimeType="video/mp4" name="原片声音" :range="originalAudioRange" :audioOnly="true" :showDownload="false" />
                </template>

              </div>
            </div>
            <div class="outlineFooter">
              <span>分场正文可直接编辑；确认后自动提取资产，已有同名资产复用。</span>
              <div>
                <el-button :disabled="busy" @click="saveScenes(false)">保存草稿</el-button>
                <el-button type="primary" :loading="extractingAssets" :disabled="busy || !scenes.length" @click="confirmScenes">{{ extractingAssets ? '资产提取中…' : selectedEpisode.scenesConfirmed ? '重新确认大纲，提取资产 →' : '确认大纲，提取资产 →' }}</el-button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="!legacySourceProduction || seriesStage === 'video'" v-show="seriesStage === 'video'">
        <div class="videoSettings">
          <label class="optimizationModelSelect">优化模型 <el-select size="small" :model-value="optimizationModel?.value" @update:model-value="saveOptimizationModel" placeholder="选择语言模型" aria-label="优化模型" filterable :disabled="busy"><el-option v-for="item in modelChoices" :key="item.value" :label="item.label" :value="item.value" /></el-select></label>
          <label class="videoModelSelect">视频模型 <el-select size="small" v-model="videoSettings.model" placeholder="选择视频模型" aria-label="视频模型" filterable :disabled="busy" @change="queueVideoConfigSave"><el-option v-for="item in videoPageModels" :key="getNodeModelKey(item)" :label="videoModelLabel(item)" :value="getNodeModelKey(item)" /></el-select></label>
          <label>分辨率 <el-select size="small" v-model="videoSettings.resolution" placeholder="选择分辨率" aria-label="分辨率" :disabled="busy || !videoResolutions.length" @change="queueVideoConfigSave"><el-option v-for="resolution in videoResolutions" :key="resolution" :value="resolution" :label="resolution" /></el-select></label>
          <label class="ratioSelect">画面比例 <el-select size="small" v-model="videoSettings.ratio" placeholder="请选择" aria-label="画面比例" :disabled="busy || !videoRatios.length" @change="queueVideoConfigSave"><el-option v-for="ratio in videoRatios" :key="ratio" :value="ratio" :label="ratio" /></el-select></label>
          <label>并发数 <el-input-number size="small" aria-label="并发数" controls-position="right" :modelValue="legacySourceProduction ? 1 : batchConcurrency" :min="1" :max="maxVideoConcurrency" :precision="0" :disabled="legacySourceProduction || (busy && !batchRunning)" @update:modelValue="batchConcurrency = $event ?? 1" @change="queueVideoConfigSave" /></label>
          <el-button size="small" :loading="optimizingPrompts" :disabled="busy || !optimizationModel || skipBoardOptimization || (legacySourceProduction ? !sourceOptimizationBoards.length : !shots.length)" :title="skipBoardOptimization ? skipOptimizationTitle : legacySourceProduction && !sourceOptimizationBoards.length ? '当前没有可优化的原片分镜' : undefined" @click="optimizeVideoPrompts()"><IconWand :size="15" /> 全部优化</el-button>
        </div>
        <div class="batchToolbar videoBatch">
          <el-button size="small" :disabled="busy || !shots.length" @click="pullCanvasPrompts()"><IconDownload :size="15" /> 提取画布提示词</el-button>
          <el-button size="small" :loading="downloadingEpisodeVideos" :disabled="busy || !episodeVideoCount" @click="downloadEpisodeVideos"><IconDownload :size="15" /> 下载本集视频（{{ episodeVideoCount }}）</el-button>
          <el-checkbox :model-value="videoPageShots.length > 0 && videoPageSelection.length === videoPageShots.length" :indeterminate="videoPageSelection.length > 0 && videoPageSelection.length !== videoPageShots.length" :disabled="busy || !videoPageShots.length" @update:model-value="selectAllVideoBoards($event === true)">全选（{{ videoPageSelection.length }}）</el-checkbox>
          <span :title="selectedVideoBatch?.skipped.join('；')">
            <el-button type="primary" :loading="batchRunning" :disabled="busy || (!legacySourceProduction && !videoModel) || !videoPagePendingCount" @click="legacySourceProduction ? sourceVideoControls?.generateBatch() : generateSelectedVideos()">{{ batchRunning ? '生成中…' : `批量生成（${videoPagePendingCount}）` }}</el-button>
          </span>
          <el-button v-if="batchRunning && !allVideosRunning" type="danger" plain :disabled="batchCancelling" @click="cancelVideoBatch">{{ batchCancelling ? '正在取消' : '取消生成' }}</el-button>
          <el-button :disabled="legacySourceProduction || busy || !selectedShotIds.length" @click="resetSelectedPrompts"><IconWand :size="16" /> 重新生成提示词</el-button>
          <el-button type="danger" plain :disabled="legacySourceProduction || busy || !selectedShotIds.length" @click="deleteSelectedShots"><IconTrash :size="16" /> 批量删除</el-button>

          <span>按分镜板逐板生成视频，失败的板可单独重试。</span>
        </div>
        <p v-if="!legacySourceProduction && shots.length && !optimizationModel" class="videoEmpty">请在模型设置中连接 ChatGPT，或选择已配置的语言模型后再优化提示词。</p>
        <p v-if="optimizingPrompts" role="status">{{ progress }}</p>
        <p v-if="!videoPageShots.length" class="videoEmpty" role="status">{{ legacySourceProduction ? "请先在分场大纲生成并确认分场。" : busy && progress === "AI 正在生成分镜草稿…" ? "正在生成分镜板…" : "生成或添加分镜板后，可在这里逐板制作视频。" }}</p>
        <div v-if="!legacySourceProduction && !shots.length && !(busy && progress === 'AI 正在生成分镜草稿…')" class="videoHeading">
          <div class="videoHeadingActions"><el-button :disabled="busy || !selectedEpisode.confirmed || !selectedEpisode.scenesConfirmed" @click="generateStoryboard()">{{ project.sourceVideoMode ? "AI 生成分镜草稿" : "生成分镜板" }}</el-button><el-button :disabled="busy || !selectedEpisode.scenesConfirmed" @click="addShot">＋ 添加分镜板</el-button><el-button v-if="selectedEpisode.shotHistory?.length" size="small" @click="shotHistoryVisible = true">历史分镜（{{ selectedEpisode.shotHistory.length }} 个版本）</el-button></div>
        </div>
        <p v-if="legacySourceProduction && videoPageShots.length && sourceVideoControls && !sourceVideoControls.hasReferences" class="videoEmpty">可在「编辑分镜」中选择人物资产作为参考图。</p>
        <p v-if="legacySourceProduction && sourceVideoControls?.progress" role="status">{{ sourceVideoControls.progress }}</p>
        <p v-if="legacySourceProduction && sourceVideoControls?.error" role="alert">{{ sourceVideoControls.error }}</p>
        <div v-if="!legacySourceProduction && (shotDraftDirty || (shots.length && !selectedEpisode.shotsConfirmed))" class="videoEditorActions shotReviewActions">
          <span v-if="shotDraftDirty">分镜有未保存的修改</span>
          <el-button v-if="shotDraftDirty" size="small" :disabled="busy" @click="saveShots(false)">保存草稿</el-button>
          <el-button v-if="shots.length" size="small" type="primary" :disabled="busy" @click="saveShots(true)">{{ shotDraftDirty ? '保存并确认本集分镜' : '确认本集分镜' }}</el-button>
        </div>
        <div class="videoShotList">
          <article v-for="({ shot, status, preview }, index) in videoCards" :key="shot.id" class="videoShot" :class="{ selected: videoPageSelection.includes(shot.id) }">
            <div class="videoShotRow" :class="{ hasVideo: !!preview }">
              <el-checkbox :model-value="videoPageSelection.includes(shot.id)" :disabled="busy || !!sourceVideoBoardMap.get(shot.id)?.source.taskId" :aria-label="`选择第 ${index + 1} 板`" @update:model-value="selectVideoBoard(shot.id, $event === true)" />
              <div class="videoShotSummary"><strong :title="shot.boardTitle">板 {{ index + 1 }} · {{ legacySourceProduction ? shot.duration : Math.max(1, Math.round(shot.duration)) }}s{{ shot.videoPrompt || sourceVideoBoardMap.get(shot.id)?.source.optimizedPrompt ? " · 已优化" : "" }}</strong><p>{{ shot.videoPrompt ? canvasPrompt(shot) : shot.description || '尚未填写画面和动作' }}</p></div>
              <small v-if="shot.reviewIssues?.length" class="videoShotFailure" :title="shot.reviewIssues.join('；')">待复核</small>
              <small v-if="promptOutdated(shot, project.assets ?? [])" class="videoShotFailure" title="分镜修改后视频提示词未更新，请重新优化或重置提示词">提示词未更新</small>
              <div class="videoShotActions">
                <el-button size="small" title="编辑视频提示词" :disabled="busy" @click="openPromptDrawer(shot.id)"><IconEdit :size="15" /> 提示词</el-button>
                <el-button size="small" title="从画布视频节点提取提示词" :loading="pullingBoardPrompts" :disabled="busy || !shot.canvas" @click="pullCanvasPrompts(shot.id)"><IconDownload :size="15" /> 提取</el-button>
                <el-button size="small" :title="skipBoardOptimization ? skipOptimizationTitle : 'AI 优化提示词'" :loading="optimizingBoardId === shot.id" :disabled="busy || !optimizationModel || skipBoardOptimization || (legacySourceProduction && !canOptimizeSourceBoard(shot.id))" :aria-label="`优化第 ${index + 1} 板提示词`" @click="optimizeVideoPrompts(shot.id)"><IconWand :size="15" /> 优化</el-button>
                <el-button v-if="boardViews.get(shot.id)?.shots.length" size="small" :type="boardViews.get(shot.id)?.storyboard === 'outdated' ? 'warning' : undefined" :aria-label="`第 ${index + 1} 板分镜图`" @click="openStoryboardImages(shot.id)">{{ { none: "分镜图", ready: "查看分镜图", outdated: "查看分镜图 · 未更新" }[boardViews.get(shot.id)!.storyboard] }}</el-button>
                <div class="videoShotStatus">
                  <span class="videoStatus" :class="status.tone">{{ status.label }}</span>
                  <small v-if="status.error" class="videoShotFailure" :title="status.error">{{ status.error }}</small>
                </div>
                <template v-if="legacySourceProduction">
                  <el-button v-if="sourceVideoBoardMap.get(shot.id)?.source.taskId" size="small" :disabled="busy" @click="sourceVideoControls?.recover(sourceVideoBoardMap.get(shot.id)!.index)">检查或恢复任务</el-button>
                  <el-button v-else-if="!preview" size="small" :disabled="busy || !sourceVideoControls?.canGenerate(sourceVideoBoardMap.get(shot.id)!.index)" @click="sourceVideoControls?.generate(sourceVideoBoardMap.get(shot.id)!.index)">生成</el-button>
                </template>
                <template v-else>
                  <el-button v-if="status.kind === 'running' && shot.videoTask" size="small" type="danger" plain :disabled="(batchRunning && (allVideosRunning ? batchStop : batchCancelling)) || cancellingVideoTasks.has(shot.videoTask.taskId)" @click="cancelActiveVideo(shot.videoTask.taskId)">{{ (batchRunning && (allVideosRunning ? batchStop : batchCancelling)) || cancellingVideoTasks.has(shot.videoTask.taskId) ? '正在取消' : '取消生成' }}</el-button>
                  <el-button v-else-if="status.kind === 'check'" size="small" :disabled="busy" @click="checkShotTask(shot.id)">检查或恢复任务</el-button>
                  <el-button v-else-if="status.kind === 'idle' || (status.kind === 'failed' && !preview)" size="small" :disabled="busy || !videoModel || shotDraftDirty" @click="generateShotVideo(shot.id)">{{ status.kind === 'failed' ? '重试' : '生成' }}</el-button>
                </template>
              </div>
              <div v-if="preview" class="videoShotPreview"><videoPreview :directory="workspace.project!.directory" :path="preview.path" :mime-type="preview.mimeType" :name="`第${selectedEpisode.number}集-镜头${index + 1}.mp4`" preload="none" :show-download="false" /></div>
            </div>
            <template v-for="view in [boardViews.get(shot.id)]" :key="shot.id">
              <div v-if="view" class="boardVisual">
                <div v-if="view.cast.length" class="boardCast">
                  <div v-for="item in view.cast" :key="item.key" class="boardCastItem" :class="{ blocked: item.blocked }">
                    <assetImage v-if="item.image" class="boardCastImage" :class="item.kind" :directory="workspace.project!.directory" :path="item.image.path" :mimeType="item.image.mimeType" :label="item.name" />
                    <span v-else class="boardCastPlaceholder" :class="item.kind" />
                    <div><strong>{{ item.name }}</strong><small v-if="item.note">{{ item.note }}</small></div>
                  </div>
                </div>
                <div v-if="view.shots.length" class="boardTimeline">
                  <div v-for="item in view.shots" :key="item.label" class="boardShot" :class="{ longShot: item.seconds > 5 }" :style="{ flex: item.seconds }">
                    <div class="boardShotHeader"><strong>{{ item.label }}</strong><span>{{ item.seconds }}s</span></div>
                    <div v-if="item.size || item.moves.length" class="boardShotTags"><span v-if="item.size" class="shotSize">{{ item.size }}</span><span v-for="move in item.moves" :key="move" class="shotMove">{{ move }}</span></div>
                    <p>{{ item.summary }}</p>
                    <p v-for="line in item.lines" :key="line" class="boardShotLine">{{ line }}</p>
                  </div>
                </div>
                <div v-if="view.shots.length" class="boardScale"><span v-for="item in view.shots" :key="item.label" :style="{ flex: item.seconds }">{{ item.start }}s</span><span>{{ shot.duration }}s</span></div>
                <p v-if="view.unplaced.length" class="boardUnplaced">{{ view.unplaced.join("　") }}</p>
                <p v-if="view.hints.length" class="boardHints">提示：{{ view.hints.join("；") }}</p>
              </div>
            </template>
            <div v-if="!legacySourceProduction" :id="`seriesVideoEditor-${shot.id}`" v-show="expandedShotId === shot.id" class="videoShotEditor">
              <div class="videoShotEditorHeader"><strong>编辑分镜</strong><el-button text size="small" @click="expandedShotId = ''">收起</el-button></div>
              <div v-if="shot.reviewIssues?.length" class="videoEditorActions"><span>保存前核对发现的问题：{{ shot.reviewIssues.join('；') }}</span><el-button size="small" :disabled="busy" @click="shot.reviewIssues = undefined">标记已复核</el-button></div>
              <label>场景 <el-input v-model="shot.scene" placeholder="场景" aria-label="场景" :disabled="busy" /></label>
              <label>画面和动作 <el-input v-model="shot.description" type="textarea" :rows="3" placeholder="画面和动作" aria-label="画面和动作" :disabled="busy" /></label>
              <label>对白或声音 <el-input v-model="shot.dialogue" type="textarea" :rows="2" placeholder="对白或声音" aria-label="对白或声音" :disabled="busy" /></label>
              <label>视频提示词 <el-input :model-value="shot.videoPrompt ? canvasPrompt(shot) : ''" @update:model-value="Object.assign(shot, savedPrompt(shot, $event))" type="textarea" :rows="3" placeholder="留空时使用分镜内容" aria-label="视频提示词" :disabled="busy" /></label>
              <label>预计秒数 <el-input-number v-model="shot.duration" :min="0.1" :max="300" :disabled="busy" /></label>
              <div v-if="shot.assetRefs?.some(ref => !ref.imageId)" class="assetActions">
                <el-button v-for="ref in shot.assetRefs.filter(ref => !ref.imageId)" :key="ref.assetId" size="small" :disabled="busy" @click="openAssetDetails(ref.assetId)">{{ project.assets?.find(asset => asset.id === ref.assetId)?.name }} · 补生成参考图</el-button>
              </div>
              <label>关联共享资产 <el-select :model-value="(shot.assetRefs ?? []).map(ref => ref.assetId)" multiple placeholder="关联共享资产" aria-label="分镜关联资产" :disabled="busy" @update:model-value="setShotAssets(shot, $event)"><el-option v-for="asset in project.assets ?? []" :key="asset.id" :label="asset.name" :value="asset.id" /></el-select></label>
              <label v-for="ref in shot.assetRefs ?? []" :key="ref.assetId">{{ project.assets?.find(asset => asset.id === ref.assetId)?.name ?? '未知资产' }}参考图
                <el-select :model-value="ref.derivative ?? ''" placeholder="原资产采用图" :aria-label="`${project.assets?.find(asset => asset.id === ref.assetId)?.name ?? '资产'}参考图`" :disabled="busy" @update:model-value="setShotDerivative(shot, ref.assetId, $event)">
                  <el-option label="原资产采用图" value="" />
                  <el-option v-for="name in project.assets?.find(asset => asset.id === ref.assetId)?.derivatives ?? []" :key="name" :label="`${name}${project.assets?.find(asset => asset.id === ref.assetId)?.derivativeImages?.find(item => item.name === name)?.selectedImageId ? '' : '（未采用图片）'}`" :value="name" />
                </el-select>
                <el-button v-if="ref.needsReview" :disabled="busy" @click="setShotDerivative(shot, ref.assetId, '')">确认使用原资产图</el-button>
                <span v-if="!ref.imageId" class="assetEpisode">{{ ref.needsReview ? 'AI 无法确定参考状态，请手动选择原图或衍生图。' : ref.derivative ? '该衍生项尚未采用图片，请先到资产设定生成并采用。' : '该资产尚未采用图片。' }}</span>
              </label>
              <details v-if="videoModel?.mode?.some(mode => ['startEndRequired', 'startFrameOptional', 'endFrameOptional'].includes(String(mode)))">
                <summary>高级选项：首尾帧</summary>
                <el-checkbox :model-value="!!frameSettings[shot.id]" :disabled="busy" @update:model-value="setFrameMode(shot.id, $event === true)">为本板指定首尾帧</el-checkbox>
                <template v-if="frameSettings[shot.id]">
                  <label>首帧 <el-select v-model="frameSettings[shot.id]!.first" placeholder="选择首帧资产" :disabled="busy"><el-option v-for="ref in shot.assetRefs ?? []" :key="ref.assetId" :label="project.assets?.find(asset => asset.id === ref.assetId)?.name ?? ref.assetId" :value="ref.assetId" /></el-select></label>
                  <label>尾帧 <el-select v-model="frameSettings[shot.id]!.last" placeholder="选择尾帧资产" :disabled="busy"><el-option v-for="ref in shot.assetRefs ?? []" :key="ref.assetId" :label="project.assets?.find(asset => asset.id === ref.assetId)?.name ?? ref.assetId" :value="ref.assetId" /></el-select></label>
                </template>
              </details>
              <div class="videoEditorActions"><el-button v-if="selectedEpisode.shotHistory?.length" size="small" @click="shotHistoryVisible = true">历史分镜（{{ selectedEpisode.shotHistory.length }} 个版本）</el-button><el-button v-if="shot.videos?.length" :disabled="busy || !videoModel || shotDraftDirty || shot.videoTask?.state === 'pending'" @click="generateShotVideo(shot.id)">重新生成视频</el-button><el-button v-if="shot.assetRefs?.length" :disabled="busy" @click="refreshShotAssetImages(shot)">按当前采用图片更新引用</el-button><el-button :disabled="busy || shotDraftDirty || shot.videoTask?.state === 'pending'" :title="shotDraftDirty ? '请先保存当前分镜修改' : undefined" @click="openBoardRewrite(shot.id)">AI 重写本板</el-button><el-button :disabled="busy || index === 0" @click="moveShot(index, -1)">上移</el-button><el-button :disabled="busy || index === shots.length - 1" @click="moveShot(index, 1)">下移</el-button><el-button :disabled="busy" @click="shots.splice(index, 1)">删除本板</el-button><label>导入视频候选 <input type="file" accept="video/mp4,video/webm,video/quicktime" :disabled="busy || !selectedEpisode.shotsConfirmed" @change="uploadShotVideo(shot.id, $event)" /></label></div>
              <template v-if="shot.videoTask?.state === 'pending' && !activeVideoTasks.has(shot.videoTask.taskId)"><span>视频任务待核查：{{ shot.videoTask.taskId }}</span><div><el-button :disabled="busy" @click="checkShotTask(shot.id)">检查或恢复任务</el-button><el-button :disabled="busy" @click="cancelShotTask(shot.id)">放弃任务</el-button></div></template>
              <span v-else-if="shot.videoTask">视频任务：{{ shot.videoTask.state }}{{ shot.videoTask.message ? ` · ${shot.videoTask.message}` : '' }}</span>
              <div v-if="expandedShotId === shot.id" class="videoCandidates"><videoPreview v-for="video in shot.videos ?? []" :key="video.id" :directory="workspace.project!.directory" :path="video.path" :mime-type="video.mimeType" :name="`第${selectedEpisode.number}集-镜头${index + 1}.mp4`"><el-button :disabled="busy || (currentShotVideo(shot)?.id === video.id && !shot.videoNeedsReview)" @click="chooseShotVideo(shot.id, video.id)">{{ currentShotVideo(shot)?.id === video.id ? shot.videoNeedsReview ? '待复核，确认继续采用' : '已采用' : '采用视频' }}</el-button></videoPreview></div>
            </div>
          </article>
        </div>

        <el-drawer v-model="promptDrawerVisible" :title="`板 ${promptDrawerIndex + 1} · 视频提示词`" size="min(520px, 100%)" class="videoPromptDrawer" destroy-on-close>
          <p>{{ legacySourceProduction ? "这里保存的原文用于本板视频生成。" : "可编辑原文；中文译文仅供查看，视频生成和画布使用原文。" }}</p>
          <div class="videoEditorActions"><el-button size="small" :type="promptLanguage === 'original' ? 'primary' : 'default'" :disabled="busy" @click="promptLanguage = 'original'">原文</el-button><el-button size="small" :type="promptLanguage === 'chinese' ? 'primary' : 'default'" :loading="translatingPrompt" :disabled="busy || !optimizationModel || !promptDraft.trim()" @click="showChinesePrompt">中文译文</el-button></div>
          <el-input v-if="promptLanguage === 'original'" v-model="promptDraft" type="textarea" :rows="18" resize="none" aria-label="视频提示词原文" :disabled="busy" />
          <el-input v-else :model-value="promptChinese" type="textarea" :rows="18" resize="none" aria-label="视频提示词中文译文" readonly />
          <div class="videoEditorActions promptDrawerActions"><el-button size="small" :disabled="busy || !promptDrawerShot" @click="openPromptBoardEditor">编辑分镜</el-button><el-button size="small" :disabled="legacySourceProduction || busy || !promptDrawerShot" @click="restorePromptTemplate">恢复模板</el-button><el-button size="small" type="primary" :loading="optimizingBoardId === promptDrawerId" :disabled="busy || !optimizationModel || !promptDrawerShot || (legacySourceProduction && !canOptimizeSourceBoard(promptDrawerId))" @click="optimizeDrawerPrompt"><IconWand :size="15" /> AI 优化</el-button><el-button size="small" type="primary" plain :disabled="busy || !promptDrawerShot" @click="saveDrawerPrompt">保存</el-button></div>
        </el-drawer>
        <div class="episodeVideoFooter">
          <el-button type="primary" :disabled="busy || !canCompleteEpisode" @click="completeEpisode">{{ legacySourceProduction ? (selectedEpisode.completed ? '本集已完成' : '完成本集制作') : '完成本集制作 →' }}</el-button>
          <el-button :disabled="busy || (legacySourceProduction && !sourceVideoControls?.canExport)" @click="openEpisodeExport">导出本集成片…</el-button>
        </div>
        <videoPreview v-if="legacySourceProduction && selectedEpisode.sourceVideo?.exported" :directory="workspace.project!.directory" :path="selectedEpisode.sourceVideo.exported" mimeType="video/mp4" :name="selectedEpisode.title + '.mp4'" />
        <el-dialog v-model="exportDialogVisible" title="导出本集成片" width="min(480px, 92vw)" :showClose="!exporting" :closeOnClickModal="!exporting" :closeOnPressEscape="!exporting" destroyOnClose>
          <div class="episodeExportFields">
            <p>按分镜板顺序合成已采用且无需复核的视频；本次最多 128 段。画面保持比例，补黑边并保留原有声音。</p>
            <label>成片画幅 <el-select v-model="exportRatio" :disabled="busy"><el-option label="竖屏 9:16" value="9:16" /><el-option label="横屏 16:9" value="16:9" /></el-select></label>
            <p v-if="error" role="alert">{{ error }}</p>
            <p v-if="exporting && progress" role="status">{{ progress }}</p>
            <template v-if="!exporting && selectedEpisode.exportTask?.state === 'pending'"><p>上次导出结果尚未确认：{{ selectedEpisode.exportTask.path }}。请先检查文件；中断任务不会自动重试。</p><el-button :disabled="busy" @click="dismissExportTask">标记已中断</el-button></template>
            <p v-else-if="selectedEpisode.exportTask?.state === 'failed'">上次导出未完成：{{ selectedEpisode.exportTask.message }}</p>
            <div><videoPreview v-for="entry in selectedEpisode.exports ?? []" :key="entry.task.id" :directory="workspace.project!.directory" :path="entry.task.path" mime-type="video/mp4" :name="`第${selectedEpisode.number}集.mp4`"><span>{{ isCurrentExport(entry.task.clipIds) ? '当前选片成片' : '历史成片或待复核' }} · {{ entry.duration.toFixed(1) }} 秒</span></videoPreview></div>
          </div>
          <template #footer>
            <el-button v-if="exporting" @click="cancelExport">取消合成</el-button>
            <el-button v-else @click="exportDialogVisible = false">关闭</el-button>
            <el-button type="primary" :loading="exporting" :disabled="busy || selectedEpisode.exportTask?.state === 'pending'" @click="exportEpisode">合成并导出本集</el-button>
          </template>
        </el-dialog>
        <el-dialog v-model="shotHistoryVisible" title="历史分镜" width="min(640px, 92vw)" destroyOnClose>
          <div v-for="(history, historyIndex) in selectedEpisode.shotHistory" :key="historyIndex" class="draftItem">
            <strong>{{ history.savedAt }} · {{ history.confirmed ? '已确认' : '草稿' }}</strong>
            <p v-for="(shot, index) in history.shots" :key="shot.id">{{ index + 1 }}. {{ shot.scene }} · {{ shot.description }} · {{ shot.dialogue }} · {{ shot.duration }} 秒</p>
          </div>
        </el-dialog>
        </div>
      </div>
      <div v-show="seriesStage === 'assets'" class="assetWorkspace">
        <div class="assetToolbar">
          <el-radio-group v-model="assetFilter" :disabled="busy" aria-label="资产分类">
            <el-radio-button label="character">人物</el-radio-button><el-radio-button label="scene">场景</el-radio-button><el-radio-button label="prop">道具</el-radio-button>
          </el-radio-group>
          <span class="assetCounts">共 {{ filteredAssets.length }} 项 · 复用 {{ filteredAssets.filter(isReusedAsset).length }} · 已有图 {{ filteredAssets.filter(asset => asset.images.length).length }}</span>
          <div class="assetModels">
            <el-select v-model="imageSettings.model" aria-label="图片模型" placeholder="选择图片模型" :disabled="busy"><el-option v-for="item in imageModels" :key="getNodeModelKey(item)" :label="item.label" :value="getNodeModelKey(item)" /></el-select>
            <el-select v-if="imageSizes.length > 1" v-model="imageSettings.size" aria-label="图片分辨率" placeholder="分辨率" :disabled="busy"><el-option v-for="size in imageSizes" :key="size" :label="size" :value="size" /></el-select>
            <el-select v-if="imageRatios.length > 1" v-model="imageSettings.ratio" aria-label="图片比例" title="兜底比例：角色、场景、道具会按类型自动选用合适比例，模型没有对应比例时使用这里的比例" placeholder="画面比例" :disabled="busy"><el-option v-for="ratio in imageRatios" :key="ratio" :label="ratio" :value="ratio" /></el-select>
            <el-button type="primary" title="生成当前分类中缺图的资产" :loading="assetBatchRunning" :disabled="busy || !imageModel" @click="generateAssetBatch()">全部生成</el-button>
            <label>并发 <el-input-number v-model="assetBatchConcurrency" aria-label="生成并发数" controlsPosition="right" :min="1" :max="10" :precision="0" :disabled="busy" /></label>
            <el-button :icon="IconPlus" :disabled="busy || !selectedEpisode" @click="addManualAsset">新增</el-button>
          </div>
        </div>
        <div v-if="mediaError" class="assetActions" role="alert"><span>{{ mediaError }}</span><el-button :disabled="busy" @click="loadImageModels">重试</el-button></div>
        <p v-if="assetBatchRunning" role="status">{{ progress }}</p>
        <p v-if="!filteredAssets.length" class="assetEmpty">当前分类暂无资产。</p>
        <div class="assetGrid">
          <article v-for="asset in pagedAssets" :key="asset.id" class="assetCard" @click="openAssetDetails(asset.id)">
            <div class="assetCover">
              <assetImage v-if="currentAssetImage(asset)" :directory="workspace.project!.directory" :path="currentAssetImage(asset)!.path" :mimeType="currentAssetImage(asset)!.mimeType" :label="asset.name" />
              <span v-if="generatingAssetIds.has(asset.id) || generatingDerivative?.assetId === asset.id" class="assetCoverProgress" role="status">
                <el-icon class="is-loading" aria-hidden="true"><IconLoader2 /></el-icon>
                {{ generatingAssetIds.has(asset.id) ? '图片生成中…' : '衍生图生成中…' }}
              </span>
              <span v-else-if="!asset.images.length" class="assetPlaceholder">{{ assetImageStatus(asset) }}</span>
              <span v-if="asset.imageTask?.state === 'pending' && !generatingAssetIds.has(asset.id)" class="assetBadge assetDerivativePending">任务待核查 · 点击查看</span>
              <span v-if="isReusedAsset(asset)" class="assetBadge assetReuse">复用</span>
              <span v-if="asset.images.length" class="assetBadge">{{ asset.selectedImageId ? '已有图' : '待采用' }}</span>
              <span v-if="asset.imageTask?.state !== 'pending' && asset.derivatives?.some(name => !asset.derivativeImages?.some(item => item.name === name && item.selectedImageId))" class="assetBadge assetDerivativePending">衍生待生成</span>
              <button type="button" class="assetCoverTrigger" :aria-label="`查看${asset.name}资产详情`" @click.stop="openAssetDetails(asset.id)" />
            </div>
            <div class="assetCardBody">
              <el-input v-model="asset.name" aria-label="资产名称" placeholder="名称" :disabled="busy && !assetSaving" @click.stop @change="queueAssetSave(asset.id)" />
              <el-input v-model="asset.prompt" type="textarea" :rows="4" placeholder="生图提示词" aria-label="生图提示词" :disabled="busy && !assetSaving" @click.stop @change="queueAssetSave(asset.id)" />
              <div class="assetCardFooter">
                <span class="assetEpisode">出场：{{ (asset.episodeIds ?? []).map(id => project?.episodes.find(episode => episode.id === id)?.number).filter(Boolean).map(number => `第 ${number} 集`).join('、') || '未记录' }}</span>
                <div class="assetCardActions" @click.stop>
                  <el-button v-if="asset.kind === 'character' && asset.voice" text :icon="voicePreviewId === asset.id ? IconPlayerStop : IconVolume" :aria-label="`${voicePreviewId === asset.id ? '停止试听' : '试听'}${asset.name}音色`" :title="voicePreviewId === asset.id ? '停止试听' : '试听音色'" @click="toggleAssetVoicePreview(asset)" />
                  <label v-else-if="asset.kind === 'character'" class="assetIconUpload" :class="{ disabled: busy }" title="上传音色">
                    <IconMicrophone :size="17" aria-hidden="true" />
                    <input type="file" accept="audio/*" :disabled="busy" :aria-label="`上传${asset.name}音色`" @change="uploadAssetVoice(asset.id, $event)" />
                  </label>
                  <label class="assetIconUpload" :class="{ disabled: busy }" title="上传图片">
                    <IconUpload :size="17" aria-hidden="true" />
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" :disabled="busy" :aria-label="`上传${asset.name}图片`" @change="uploadAssetImage(asset.id, $event)" />
                  </label>
                  <el-button text type="danger" :icon="IconTrash" :disabled="busy" :aria-label="`删除${asset.name}资产`" title="删除资产" @click="deleteAsset(asset.id)" />
                </div>
              </div>
            </div>
          </article>
        </div>
        <el-pagination v-if="filteredAssets.length > 12" v-model:current-page="assetPage" v-model:page-size="assetPageSize" :page-sizes="[12, 24, 48]" :total="filteredAssets.length" layout="total, sizes, prev, pager, next" aria-label="资产分页" />
        <div class="assetFooter"><span>{{ legacySourceProduction ? '在视频生成页从人物资产中选择参考图。' : '确认后进入视频生成，将自动生成分镜板；未生成图的资产仍可在侧边栏补生成。' }}</span><el-button type="primary" :disabled="busy || !canContinueToVideo" @click="continueToVideo">完成资产设定，进入视频生成 →</el-button></div>
      </div>
      <el-drawer v-model="assetDetailsVisible" :title="detailAsset?.name || '资产详情'" size="min(720px, 90vw)" destroy-on-close>
        <template v-if="detailAsset">
          <div v-for="asset in [detailAsset]" :key="asset.id" class="assetDetail">
            <assetImage v-if="currentAssetImage(asset)" :directory="workspace.project!.directory" :path="currentAssetImage(asset)!.path" :mimeType="currentAssetImage(asset)!.mimeType" :label="asset.name" />
            <p v-if="generatingAssetIds.has(asset.id)" role="status">图片生成中…</p>
            <p v-else-if="!asset.images.length" class="assetEpisode">{{ assetImageStatus(asset) }}</p>
            <label>资产名称 <el-input v-model="asset.name" aria-label="详情资产名称" :disabled="busy && !assetSaving" @change="queueAssetSave(asset.id)" /></label>
            <label>生图提示词 <el-input v-model="asset.prompt" type="textarea" :rows="5" aria-label="详情生图提示词" :disabled="busy && !assetSaving" @change="queueAssetSave(asset.id)" /></label>
            <div class="assetModels assetDetailModels">
              <el-select v-model="imageSettings.model" aria-label="生图模型" placeholder="选择生图模型" filterable :disabled="busy"><el-option v-for="item in imageModels" :key="getNodeModelKey(item)" :label="item.label" :value="getNodeModelKey(item)" /></el-select>
              <el-select v-if="imageSizes.length > 1" v-model="imageSettings.size" aria-label="生图分辨率" placeholder="分辨率" :disabled="busy"><el-option v-for="size in imageSizes" :key="size" :label="size" :value="size" /></el-select>
              <el-select v-if="imageRatios.length > 1" v-model="imageSettings.ratio" aria-label="生图画面比例" title="兜底比例：角色、场景、道具会按类型自动选用合适比例，模型没有对应比例时使用这里的比例" placeholder="画面比例" :disabled="busy"><el-option v-for="ratio in imageRatios" :key="ratio" :label="ratio" :value="ratio" /></el-select>
            </div>
            <div class="assetActions">
              <el-button type="primary" :loading="generatingAssetIds.has(asset.id)" :disabled="busy || !imageModel || asset.imageTask?.state === 'pending'" @click="generateAssetImage(asset.id)">{{ generatingAssetIds.has(asset.id) ? '生成中…' : asset.images.length ? '重新生成' : '生成图片' }}</el-button>
              <label class="assetUpload">上传图片 <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" :disabled="busy" @change="uploadAssetImage(asset.id, $event)" /></label>
            </div>
            <template v-if="asset.imageTask?.state === 'pending' && !generatingAssetIds.has(asset.id)"><span>图片任务待核查：{{ asset.imageTask.taskId }}</span><div class="assetActions"><el-button :disabled="busy" @click="checkAssetTask(asset.id)">检查或恢复任务</el-button><el-button :disabled="busy" @click="cancelAssetTask(asset.id)">放弃任务</el-button></div></template>
            <span v-else-if="asset.imageTask && !generatingAssetIds.has(asset.id)" class="assetEpisode">图片任务：{{ asset.imageTask.state }}{{ asset.imageTask.message ? ` · ${asset.imageTask.message}` : '' }}</span>
            <details v-if="asset.images.length" class="assetVersions"><summary>图片候选与版本（{{ asset.images.length }}）</summary>
              <div class="assetVersionList"><assetImage v-for="image in asset.images" :key="image.id" :directory="workspace.project!.directory" :path="image.path" :mimeType="image.mimeType" :label="asset.name">
                <el-button :disabled="busy || asset.selectedImageId === image.id" @click="chooseAssetImage(asset.id, image.id)">{{ asset.selectedImageId === image.id ? '已采用' : '采用图片' }}</el-button>
              </assetImage></div>
            </details>
            <details v-if="asset.derivatives?.length" class="assetVersions"><summary>衍生项（{{ asset.derivatives.length }}）</summary>
              <div v-for="name in asset.derivatives" :key="name" class="derivativeItem">
                <strong>{{ name }}</strong>
                <el-input :modelValue="asset.derivativeNotes?.[name] ?? ''" type="textarea" :rows="2" :maxlength="500" placeholder="该状态相对基础设定的可见变化，例：左额缠白纱布、嘴角淤青" :aria-label="`${name}衍生描述`" :disabled="busy && !assetSaving" @update:modelValue="setDerivativeNote(asset, name, $event)" @change="queueAssetSave(asset.id)" />
                <template v-for="item in [asset.derivativeImages?.find(value => value.name === name)]" :key="name">
                  <assetImage v-if="item?.selectedImageId && item.images.find(image => image.id === item.selectedImageId)" :directory="workspace.project!.directory" :path="item.images.find(image => image.id === item.selectedImageId)!.path" :mimeType="item.images.find(image => image.id === item.selectedImageId)!.mimeType" :label="`${asset.name} · ${name}`" />
                  <span v-else class="assetEpisode">暂无已采用的衍生图片</span>
                  <span v-if="item?.imageTask && !isGeneratingDerivative(asset.id, name)" class="assetEpisode">图片任务：{{ item.imageTask.state === 'pending' ? '待核查' : item.imageTask.state }}{{ item.imageTask.message ? ` · ${item.imageTask.message}` : '' }}</span>
                  <div class="assetActions">
                    <el-button :loading="isGeneratingDerivative(asset.id, name)" :disabled="busy || !imageModel || item?.imageTask?.state === 'pending'" @click="generateDerivativeImage(asset.id, name)">{{ isGeneratingDerivative(asset.id, name) ? '生成中…' : '生成衍生图' }}</el-button>
                    <el-button v-if="item?.imageTask?.state === 'pending' && !isGeneratingDerivative(asset.id, name)" :disabled="busy" @click="checkDerivativeImage(asset.id, name)">检查任务</el-button>
                  </div>
                  <div v-if="item?.images.length" class="assetVersionList"><assetImage v-for="image in item.images" :key="image.id" :directory="workspace.project!.directory" :path="image.path" :mimeType="image.mimeType" :label="`${asset.name} · ${name}`"><el-button :disabled="busy || item.selectedImageId === image.id" @click="chooseDerivativeImage(asset.id, name, image.id)">{{ item.selectedImageId === image.id ? '已采用' : '采用图片' }}</el-button></assetImage></div>
                </template>
              </div>
            </details>
            <details class="assetVersions">
              <summary>更多资产设定</summary>
              <div class="assetDetail assetAdditionalDetails">
                <label v-if="asset.kind === 'character'">声音设定 <el-input v-model="asset.voiceDescription" type="textarea" :rows="2" :maxlength="500" placeholder="没有音色文件时按此描述发声，例：女，二十多岁，声音清亮偏冷，语速偏快" aria-label="声音设定" :disabled="busy && !assetSaving" @change="queueAssetSave(asset.id)" /></label>
                <label>资产描述（设定依据） <el-input v-model="asset.description" type="textarea" :rows="4" aria-label="资产描述" :disabled="busy && !assetSaving" @change="queueAssetSave(asset.id)" /></label>
                <span v-if="asset.aliases?.length" class="assetEpisode">别名：{{ asset.aliases.join('、') }}</span>
                <div v-if="asset.kind === 'character'" class="assetActions">
                  <span class="assetEpisode">人物音色</span>
                  <assetVoice v-if="asset.voice" :directory="workspace.project!.directory" :voice="asset.voice" :label="asset.name" />
                  <label v-if="!asset.voice" class="assetUpload">上传音色 <input type="file" accept="audio/*" :disabled="busy" :aria-label="`上传${asset.name}音色`" @change="uploadAssetVoice(asset.id, $event)" /></label>
                  <el-button v-if="asset.voice" :disabled="busy" @click="removeAssetVoice(asset.id)">移除音色</el-button>
                </div>
                <modelForm v-model="imageSettings.other" :rules="imageModel?.rules" :disabled="busy" />
                <div v-if="selectedEpisode?.shotsConfirmed"><el-button :disabled="busy" @click="syncAssetsToCanvas">同步资产到本集画布</el-button></div>
              </div>
            </details>
          </div>
        </template>
      </el-drawer>
      <sourceVideoPanel ref="sourceVideoControls"
        v-if="project.sourceVideoMode && selectedEpisode && workspace.project?.directory && (seriesStage === 'script' || (legacySourceProduction && seriesStage === 'video'))"
        :key="project.id + selectedEpisode.id"
        :directory="workspace.project.directory"
        :project="project"
        :episode="selectedEpisode"
        :stage="seriesStage"
        :model="videoModel && sourceVideoModel(videoModel) ? videoModel : undefined"
        :resolution="videoSettings.resolution"
        :ratio="videoSettings.ratio"
        :other="videoSettings.other"
        :parentBusy="busy"
        :commit="commitSourceVideo"
        @working="sourceWorking"
        @stage="seriesStage = $event"
      />
    </template>
    <el-dialog v-model="autoDialog" title="自动做剧" width="min(480px, 90vw)" :closeOnClickModal="false">
      <div class="allVideosFields">
        <p>从当前集开始按集序处理，跳过已有结果。单板视频失败后继续其余任务。</p>
        <div class="videoEditorActions"><span>视频风格</span><span>{{ autoVisualStyle || '未选择' }}</span><el-button size="small" @click="openStyleDialog">选择风格</el-button></div>
        <label>文本大模型 <el-select v-model="autoModelKey" placeholder="选择语言模型"><el-option v-for="item in modelChoices" :key="item.value" :label="item.label" :value="item.value" /></el-select></label>
        <label>生图模型 <el-select v-model="autoImageSettings.model" placeholder="选择图片模型"><el-option v-for="item in imageModels" :key="getNodeModelKey(item)" :value="getNodeModelKey(item)" :label="item.label" /></el-select></label>
        <label>备用生图模型 <el-select v-model="autoFallbackImageSettings.model" clearable placeholder="不使用备用模型"><el-option v-for="item in imageModels.filter(value => getNodeModelKey(value) !== autoImageSettings.model)" :key="getNodeModelKey(item)" :value="getNodeModelKey(item)" :label="item.label" /></el-select></label>
        <label title="角色、场景、道具会按类型自动选用合适比例；模型没有对应比例时使用这里的比例">资产图片兜底比例 <el-select v-if="autoImageRatios.length" v-model="autoImageSettings.ratio"><el-option v-for="ratio in autoImageRatios" :key="ratio" :label="ratio" :value="ratio" /></el-select><span v-else>跟随生图模型默认比例</span></label>
        <label>视频模型 <el-select v-model="autoVideoSettings.model" placeholder="选择视频模型"><el-option v-for="item in videoModelOptions" :key="getNodeModelKey(item)" :value="getNodeModelKey(item)" :label="videoModelLabel(item)" /></el-select></label>
        <label v-if="autoVideoResolutions.length">视频分辨率 <el-select v-model="autoVideoSettings.resolution"><el-option v-for="item in autoVideoResolutions" :key="item" :value="item" :label="item" /></el-select></label>
        <label v-if="autoVideoRatios.length">视频比例 <el-select v-model="autoVideoSettings.ratio"><el-option v-for="item in autoVideoRatios" :key="item" :value="item" :label="item" /></el-select></label>
        <el-radio-group v-model="autoGenerateVideos" aria-label="自动做剧生成范围">
          <el-radio :value="true">生成视频</el-radio><el-radio :value="false">仅生成提示词</el-radio>
        </el-radio-group>
        <label>视频并发 <el-input-number :key="autoGenerateVideos ? 'videos' : 'prompts'" v-model="autoVideoConcurrency" aria-label="自动做剧视频并发" controls-position="right" :min="1" :max="maxVideoConcurrency" :precision="0" :disabled="!autoGenerateVideos" /></label>
      </div>
      <template #footer><el-button @click="autoDialog = false">取消</el-button><el-button type="primary" @click="startAutoProduction">开始自动做剧</el-button></template>
    </el-dialog>
    <el-dialog v-model="storyboardImagesVisible" :title="`分镜图 · 板 ${storyboardImagesBoard}`" width="min(1100px, 95vw)" :closeOnClickModal="false">
        <div v-if="storyboardImagesView" class="storyboardImages">
          <p class="storyboardImagesNotice">线稿示意，仅用于查看构图与节奏，不代表成片效果。</p>
          <p v-if="storyboardImagesView.storyboard === 'outdated'" class="boardHints">分镜已修改，标「未更新」的格子可能与当前分镜不符。</p>
          <div class="storyboardImagesPanels">
            <div v-for="(item, panelIndex) in storyboardImagesView.shots" :key="item.label" class="storyboardImagesPanel" :style="{ flex: item.seconds }">
              <div class="storyboardImagesFrame">
                <button v-if="item.image" type="button" class="storyboardImagesZoom" :aria-label="`放大${item.label}分镜图`" @click="storyboardZoom = { path: item.image.path, mimeType: item.image.mimeType, label: `板 ${storyboardImagesBoard} · ${item.label}` }">
                  <assetImage class="storyboardImagesPicture" :directory="workspace.project!.directory" :path="item.image.path" :mimeType="item.image.mimeType" :label="item.label" />
                </button>
                <span v-else>{{ storyboardImagesGenerating === item.label ? "生成中…" : "未生成" }}</span>
              </div>
              <div class="boardShotHeader"><strong>{{ item.label }}</strong><span>{{ item.seconds }}s</span></div>
              <div v-if="item.size || item.moves.length" class="boardShotTags"><span v-if="item.size" class="shotSize">{{ item.size }}</span><span v-for="move in item.moves" :key="move" class="shotMove">{{ move }}</span></div>
              <p>{{ item.summary }}</p>
              <p v-for="line in item.lines" :key="line" class="boardShotLine">{{ line }}</p>
              <div class="storyboardImagesPanelActions">
                <small v-if="item.outdated" class="videoShotFailure">未更新</small>
                <el-button v-if="item.image" size="small" text :loading="storyboardImagesGenerating === item.label" :disabled="busy" @click="generateStoryboardImages([panelIndex])">重画这一格</el-button>
              </div>
            </div>
          </div>
        </div>
      <template v-if="storyboardImagesView" #footer>
          <el-button @click="storyboardImagesVisible = false">关闭</el-button>
          <el-button v-if="storyboardImagesView.storyboard !== 'none' && storyboardImagesView.shots.some(item => !item.image)" :disabled="busy || !imageModel" @click="generateStoryboardImages(storyboardImagesView.shots.flatMap((item, panelIndex) => item.image ? [] : [panelIndex]))">生成缺少的格</el-button>
          <el-button type="primary" :loading="!!storyboardImagesGenerating" :disabled="busy || !imageModel" :title="imageModel ? undefined : '请先在资产设定中选择生图模型'" @click="generateStoryboardImages(storyboardImagesView.shots.map((_, panelIndex) => panelIndex))">{{ storyboardImagesView.storyboard === "none" ? "生成分镜图" : "重新生成全部" }}</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="rewriteVisible" :title="`AI 重写本板 · 板 ${rewriteBoard}`" width="min(960px, 95vw)" :closeOnClickModal="false" @closed="cancelBoardRewrite">
      <div class="rewriteBoard">
        <label>修改意见（可留空）<el-input v-model="rewriteInstruction" type="textarea" :rows="3" placeholder="例：多用特写，情绪更压抑；删掉李梅站起来那段" aria-label="修改意见" :disabled="rewriteRunning" /></label>
        <p class="storyboardImagesNotice">台词、所属分场和前后板的衔接保持不变；镜头数、景别、运镜和逐镜秒数可以重新设计。采用后旧版本存入历史分镜。</p>
        <p v-if="rewriteRunning" role="status">{{ rewriteProgress }}</p>
        <p v-if="rewriteError" class="boardHints">{{ rewriteError }}</p>
        <div v-if="rewriteResult" class="rewriteCompare">
          <div v-for="side in rewriteSides" :key="side.title" class="rewriteSide">
            <h4>{{ side.title }} · {{ side.duration }}s · {{ side.shots.length }} 镜</h4>
            <div class="rewriteShots">
              <div v-for="item in side.shots" :key="item.label" class="boardShot" :class="{ longShot: item.seconds > 5 }">
                <div class="boardShotHeader"><strong>{{ item.label }}</strong><span>{{ item.seconds }}s</span></div>
                <div v-if="item.size || item.moves.length" class="boardShotTags"><span v-if="item.size" class="shotSize">{{ item.size }}</span><span v-for="move in item.moves" :key="move" class="shotMove">{{ move }}</span></div>
                <p>{{ item.summary }}</p>
                <p v-for="line in item.lines" :key="line" class="boardShotLine">{{ line }}</p>
              </div>
            </div>
            <details><summary>查看完整分镜稿</summary><pre>{{ side.text }}</pre></details>
          </div>
        </div>
        <p v-if="rewriteResult?.issues.length" class="boardHints">保存前核对发现的问题：{{ rewriteResult.issues.join("；") }}。采用后本板会标记待复核。</p>
      </div>
      <template #footer>
        <el-button @click="rewriteVisible = false">取消</el-button>
        <el-button :loading="rewriteRunning" :disabled="busy && !rewriteRunning" @click="runBoardRewrite">{{ rewriteResult ? "重新生成" : "生成重写稿" }}</el-button>
        <el-button v-if="rewriteResult" type="primary" :disabled="busy" @click="adoptBoardRewrite">采用</el-button>
      </template>
    </el-dialog>
    <el-dialog :modelValue="!!storyboardZoom" :title="storyboardZoom?.label" width="min(720px, 95vw)" @update:modelValue="storyboardZoom = undefined">
      <assetImage v-if="storyboardZoom" class="storyboardZoomPicture" :directory="workspace.project!.directory" :path="storyboardZoom.path" :mimeType="storyboardZoom.mimeType" :label="storyboardZoom.label" />
    </el-dialog>
    <el-dialog v-model="styleDialogVisible" title="选择视频风格" width="min(600px, 90vw)" :closeOnClickModal="false">
      <p>视频风格将解析成项目视觉规范，统一约束所有资产的媒介、材质、色彩与光影。</p>
      <div v-for="group in styleGroups" :key="group.label"><p>{{ group.label }}</p><div class="videoEditorActions"><el-button v-for="item in group.items" :key="item" :type="styleChoice === item ? 'primary' : 'default'" @click="styleChoice = item">{{ item }}</el-button></div></div>
      <div class="videoEditorActions"><el-button size="small" :loading="recommendingStyle" :disabled="!styleModel" @click="recommendStyle">根据剧本推荐</el-button><span v-if="!styleModel">请先选择语言模型</span></div>
      <div v-for="item in styleRecommendations" :key="item.style" class="videoEditorActions"><el-button size="small" :type="styleChoice === item.style ? 'primary' : 'default'" @click="styleChoice = item.style">{{ item.style }}</el-button><span>{{ item.reason }}</span></div>
      <p>自定义</p><el-input v-model="styleChoice" aria-label="自定义视频风格" :maxlength="4000" placeholder="自由输入视频风格，例：真人欧洲都市电影写实" />
      <template #footer><el-button @click="styleDialogVisible = false">取消</el-button><el-button type="primary" :disabled="!styleChoice.trim()" @click="confirmStyleChoice">确定：{{ styleChoice }}</el-button></template>
    </el-dialog>
    <aside v-if="sceneProgressVisible" class="sceneProgress" :aria-label="`${sceneProgressTitle}过程`">
      <header><span class="sceneProgressTitle"><i :class="{ running: sceneProgressState === 'running' }"></i>{{ sceneProgressState === 'running' ? sceneProgressTitle : sceneProgressState === 'failed' ? 'AI 任务失败' : sceneProgressState === 'stopped' ? 'AI 任务已停止' : 'AI 任务完成' }} <small v-if="sceneProgressUsage">{{ sceneProgressUsage }}</small></span><button type="button" aria-label="关闭" @click="sceneProgressVisible = false">×</button></header>
      <div ref="sceneProgressBody" class="sceneProgressBody" role="log" aria-live="polite">
        <pre>{{ sceneProgressText || (sceneProgressState === 'running' ? '等待模型输出…' : '') }}</pre>
        <p v-if="sceneProgressState === 'failed'">{{ (sceneProgressTitle === "生成分镜板" ? storyboardError : error) || `${sceneProgressTitle}失败` }}</p>
      </div>
      <div v-if="sceneProgressTitle === '生成分镜板' && storyboardCanvas" class="storyboardCanvasStatus" role="status">{{ storyboardCanvas.message }}</div>
    </aside>
    <el-dialog v-model="allVideosDialog" title="生成全部剧集视频" width="min(480px, 90vw)" :closeOnClickModal="false">
      <div class="allVideosFields">
        <p>按集序生成所有尚未生成的分镜板视频。</p>
        <label>视频模型 <el-select v-model="allVideoSettings.model" placeholder="选择视频模型"><el-option v-for="item in videoModelOptions" :key="getNodeModelKey(item)" :label="videoModelLabel(item)" :value="getNodeModelKey(item)" /></el-select></label>
        <label v-if="allVideoResolutions.length">分辨率 <el-select v-model="allVideoSettings.resolution"><el-option v-for="item in allVideoResolutions" :key="item" :value="item" :label="item" /></el-select></label>
        <label v-if="allVideoRatios.length">画面比例 <el-select v-model="allVideoSettings.ratio"><el-option v-for="item in allVideoRatios" :key="item" :value="item" :label="item" /></el-select></label>
        <label>并发数 <el-input-number v-model="allVideoConcurrency" aria-label="全剧视频并发数" :min="1" :max="10" :precision="0" /></label>
      </div>
      <template #footer><el-button @click="allVideosDialog = false">取消</el-button><el-button type="primary" :disabled="!allVideoModel" @click="startAllVideos">开始生成</el-button></template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { stylePrompt, assetPrompt, normalizeAssets, parseStyleRecommendations, styleRecommendPrompt } from "./stylePrompts";
import { boardPromptForCanvasSync, promptBasis, promptOutdated, referenceImage, shotReferencePrompt, shotReferences, shotVoiceAssets, validateBoardReferences } from "./shotReferences";
import { boardRewriteInstructions, boardRewriteRequest, storyboardPanelPrompt, boardAssetContext, boardContinuityContext, boardPerformanceContext, boardOptimizationConstraints, normalizeOriginalBoards, originalStoryboardInput, originalStoryboardInstructions, storyboardInstructions, storyboardInput } from "./storyboardPrompt";
import { boardShotOutline, readStoryboardJson, readStoryboardReview, reviewFailureMessage, storyboardDurations, storyboardReviewInstructions, validateBoardDuration, validateBoardPrompt } from "./storyboardValidation";
import { parseSceneOutput, readModelJsonList, scenePrompt } from "./scenePrompt";
import { optimizeScriptText } from "./scriptOptimization";
import { analyzeSourceVideo, formatSourceDialogue, reaVideoSceneBatchSchema, reconcileSourceDialogue, reverseScenePrompt, transcribeSourceDialogue } from "./reaVideo";
import { availableStage, stageOrder, type SeriesStage } from "./seriesStage";
import { validatePromptTranslation } from "./promptTranslation";
import { assetImagePrompt, assetImageRatio, assetLayout, VideoBatchCancellation } from "./seriesParity";
import { routeComfyBatch, selectComfyServers, collapseComfyModels } from "./comfyBatchRouter";
import { computed, inject, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { IconDownload, IconEdit, IconLoader2, IconMicrophone, IconPlayerStop, IconPlus, IconTrash, IconUpload, IconVolume, IconWand } from "@tabler/icons-vue";
import { isEqual } from "lodash-es";
import axios from "axios";
import { zip } from "fflate";
import saveFile from "@/lib/saveFile";
import { ElMessage, ElMessageBox } from "element-plus";
import { getNodeModelIdentity, getNodeModelKey, uploadWorkspaceFile, useNodeAi, useNodeFfmpeg, useNodeModelSelection, z, type NodeMediaModel, type NodeVideoRequest, type FfprobeData } from "@toonflow/nodes-scaffold/runtime";
import { useImageModelForm, useModelForm } from "@toonflow/node-shared/useModelForm";
import modelForm from "@toonflow/node-shared/modelForm";
import { useWorkspaceStore } from "@/stores/workspace";
import { chatgptModelNotice, modelChoices, settings } from "@/stores/settings";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import type { Node } from "@vue-flow/core";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import { CanvasNodeNotFoundError } from "../canvas/canvasQueries";
import { episodeCanvasPath, ensureSeriesCanvasFile, ensureSeriesFolders, overviewAssetGroups, overviewCanvasPath, scriptOverviewText, seriesAssetDirectory, seriesVideoDirectory } from "./seriesCanvasLayout";
import assetImage from "./assetImage.vue";
import assetVoice from "./assetVoice.vue";
import videoPreview from "./videoPreview.vue";
import sourceVideoPanel from "./sourceVideoPanel.vue";
import { isH3Model, sourceShotPrompt, sourceVideoModel } from "./sourceVideo";
import { setShotStoryboardImages, setEpisodeCanvasTextNodes, currentShotVideo, shotReadyForEpisodeCompletion, recordCanvasVideo, saveShotPrompt, addAssetImage, detachEpisodeAsset, removeSeriesAsset, setAssetVoice, updateDerivativeImage, addShotVideo, completeAssetTask, completeEpisodeExport, completeVideoTask, confirmSplit, createSeriesProject, currentAssetImage, listSeriesProjects, newSeriesProjectPath, episodeExportInputs, importScript, mergeAssets, parseStoryboard, selectAssetImage, selectShotVideo, seriesStorage, setEpisodeCanvas, setEpisodeCanvasAssets, setEpisodeCanvasVoices, setShotCanvas, setPromptSyncPending, setAssetTask, setEpisodeExportTask, setSplitDraft, setVideoTask, setVisualStyle, splitFromMarkers, updateAsset, updateEpisode, type AssetImageTask, type EpisodeExportTask, type SeriesAsset, type SeriesProject, type SeriesProjectEntry, type SeriesScene, type SeriesShot, type ShotVideoTask } from "./seriesProject";

const workspace = useWorkspaceStore();
const getCanvas = inject<() => CanvasContext | undefined>("seriesCanvas");
const getSeriesCanvasAt = inject<InstanceType<typeof import("../canvas/canvasHost.vue").default>["openSeriesCanvas"]>("seriesCanvasAt")!;
const props = defineProps<{ active: boolean }>();
const seriesStage = ref<SeriesStage>("script");
const styleDialogVisible = ref(false), confirmAfterStyle = ref(false), styleChoice = ref("");
const styleGroups = [{ label: "真人写实", items: ["真人都市电影", "欧美真人电影", "日韩真人剧集"] }, { label: "二维动画", items: ["日式动漫", "国风二维", "欧美漫画", "韩式网漫"] }, { label: "三维动画", items: ["国风3D", "欧美3D", "卡通3D", "写实3D"] }, { label: "艺术风格", items: ["水墨国风", "水彩绘本", "油画动画"] }, { label: "特殊风格", items: ["黏土定格", "像素动画"] }];
function openStyleDialog() {
  styleChoice.value = autoVisualStyle.value;
  styleDialogVisible.value = true;
}
async function confirmScenes() {
  if (!project.value || busy.value || !scenes.value.length) return;
  if (model.value && !project.value.visualStyle?.trim()) {
    styleChoice.value = "";
    confirmAfterStyle.value = true;
    styleDialogVisible.value = true;
    return;
  }
  await saveScenes(true);
}
async function confirmStyleChoice() {
  const style = styleChoice.value.trim();
  if (!style) return;
  const confirm = confirmAfterStyle.value;
  confirmAfterStyle.value = false;
  styleDialogVisible.value = false;
  if (confirm) await saveScenes(true, style);
  else if (autoDialog.value) autoVisualStyle.value = style;
}
watch(styleDialogVisible, visible => {
  if (visible) return;
  confirmAfterStyle.value = false;
  styleRecommendController?.abort();
  styleRecommendations.value = [];
});
const styleRecommendations = ref<{ style: string; reason: string }[]>([]), recommendingStyle = ref(false);
const styleModel = computed(() => confirmAfterStyle.value ? model.value : autoTextModel.value);
let styleRecommendController: AbortController | undefined;
onScopeDispose(() => styleRecommendController?.abort());
async function recommendStyle() {
  const choice = styleModel.value, current = project.value;
  const script = current?.sources.find(source => source.id === current.scriptSourceId)?.text || selectedEpisode.value?.script || "";
  if (!choice || recommendingStyle.value) return;
  if (!script.trim()) { ElMessage.warning("请先导入剧本"); return; }
  const controller = styleRecommendController = new AbortController();
  recommendingStyle.value = true;
  try {
    const result = await ai.generate({ ...selectedModel(choice), ...styleRecommendPrompt(script, styleGroups.flatMap(group => group.items)), signal: controller.signal });
    if (result.truncated) throw new Error("模型输出达到上限，请重试");
    const items = parseStyleRecommendations(readModelJsonList(result.text, false));
    if (!items.length) throw new Error("未得到推荐结果，请重试");
    styleRecommendations.value = items;
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : "推荐失败");
  } finally {
    if (styleRecommendController === controller) { styleRecommendController = undefined; recommendingStyle.value = false; }
  }
}
const extractingAssets = ref(false);
const optimizingScript = ref(false), optimizingEpisodeId = ref("");
const sceneGenerationProgress = "AI 正在生成分场大纲…";
const sceneProgressTitle = ref("生成分场");
const storyboardError = ref("");
const storyboardCanvas = ref<{ episodeId: string; pending: boolean; message: string }>();
const sceneProgressVisible = ref(false);
const sceneProgressState = ref<"running" | "done" | "failed" | "stopped">("running");
const sceneProgressText = ref("");
const sceneProgressUsage = ref("");
const sceneProgressBody = ref<HTMLElement>();

const expandedShotId = ref("");
const sourceVideoControls = ref<InstanceType<typeof sourceVideoPanel>>();
const shotHistoryVisible = ref(false), exportDialogVisible = ref(false);
const promptDrawerVisible = ref(false), promptDrawerId = ref(""), promptDraft = ref("");
const promptLanguage = ref<"original" | "chinese">("original"), promptChinese = ref(""), translatingPrompt = ref(false);
watch(promptDraft, () => { promptChinese.value = ""; promptLanguage.value = "original"; });
const promptDrawerIndex = computed(() => videoPageShots.value.findIndex(shot => shot.id === promptDrawerId.value));
const promptDrawerShot = computed(() => videoPageShots.value.find(shot => shot.id === promptDrawerId.value));
const allVideosDialog = ref(false);
const autoDialog = ref(false), autoRunning = ref(false), autoStop = ref(false), autoGenerateVideos = ref(false), autoProgress = ref("");
const autoVisualStyle = ref(""), autoVideoConcurrency = ref<number | undefined>(2), autoVideoProgress = ref("");
let autoController: AbortController | undefined;
function stopAutoProduction() {
  if (!autoController || autoStop.value) return;
  autoStop.value = true;
  autoProgress.value = "正在停止…";
  autoController.abort();
}
onScopeDispose(stopAutoProduction);
const seriesSteps = [{ value: "script", label: "本集剧本" }, { value: "outline", label: "分场大纲" }, { value: "assets", label: "资产设定" }, { value: "video", label: "视频生成" }] as const;
const seriesCreateDialogOpen = ref(false);
const projectSelectorOpen = ref(false), episodeSelectorOpen = ref(false);
// 后台任务会禁用选择器，等用户完成当前选择后再开始同步。
const navigationOpen = computed(() => projectSelectorOpen.value || episodeSelectorOpen.value);
const visualStyleDraft = ref("");
const sourceName = ref("");
const sourceText = ref("");
const scriptFileInput = ref<HTMLInputElement>();
const scriptPasting = ref(false);
const scriptMode = computed(() => project.value?.scriptMode ?? "single");
const scriptModeLocked = computed(() => project.value?.episodesLocked ?? !!project.value?.episodes.some(episode => episode.confirmed));
const scriptHasText = computed(() => !!(scriptMode.value === "single" ? episodeScript.value : sourceText.value));
const perEpisode = ref(true);
const episodeNumber = ref(1);
const project = ref<SeriesProject>();
const activeSeriesPath = ref("");
const seriesProjects = ref<SeriesProjectEntry[]>([]);
const locallyChangedEpisodes = new Set<string>();
const deferredScriptBoardEpisodes = new Set<string>();
const snapshot = ref<{ revision: string; encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" }>();
const missing = ref(false), loading = ref(false), busy = ref(false), error = ref("");
const progress = ref(""), modelKey = ref(""), selectedId = ref(""), episodeTitle = ref(""), episodeScript = ref("");
const draftEpisodes = ref<{ title: string; script: string }[]>([]), scenes = ref<SeriesScene[]>([]), shots = ref<SeriesShot[]>([]), assetDrafts = ref<SeriesAsset[]>([]);
const assetFilter = ref<"character" | "scene" | "prop">("character"), selectedSceneId = ref("");
const filteredAssets = computed(() => assetDrafts.value.filter(asset => asset.kind === assetFilter.value && (!asset.episodeIds?.length || asset.episodeIds.includes(selectedId.value))));
const assetPage = ref(1), assetPageSize = ref(12), assetDetailsVisible = ref(false), detailAssetId = ref("");
const pagedAssets = computed(() => filteredAssets.value.slice((assetPage.value - 1) * assetPageSize.value, assetPage.value * assetPageSize.value));
const voicePreviewId = ref("");
const detailAsset = computed(() => assetDrafts.value.find(asset => asset.id === detailAssetId.value));

function isReusedAsset(asset: SeriesAsset) {
  const currentNumber = selectedEpisode.value?.number ?? 0;
  return asset.episodeIds?.some(id => (project.value?.episodes.find(episode => episode.id === id)?.number ?? Infinity) < currentNumber) ?? false;
}
function assetHasEdits(asset: SeriesAsset) {
  const saved = project.value?.assets?.find(item => item.id === asset.id);
  return !!saved && (saved.name !== asset.name || saved.description !== asset.description || saved.prompt !== asset.prompt || (saved.voiceDescription ?? "") !== (asset.voiceDescription ?? "")
    || JSON.stringify(saved.derivativeNotes ?? {}) !== JSON.stringify(asset.derivativeNotes ?? {}));
}
// 草稿与已保存资产共用同一个描述对象，编辑时整体替换，不能原地修改。
function setDerivativeNote(asset: SeriesAsset, name: string, value: string) {
  asset.derivativeNotes = { ...asset.derivativeNotes, [name]: value };
}
watch([assetFilter, selectedId], () => { assetPage.value = 1; });
watch(() => filteredAssets.value.length, length => { assetPage.value = Math.min(assetPage.value, Math.max(1, Math.ceil(length / assetPageSize.value))); });
function openAssetDetails(id: string) {
  detailAssetId.value = id;
  assetDetailsVisible.value = true;
}

let voicePreview: { audio: HTMLAudioElement; path: string; mimeType: string; release: () => void } | undefined;
function stopAssetVoicePreview() {
  const preview = voicePreview;
  voicePreview = undefined;
  voicePreviewId.value = "";
  if (!preview) return;
  preview.audio.onended = preview.audio.onerror = null;
  preview.audio.pause();
  preview.audio.removeAttribute("src");
  preview.audio.load();
  preview.release();
}
async function toggleAssetVoicePreview(asset: SeriesAsset) {
  const wasActive = voicePreviewId.value === asset.id;
  stopAssetVoicePreview();
  const directory = workspace.project?.directory;
  if (wasActive || !directory || !asset.voice) return;
  const { path, mimeType } = asset.voice;
  const file = useWorkspaceFiles(directory).acquireUrl(path, mimeType);
  const audio = new Audio();
  const preview = { audio, path, mimeType, release: file.release };
  voicePreview = preview;
  voicePreviewId.value = asset.id;
  let url: string;
  try { url = await file.url; }
  catch {
    if (voicePreview === preview) { stopAssetVoicePreview(); ElMessage.error("音色文件读取失败"); }
    return;
  }
  if (voicePreview !== preview) return;
  audio.onended = stopAssetVoicePreview;
  function reportPlaybackError() {
    if (voicePreview === preview) { stopAssetVoicePreview(); ElMessage.error("无法播放此音色文件"); }
  }
  audio.onerror = reportPlaybackError;
  try { audio.src = url; await audio.play(); }
  catch { reportPlaybackError(); }
}
watch([() => props.active, seriesStage, selectedId, activeSeriesPath, () => workspace.project?.directory], stopAssetVoicePreview);
watch(() => assetDrafts.value.find(asset => asset.id === voicePreviewId.value)?.voice, voice => {
  if (voicePreview && (voice?.path !== voicePreview.path || voice?.mimeType !== voicePreview.mimeType)) stopAssetVoicePreview();
});
onScopeDispose(stopAssetVoicePreview);

const ai = useNodeAi();
const openFfmpeg = useNodeFfmpeg();
const exportRatio = ref<"9:16" | "16:9">("9:16");
const exporting = ref(false);
const assetBatchConcurrency = ref(10), assetBatchRunning = ref(false);
const generatingAssetIds = ref(new Set<string>());
const generatingDerivative = ref<{ assetId: string; name: string }>();
function isGeneratingDerivative(assetId: string, name: string) {
  return generatingDerivative.value?.assetId === assetId && generatingDerivative.value.name === name;
}
const selectedShotIds = ref<string[]>([]), batchConcurrency = ref(2), batchRunning = ref(false), batchStop = ref(false), batchCancelling = ref(false);
const allVideosRunning = ref(false);
watch([activeSeriesPath, selectedId, () => shots.value.map(shot => shot.id).join("|")], () => {
  selectedShotIds.value = shots.value.map(shot => shot.id);
}, { immediate: true });
const selectedVideoBatch = computed(() => {
  const directory = workspace.project?.directory, current = project.value, episode = selectedEpisode.value, choice = videoModel.value;
  if (!directory || !current || !episode || !choice || shotDraftDirty.value) return undefined;
  return planVideoBatch(directory, [episode], choice, new Set(selectedShotIds.value));
});
let exportController: AbortController | undefined;
const maxVideoConcurrency = 10;
const activeVideoTasks = ref(new Set<string>()), cancellingVideoTasks = ref(new Set<string>());
let videoBatch: VideoBatchCancellation | undefined;
async function cancelActiveVideo(taskId: string) {
  if (!videoBatch || !activeVideoTasks.value.has(taskId) || cancellingVideoTasks.value.has(taskId)) return;
  cancellingVideoTasks.value.add(taskId);
  try { await videoBatch.cancelOne(taskId); }
  catch (cause) {
    cancellingVideoTasks.value.delete(taskId);
    error.value = cause instanceof Error ? cause.message : "取消请求失败，请检查任务状态";
  }
}
function cancelVideoBatch() {
  batchStop.value = true;
  if (allVideosRunning.value) {
    progress.value = "正在停止，等待已提交的视频任务完成…";
    return;
  }
  const cancellation = videoBatch;
  if (!cancellation || batchCancelling.value) return;
  batchCancelling.value = true;
  error.value = "";
  void cancellation.cancel().catch(cause => {
    if (videoBatch !== cancellation) return;
    batchCancelling.value = false;
    error.value = cause instanceof Error ? cause.message : "取消任务失败，请检查任务状态";
  });
}
onScopeDispose(() => exportController?.abort());
const imageModels = shallowRef<NodeMediaModel[]>([]), videoModels = shallowRef<NodeMediaModel[]>([]), mediaError = ref("");
const imageSettings = ref<{ model: string; other: Record<string, unknown>; size: string; ratio: string }>({ model: "", other: {}, size: "", ratio: "" });
const imageKey = computed({ get: () => imageSettings.value.model, set: value => { imageSettings.value.model = value; } });
const imageModel = useNodeModelSelection(imageModels, imageKey);
const fallbackImageSettings = ref<{ model: string; other: Record<string, unknown>; size: string; ratio: string }>({ model: "", other: {}, size: "", ratio: "" });
const fallbackImageKey = computed({ get: () => fallbackImageSettings.value.model, set: value => { fallbackImageSettings.value.model = value; } });
const fallbackImageModel = useNodeModelSelection(imageModels, fallbackImageKey);
useImageModelForm(fallbackImageSettings, fallbackImageModel);
const { sizeOptions: imageSizes, ratioOptions: imageRatios } = useImageModelForm(imageSettings, imageModel);
type VideoSettings = { model: string; other: Record<string, unknown>; mode: string; ratio: string; resolution: string };
const videoSettings = ref<VideoSettings>({ model: "", other: {}, mode: "", ratio: "9:16", resolution: "" });
const videoKey = computed({ get: () => videoSettings.value.model, set: value => { videoSettings.value.model = value; } });
const videoModel = useNodeModelSelection(videoModels, videoKey);
// 优化只负责把分镜稿转换为 H3 格式；其他视频模型直接使用分镜稿提交。
const skipBoardOptimization = computed(() => !legacySourceProduction.value && !isH3Model(videoModel.value));
const skipOptimizationTitle = "当前视频模型不是 H3，直接使用分镜稿提交，无需优化";
function isUnifiedH3(model: NodeMediaModel) {
  return model.providerId === "comfyGroup" && model.modelId === "minimaxH3";
}
const videoModelOptions = computed(() => {
  const hasGroup = videoModels.value.some(isUnifiedH3);
  return collapseComfyModels(videoModels.value.filter(item => (!hasGroup || !((item.providerId === "chenyuComfy" || item.providerId.startsWith("comfyServer")) && /^minimaxH3/.test(item.modelId))) && videoModelSelectable(item)), settings.value.mediaProviderConfigs);
});
function chooseAvailableVideoModel(options: NodeMediaModel[]) {
  const selected = videoModel.value;
  if (selected && options.some(item => getNodeModelKey(item) === getNodeModelKey(selected))) return;
  const representative = selected && (selected.providerId === "chenyuComfy" || selected.providerId.startsWith("comfyServer"))
    ? options.find(item => (item.providerId === "chenyuComfy" || item.providerId.startsWith("comfyServer")) && item.type === selected.type && item.label === selected.label)
    : undefined;
  const choice = representative ?? options.find(isUnifiedH3) ?? options[0];
  if (choice || selected) videoKey.value = choice ? getNodeModelKey(choice) : "";
}
watch(videoModelOptions, chooseAvailableVideoModel, { immediate: true });
const selectedEpisode = computed(() => project.value?.episodes.find(item => item.id === selectedId.value));
const legacySourceProduction = computed(() => !!project.value?.sourceVideoMode && !!selectedEpisode.value?.sourceVideo
  && selectedEpisode.value.sourceVideo.analysisMode !== "reaVideo");
const videoPageModels = computed(() => legacySourceProduction.value ? videoModelOptions.value.filter(sourceVideoModel) : videoModelOptions.value);
watch([legacySourceProduction, videoPageModels], ([legacy, options]) => {
  if (legacy && !options.some(item => getNodeModelKey(item) === videoKey.value)) {
    videoKey.value = options[0] ? getNodeModelKey(options[0]) : "";
  }
}, { immediate: true });
function withoutSeedRules(model?: NodeMediaModel) {
  if (!model?.rules) return model;
  return { ...model, rules: model.rules.filter(rule => rule.field !== "seed" && rule.field !== "noise_seed") };
}
const videoFormModel = computed(() => withoutSeedRules(videoModel.value));
type SeriesLanguageModel = (typeof modelChoices.value)[number];
const autoModelKey = ref("");
const autoTextModel = computed(() => modelChoices.value.find(item => item.value === autoModelKey.value));
const autoImageSettings = ref({ model: "", other: {} as Record<string, unknown>, size: "", ratio: "" });
const autoFallbackImageSettings = ref({ model: "", other: {} as Record<string, unknown>, size: "", ratio: "" });
const autoImageModel = computed(() => imageModels.value.find(item => getNodeModelKey(item) === autoImageSettings.value.model));
const autoFallbackImageModel = computed(() => imageModels.value.find(item =>
  getNodeModelKey(item) === autoFallbackImageSettings.value.model && item !== autoImageModel.value));
const { ratioOptions: autoImageRatios } = useImageModelForm(autoImageSettings, autoImageModel);
useImageModelForm(autoFallbackImageSettings, autoFallbackImageModel);
watch(autoImageModel, choice => {
  if (choice && getNodeModelKey(choice) === autoFallbackImageSettings.value.model) autoFallbackImageSettings.value.model = "";
});
const autoVideoSettings = ref<VideoSettings>({ model: "", other: {}, mode: "", ratio: "", resolution: "" });
const autoVideoModel = computed(() => videoModelOptions.value.find(item => getNodeModelKey(item) === autoVideoSettings.value.model));
const autoVideoRatios = computed(() => autoVideoModel.value?.imageRatios ?? []);
const autoVideoResolutions = computed(() => videoResolutionOptions(autoVideoModel.value));
useModelForm(autoVideoSettings, computed(() => withoutSeedRules(autoVideoModel.value)));
watch(autoVideoModel, () => normalizeVideoSettings(autoVideoSettings.value, autoVideoRatios.value, autoVideoResolutions.value));
const allVideoSettings = ref<VideoSettings>({ model: "", other: {}, mode: "", ratio: "", resolution: "" });
const allVideoConcurrency = ref(2);
const allVideoModel = computed(() => videoModelOptions.value.find(model => getNodeModelKey(model) === allVideoSettings.value.model));
const allVideoRatios = computed(() => allVideoModel.value?.imageRatios ?? []);
const allVideoResolutions = computed(() => videoResolutionOptions(allVideoModel.value));
useModelForm(allVideoSettings, computed(() => withoutSeedRules(allVideoModel.value)));
function normalizeVideoSettings(draft: VideoSettings, ratios: string[], resolutions: string[]) {
  if (!ratios.includes(draft.ratio)) draft.ratio = ratios[0] ?? "";
  if (!resolutions.includes(draft.resolution)) draft.resolution = resolutions[0] ?? "";
}
function normalizeAllVideoSettings() {
  normalizeVideoSettings(allVideoSettings.value, allVideoRatios.value, allVideoResolutions.value);
}
watch(allVideoModel, normalizeAllVideoSettings);
useModelForm(videoSettings, videoFormModel);
const videoConfigPending = ref(false);
function queueVideoConfigSave() { videoConfigPending.value = true; }
watch([videoConfigPending, busy], ([pending, working]) => {
  if (!pending || working) return;
  videoConfigPending.value = false;
  const model = videoModel.value;
  if (!model || !project.value) return;
  const videoConfig = { ...getNodeModelIdentity(model), resolution: videoSettings.value.resolution || undefined,
    ratio: videoSettings.value.ratio || undefined, concurrency: batchConcurrency.value };
  if (!sameStoredValue(project.value.videoConfig, videoConfig)) {
    const previousError = error.value;
    void runChange("正在保存视频配置…", async current => ({ ...current, videoConfig })).then(() => {
      if (!error.value) error.value = previousError;
    });
  }
}, { flush: "post" });
const videoRatios = computed(() => videoModel.value?.imageRatios ?? []);
watch(videoRatios, ratios => {
  if (!ratios.includes(videoSettings.value.ratio)) videoSettings.value.ratio = ratios[0] ?? "";
}, { flush: "sync" });
function videoResolutionOptions(model?: NodeMediaModel) {
  const options = [...new Set((model?.durationResolutionMap ?? []).flatMap(item => item.resolution))];
  if (model && isUnifiedH3(model) && options.includes("480p")) {
    return options.filter(item => item !== "低分辨率" && item !== "标准");
  }
  return options;
}
const videoResolutions = computed(() => videoResolutionOptions(videoModel.value));
function videoModelSelectable(item: NodeMediaModel) {
  if (item.providerId === "comfyGroup" || item.providerId === "toonflow" || item.providerId === "multiTenant") return true;
  const state = videoModelConfiguration(item);
  return state === "密钥已填写 · 未验证" || state === "地址已填写 · 未验证";
}
function globalMediaConfigs() { return settings.value.mediaProviderConfigs; }
function videoModelConfiguration(item: NodeMediaModel) {
  if (settings.value.multiTenantEnabled === true) return "配置状态待核查";
  const configs = settings.value.mediaProviderConfigs;
  const all = configs && typeof configs === "object" && !Array.isArray(configs) ? configs as Record<string, unknown> : {};
  const raw = all[item.providerId];
  const config = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const key = item.providerId === "compshare" ? item.modelId.toLowerCase() === "minimax-h3" ? "minimaxApiKey" : "apiKey"
    : item.providerId === "apiMart" || item.providerId === "metaso" ? "apiKey" : "";
  if (key) {
    const value = config[key];
    return typeof value === "string" && value.trim().replace(/^Bearer\s*/i, "").trim() ? "密钥已填写 · 未验证" : "未填写密钥";
  }
  if (item.providerId === "chenyuComfy") return typeof config.baseUrl === "string" && config.baseUrl.trim() ? "地址已填写 · 未验证" : "服务地址待核查";
  return "配置状态待核查";
}
function videoModelLabel(item: NodeMediaModel) {
  if (item.providerId === "comfyGroup") return item.label;
  if (item.providerId === "chenyuComfy" || item.providerId.startsWith("comfyServer")) return `${item.label} · ComfyUI（自动分配）`;
  return `${item.label} · ${item.providerLabel || item.providerId} · ${videoModelConfiguration(item)}`;
}
watch(videoModel, () => { videoSettings.value.mode = ""; });
watch(videoResolutions, resolutions => {
  if (!resolutions.includes(videoSettings.value.resolution)) videoSettings.value.resolution = resolutions[0] ?? "";
}, { immediate: true });
function refreshMediaModels() { void loadImageModels(); }
onMounted(() => {
  refreshMediaModels();
  window.addEventListener("toonflow:provider-config-changed", refreshMediaModels);
});
onScopeDispose(() => window.removeEventListener("toonflow:provider-config-changed", refreshMediaModels));
const model = useNodeModelSelection(modelChoices, modelKey);
const authorizedOptimizationModel = computed(() => modelChoices.value.find(item => item.providerId === "toonflowChatgpt" && /gpt/i.test(`${item.modelId} ${item.label}`)));
const optimizationModel = computed(() => {
  const saved = project.value?.promptModel;
  return (saved && modelChoices.value.find(item => item.value === getNodeModelKey(saved)))
    ?? authorizedOptimizationModel.value ?? model.value ?? modelChoices.value[0];
});
async function saveOptimizationModel(key: string) {
  const choice = modelChoices.value.find(item => item.value === key);
  if (choice) await runChange("正在保存优化模型…", async current => ({ ...current, promptModel: getNodeModelIdentity(choice) }));
}
const optimizingPrompts = ref(false), optimizingBoardId = ref(""), pullingBoardPrompts = ref(false);
watch(authorizedOptimizationModel, authorizedGpt => {
  if (authorizedGpt && !modelKey.value) modelKey.value = authorizedGpt.value;
}, { immediate: true });
const sourceVideoBoards = computed(() => {
  const episode = selectedEpisode.value, sourceVideo = episode?.sourceVideo;
  if (!legacySourceProduction.value || !sourceVideo) return [];
  const scenesByShot = new Map((episode?.scenes ?? []).map(scene => [scene.sourceShot, scene]));
  return sourceVideo.shots.flatMap((source, index) => {
    const scene = scenesByShot.get(index);
    const title = scene?.title || "镜头 " + (index + 1);
    const prompt = sourceShotPrompt(source, scene);
    const input = prompt.trim() || scene?.script.trim() || scene?.summary.trim() || "";
    const board: SeriesShot = {
      id: "original-" + index, boardTitle: title, scene: title, duration: Number((source.end - source.start).toFixed(2)),
      description: input || title, dialogue: "",
    };
    const preview = source.proof ? { path: source.proof, mimeType: "video/mp4" } : source.candidate;
    return [{ source, index, board, preview, prompt, input }];
  });
});
const sourceVideoBoardMap = computed(() => new Map(sourceVideoBoards.value.map(item => [item.board.id, item])));
const sourceOptimizationBoards = computed(() => sourceVideoBoards.value.filter(item => item.input && !item.source.taskId));
function canOptimizeSourceBoard(id: string) {
  return sourceOptimizationBoards.value.some(item => item.board.id === id);
}
const videoPageShots = computed(() => legacySourceProduction.value ? sourceVideoBoards.value.map(item => item.board) : shots.value);
const videoPageSelection = computed(() => legacySourceProduction.value
  ? sourceVideoBoards.value.filter(item => item.source.selected).map(item => item.board.id) : selectedShotIds.value);
const videoPagePendingCount = computed(() => legacySourceProduction.value ? sourceVideoControls.value?.pendingCount ?? 0 : selectedVideoBatch.value?.ready.length ?? 0);

type VideoCardStatus = {
  kind: "legacy" | "running" | "check" | "failed" | "review" | "ready" | "candidate" | "idle";
  label: string;
  tone?: "warning" | "danger" | "success";
  error?: string;
};
function videoCardStatus(shot: SeriesShot): VideoCardStatus {
  const task = shot.videoTask;
  if (task?.state === "pending") return activeVideoTasks.value.has(task.taskId)
    ? { kind: "running", label: "生成中", tone: "warning" }
    : { kind: "check", label: "待核查", tone: "warning" };
  if (task?.state === "failed" || (!task && shot.nativeVideoFailure)) {
    return { kind: "failed", label: "失败", tone: "danger", error: task?.message ?? shot.nativeVideoFailure?.message };
  }
  if (shot.videoNeedsReview) return { kind: "review", label: "待复核", tone: "warning" };
  if (currentShotVideo(shot)) return { kind: "ready", label: "已生成", tone: "success" };
  if (shot.videos?.length) return { kind: "candidate", label: "待选片" };
  return { kind: "idle", label: "待生成" };
}
// 分镜卡片的可视化摘要：出场资产缩略图、按秒数排开的镜头时间条和节奏提示，只用于查看。
const boardViews = computed(() => new Map(legacySourceProduction.value ? [] : videoPageShots.value.map(shot => {
  const order = { character: 0, scene: 1, prop: 2 };
  const cast = (shot.assetRefs ?? []).flatMap(ref => {
    const asset = project.value?.assets?.find(item => item.id === ref.assetId);
    if (!asset) return [];
    const selected = ref.derivative ? asset.derivativeImages?.find(item => item.name === ref.derivative)?.selectedImageId : asset.selectedImageId;
    const image = ref.needsReview || !selected ? undefined : referenceImage(asset, { derivative: ref.derivative, imageId: selected });
    const note = ref.needsReview ? "参考状态待确认" : ref.derivative ? (image ? ref.derivative : `${ref.derivative} · 未采用图片`) : image ? "" : "未采用图片";
    return [{ key: `${asset.id}:${ref.derivative ?? ""}`, name: asset.name, kind: asset.kind, image, note, blocked: !!ref.needsReview || (!!ref.derivative && !image) }];
  }).sort((a, b) => order[a.kind] - order[b.kind]);
  const outline = boardShotOutline(shot.description, shot.dialogue);
  let start = 0;
  // 分镜图按镜号保存；生成时记录该镜内容与出场资产，之后有变化即标记未更新。
  const castKeys = cast.map(item => item.key).join(",");
  const shots = outline.shots.map(item => {
    const basis = JSON.stringify([item.label, item.seconds, item.summary, item.size ?? "", item.moves, item.detail, castKeys]);
    const image = shot.storyboardImages?.find(entry => entry.label === item.label);
    const result = { ...item, start, basis, image, outdated: !!image && image.basis !== basis };
    start += item.seconds;
    return result;
  });
  const storyboard = !shots.some(item => item.image) ? "none" as const : shots.some(item => item.outdated) ? "outdated" as const : "ready" as const;
  const hints = [
    ...shots.filter(item => item.seconds > 5).map(item => `${item.label} ${item.seconds} 秒未切镜（长镜头有表达需要时可忽略）`),
    ...cast.filter(item => item.blocked).map(item => `「${item.name}」${item.note}，提交时会被拦截`),
    ...cast.filter(item => !item.blocked && !item.image).map(item => `「${item.name}」未采用图片，将只按文字设定生成`),
  ];
  return [shot.id, { cast, shots, storyboard, unplaced: outline.shots.length ? outline.unplaced : [], hints }] as const;
})));
const storyboardImagesVisible = ref(false), storyboardImagesShotId = ref(""), storyboardImagesGenerating = ref("");
const storyboardZoom = ref<{ path: string; mimeType: string; label: string }>();
const storyboardImagesView = computed(() => boardViews.value.get(storyboardImagesShotId.value));
const storyboardImagesBoard = computed(() => (selectedEpisode.value?.shots ?? []).findIndex(shot => shot.id === storyboardImagesShotId.value) + 1);
function openStoryboardImages(shotId: string) {
  storyboardImagesShotId.value = shotId;
  storyboardImagesVisible.value = true;
}
// 每镜一张线稿，逐格生成并在每格完成后立即保存，中途失败不影响已完成的格。
// ACT: 不像资产图那样落盘待核查任务；生成中关闭页面会丢失这一格的结果（可能已计费），需要时改为持久化任务并支持恢复。
async function generateStoryboardImages(indexes: number[]) {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, choice = imageModel.value, shotId = storyboardImagesShotId.value;
  const view = boardViews.value.get(shotId);
  if (!directory || !episode || !view || !indexes.length || busy.value) return;
  if (!choice) { ElMessage.error("请先在资产设定中选择生图模型"); return; }
  if (shotEditsDirty()) { ElMessage.error("请先保存当前分镜修改"); return; }
  const targets = indexes.map(index => view.shots[index]!).filter(Boolean);
  const references = view.cast.flatMap(item => item.image ? [{ path: item.image.path, mimeType: item.image.mimeType }] : []);
  const ratio = choice.imageRatios?.includes(videoSettings.value.ratio) ? videoSettings.value.ratio : imageSettings.value.ratio;
  const base = { directory, ...getNodeModelIdentity(choice), outputDirectory: seriesAssetDirectory + "/storyboards", ...(references.length ? { images: references } : {}),
    size: imageSettings.value.size, ratio, other: { ...imageSettings.value.other } };
  busy.value = true; progress.value = "正在查询分镜图费用…";
  try {
    const estimate = choice.supportsPrice ? await ai.getMediaPrice({ ...base, prompt: storyboardPanelPrompt(targets[0]!, view.cast), mediaType: "image" }).catch(() => null) : null;
    const approved = await ElMessageBox.confirm(`板 ${storyboardImagesBoard.value} · ${targets.length} 张线稿\n模型：${choice.label}\n预计费用：${estimate?.price ? `单张 ${estimate.price}，共 ${targets.length} 张` : "未知，以供应商实际结算为准"}\n${references.length ? "使用本板已采用的资产图片作为参考。" : "本板没有可用的资产图片，只按文字生成。"}`, "确认生成分镜图", {
      type: "warning", confirmButtonText: "生成", cancelButtonText: "取消",
    }).then(() => true, () => false);
    if (!approved) return;
    for (const [index, target] of targets.entries()) {
      progress.value = `正在生成分镜图 ${index + 1} / ${targets.length}…`;
      storyboardImagesGenerating.value = target.label;
      const files = await ai.generateImage({ ...base, prompt: storyboardPanelPrompt(target, view.cast) }, undefined, { taskId: crypto.randomUUID() });
      const file = files.find(item => item.mediaType === "image");
      if (!file) throw new Error(`${target.label}没有返回有效图片`);
      if (!project.value || workspace.project?.directory !== directory || selectedId.value !== episode.id) throw new Error("工作区或分集已切换，已完成的格已保存");
      const latest = project.value.episodes.find(item => item.id === episode.id)?.shots?.find(item => item.id === shotId);
      if (!latest) throw new Error("分镜已不存在");
      const previous = latest.storyboardImages?.find(item => item.label === target.label);
      const binding = previous?.nodeId ? { canvasId: previous.canvasId, nodeId: previous.nodeId, syncedPath: previous.syncedPath } : {};
      const images = [...(latest.storyboardImages ?? []).filter(item => item.label !== target.label), { label: target.label, path: file.path, mimeType: file.mimeType, basis: target.basis, ...binding }];
      await persist(setShotStoryboardImages(project.value, episode.id, shotId, images), directory);
      refreshShots(episode.id);
    }
  } catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "分镜图生成失败"); }
  finally { busy.value = false; progress.value = ""; storyboardImagesGenerating.value = ""; }
}
const videoCards = computed(() => videoPageShots.value.map(shot => {
  const source = sourceVideoBoardMap.value.get(shot.id);
  const status: VideoCardStatus = source
    ? { kind: "legacy", label: sourceBoardStatus(shot.id), tone: source.source.proof ? "success" : undefined }
    : videoCardStatus(shot);
  return { shot, status, preview: source?.preview ?? (status.kind === "running" ? undefined : currentShotVideo(shot)) };
}));
function selectAllVideoBoards(selected: boolean) {
  if (legacySourceProduction.value) void sourceVideoControls.value?.selectShots(sourceVideoBoards.value.map(item => item.index), selected);
  else selectedShotIds.value = selected ? shots.value.map(shot => shot.id) : [];
}
function selectVideoBoard(id: string, selected: boolean) {
  const source = sourceVideoBoardMap.value.get(id);
  if (source) void sourceVideoControls.value?.selectShots([source.index], selected);
  else toggleShotSelection(id, selected);
}
function sourceBoardStatus(id: string) {
  const source = sourceVideoBoardMap.value.get(id)?.source;
  return source?.taskId ? sourceVideoControls.value?.busy ? "生成中" : "待核查" : source?.proof ? "已生成" : source?.candidate ? "待合成" : "待生成";
}
function openSourceBoardDetails(id: string, number: number) {
  const record = sourceVideoBoardMap.value.get(id);
  if (record) sourceVideoControls.value?.openDetails(record.index, number);
}
function openEpisodeExport() {
  if (legacySourceProduction.value) void sourceVideoControls.value?.exportEpisode();
  else { error.value = ""; exportDialogVisible.value = true; }
}
watch(seriesStage, stage => {
  if (stage === "video" && legacySourceProduction.value) sceneProgressVisible.value = false;
});
const reaVideoEpisode = computed(() => !!project.value?.sourceVideoMode && selectedEpisode.value?.sourceVideo?.analysisMode === "reaVideo");
const originalAudioRange = computed<[number, number] | undefined>(() => {
  const index = scenes.value.find(scene => scene.id === selectedSceneId.value)?.sourceShot;
  const shot = index === undefined ? undefined : selectedEpisode.value?.sourceVideo?.shots[index];
  if (shot) return [shot.start, shot.end];
});
const outlineReady = computed(() => !!selectedEpisode.value?.confirmed
  || (!reaVideoEpisode.value && !!selectedEpisode.value?.sourceVideo?.shots.length));

const assetsReady = computed(() => !!selectedEpisode.value?.scenesConfirmed && !!project.value && episodeAssets(project.value, selectedId.value).some(asset => asset.kind === "character" || asset.kind === "scene"));
const canContinueToVideo = computed(() => {
  const episode = selectedEpisode.value;
  if (project.value?.sourceVideoMode) return assetsReady.value || (legacySourceProduction.value && !!project.value.sourceVideoRole && !!episode?.sourceVideo?.shots.length);
  return !!episode?.scenesConfirmed && !!project.value?.assets?.some(asset =>
    (asset.kind === "character" || asset.kind === "scene") && asset.episodeIds?.includes(episode.id));
});
function stageForEpisode(episode: SeriesProject["episodes"][number] | undefined): SeriesStage {
  if (!project.value?.sourceVideoMode) return availableStage(episode, scriptMode.value, project.value?.episodesLocked === true);
  if (!episode?.sourceVideo) return "script";
  if (episode.sourceVideo.analysisMode === "reaVideo") return availableStage(episode, "single", false);
  if (!episode.sourceVideo.shots.length) return "outline";
  return episode.productionStarted || project.value.sourceVideoRole ? "video" : "assets";
}
const unlockedStage = computed(() => stageForEpisode(selectedEpisode.value));
let sourceVideoBusy = false;
function sourceWorking(value: boolean) {
  sourceVideoBusy = value;
  busy.value = value;
}
async function commitSourceVideo(directory: string, next: SeriesProject) {
  if (!project.value?.sourceVideoMode || project.value.id !== next.id) throw new Error("剧集已切换，请重新打开");
  const previous = selectedEpisode.value?.scenes;
  await persist(next, directory);
  const saved = selectedEpisode.value?.scenes;
  if (!sameStoredValue(previous ?? [], saved ?? [])) {
    scenes.value = (saved ?? []).map(scene => ({ ...scene, characters: [...scene.characters] }));
  }
  await nextTick();
}
watch(unlockedStage, stage => { if (stageOrder.indexOf(seriesStage.value) > stageOrder.indexOf(stage)) seriesStage.value = stage; });
const orderedEpisodes = computed(() => [...(project.value?.episodes ?? [])].sort((a, b) => a.number - b.number));
function rememberedEpisode(current: SeriesProject | undefined) {
  return current?.episodes.find(episode => episode.id === current.currentEpisodeId)
    ?? current?.episodes.reduce<SeriesProject["episodes"][number] | undefined>((first, episode) =>
      !first || episode.number < first.number ? episode : first, undefined);
}
let loadSequence = 0;
function applySeriesProject(result: Awaited<ReturnType<ReturnType<typeof seriesStorage>["load"]>>, path: string) {
  sceneProgressVisible.value = false;
  locallyChangedEpisodes.clear();
  deferredScriptBoardEpisodes.clear();
  overviewDirty = false;
  project.value = result.project; snapshot.value = result.snapshot; activeSeriesPath.value = path;
  const config = result.project.videoConfig, autoConfig = result.project.autoRunConfig;
  videoConfigPending.value = false;
  videoKey.value = config ? getNodeModelKey(config) : autoConfig?.videoModel || "";
  chooseAvailableVideoModel(videoModelOptions.value);
  const resolution = config?.resolution ?? autoConfig?.videoResolution;
  const ratio = config?.ratio ?? autoConfig?.videoRatio;
  videoSettings.value.resolution = videoResolutions.value.length && (!resolution || !videoResolutions.value.includes(resolution))
    ? videoResolutions.value[0]! : resolution ?? "";
  videoSettings.value.ratio = videoRatios.value.length && (!ratio || !videoRatios.value.includes(ratio))
    ? videoRatios.value[0]! : ratio ?? "9:16";
  batchConcurrency.value = config?.concurrency ?? autoConfig?.videoConcurrency ?? 2;
  const fullSource = result.project.sources.find(source => source.id === result.project.scriptSourceId);
  sourceName.value = result.project.scriptMode === "full" ? fullSource?.name ?? "" : "";
  sourceText.value = result.project.scriptMode === "full" ? fullSource?.text ?? "" : "";
  scriptPasting.value = false; visualStyleDraft.value = result.project.visualStyle ?? "";
  draftEpisodes.value = structuredClone(result.project.splitDraft?.episodes ?? []);
  assetDrafts.value = structuredClone(result.project.assets ?? []);
  episodeNumber.value = Math.max(0, ...result.project.episodes.map(episode => episode.number)) + 1;
  selectedId.value = ""; episodeTitle.value = ""; episodeScript.value = ""; scenes.value = []; shots.value = []; selectedShotIds.value = []; selectedSceneId.value = ""; seriesStage.value = "script";
}
function seriesSelectionKey(directory: string) { return `toonflow:seriesProject:${directory}`; }
function rememberSeriesProject(directory: string, path: string) { try { localStorage.setItem(seriesSelectionKey(directory), path); } catch { /* 存储不可用时仍可使用项目 */ } }
function lastSeriesProject(directory: string) { try { return localStorage.getItem(seriesSelectionKey(directory)) ?? ""; } catch { return ""; } }
watch(() => workspace.project?.directory, async directory => {
  const sequence = ++loadSequence;
  if (sourceVideoBusy) sourceWorking(false);
  project.value = undefined; snapshot.value = undefined; activeSeriesPath.value = ""; seriesProjects.value = []; sourceName.value = ""; sourceText.value = ""; scriptPasting.value = false; visualStyleDraft.value = ""; missing.value = false; error.value = ""; selectedId.value = ""; draftEpisodes.value = []; scenes.value = []; shots.value = []; assetDrafts.value = [];
  if (!directory) return;
  loading.value = true;
  try {
    const entries = await listSeriesProjects(directory);
    if (sequence !== loadSequence) return;
    seriesProjects.value = entries;
    const available = entries;
    if (!available.length) { missing.value = true; return; }
    const selected = available.find(item => item.path === lastSeriesProject(directory)) ?? available[0]!;
    const result = await seriesStorage(directory, selected.path).load();
    if (sequence === loadSequence) { applySeriesProject(result, selected.path); rememberSeriesProject(directory, selected.path); }
  } catch (cause) { if (sequence === loadSequence) error.value = cause instanceof Error ? cause.message : "读取剧集项目失败"; }
  finally { if (sequence === loadSequence) loading.value = false; }
  if (sequence === loadSequence) await restoreEpisodeSelection();
}, { immediate: true });
watch([() => getCanvas?.()?.id, () => rememberedEpisode(project.value)?.id], restoreEpisodeSelection);
async function restoreEpisodeSelection() {
  const episode = rememberedEpisode(project.value);
  if ((project.value?.sourceVideoMode || getCanvas?.()) && episode && !loading.value && !busy.value && !selectedId.value) {
    await selectEpisode(episode.id, { activate: props.active, remember: false });
  }
}

function hasUnsavedSeriesEdits() {
  const episode = selectedEpisode.value, current = project.value;
  const source = current?.sources.find(item => item.id === current.scriptSourceId);
  return !!episode && (episodeTitle.value !== episode.title || episodeScript.value !== episode.script || sceneEditsDirty() || shotEditsDirty())
    || !!current && (JSON.stringify(assetDrafts.value) !== JSON.stringify(current.assets ?? []) || visualStyleDraft.value !== (current.visualStyle ?? "") || JSON.stringify(draftEpisodes.value) !== JSON.stringify(current.splitDraft?.episodes ?? []))
    || scriptMode.value === "full" && (sourceText.value !== (source?.text ?? "") || sourceName.value !== (source?.name ?? ""));
}
async function confirmSeriesSwitch() {
  await flushSceneSave();
  await flushAssetSaves();
  if (!hasUnsavedSeriesEdits()) return true;
  return ElMessageBox.confirm("当前剧集项目有未保存的修改，切换后将丢失。是否继续？", "未保存的修改", { type: "warning" }).then(() => true, () => false);
}
async function openSeriesProject(path: string) {
  const directory = workspace.project?.directory;
  if (!directory || !path || path === activeSeriesPath.value || busy.value || loading.value || autoRunning.value) return;
  const currentPath = activeSeriesPath.value;
  const preferredStage = selectedEpisode.value ? seriesStage.value : undefined;
  loading.value = true;
  let switching = false;
  try {
    if (!await confirmSeriesSwitch() || workspace.project?.directory !== directory || activeSeriesPath.value !== currentPath || busy.value) return;
    switching = true;
    busy.value = true; error.value = "";
    const storage = seriesStorage(directory, path);
    const result = await storage.load();
    if (workspace.project?.directory !== directory) throw new Error("工作区已切换，请重新打开剧集项目");
    const episode = rememberedEpisode(result.project);
    const target = episode && !result.project.sourceVideoMode ? await openEpisodeCanvas(directory, result.project, episode, async canvasPath => {
      const next = setEpisodeCanvas(result.project, episode.id, canvasPath);
      const revision = await storage.save(next, result.snapshot);
      result.project = next;
      result.snapshot = { ...result.snapshot, revision };
    }, true) : undefined;
    applySeriesProject(result, path);
    rememberSeriesProject(directory, path);
    missing.value = false;
    if (episode) await displayEpisode(directory, episode, target, preferredStage);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "打开剧集项目失败"; }
  finally {
    if (switching) busy.value = false;
    loading.value = false;
  }
}
async function promptNewSeriesProject(sourceVideoMode = false) {
  const directory = workspace.project?.directory, path = activeSeriesPath.value;
  if (!directory || busy.value || autoRunning.value || seriesCreateDialogOpen.value) return;
  seriesCreateDialogOpen.value = true;
  try {
    if (!await confirmSeriesSwitch()) return;
    const result = await ElMessageBox.prompt("输入剧集项目名称", sourceVideoMode ? "新建视频剧集" : "新建剧集项目", { confirmButtonText: "创建", cancelButtonText: "取消", inputPlaceholder: "例如：雨夜便利店", inputValidator: value => !!value?.trim() || "请输入名称" }).catch(() => null);
    if (!result || workspace.project?.directory !== directory || activeSeriesPath.value !== path) return;
    await createSeries(result.value.trim(), directory, sourceVideoMode);
  } finally { seriesCreateDialogOpen.value = false; }
}
async function createSeries(name: string, directory: string, sourceVideoMode = false) {
  if (!name || busy.value || workspace.project?.directory !== directory) return;
  busy.value = true; error.value = "";
  try {
    const next = createSeriesProject(name);
    if (sourceVideoMode) next.sourceVideoMode = true;
    let path = await newSeriesProjectPath(directory, name);
    for (let attempt = 0; ; attempt++) {
      try { await seriesStorage(directory, path).create(next); break; }
      catch (cause) {
        if (attempt >= 4 || !axios.isAxiosError(cause) || cause.response?.data?.data?.code !== "EEXIST") throw cause;
        path = await newSeriesProjectPath(directory, name);
      }
    }
    const result = await seriesStorage(directory, path).load();
    if (workspace.project?.directory === directory) {
      applySeriesProject(result, path); seriesProjects.value = [{ path, title: result.project.title }, ...seriesProjects.value];
      rememberSeriesProject(directory, path); missing.value = false;
    }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "创建剧集项目失败"; }
  finally { busy.value = false; }
  if (!error.value && project.value && !project.value.episodes.length) await addEmptyEpisode();
}
async function deleteSeriesProject() {
  const directory = workspace.project?.directory, current = project.value, path = activeSeriesPath.value, previous = snapshot.value;
  if (!directory || !current || !path || !previous || busy.value || autoRunning.value) return;
  if (current.assets?.some(asset => asset.imageTask?.state === "pending") || current.episodes.some(episode => episode.exportTask?.state === "pending" || episode.shots?.some(shot => shot.videoTask?.state === "pending"))) { error.value = "项目存在待核查任务，请先处理后再删除"; return; }
  const approved = await ElMessageBox.confirm(`删除剧集项目「${current.title}」？已生成的画布与素材文件将保留。`, "删除剧集项目", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" }).then(() => true, () => false);
  if (!approved || project.value !== current || activeSeriesPath.value !== path || workspace.project?.directory !== directory) return;
  busy.value = true; error.value = "";
  try {
    const storage = seriesStorage(directory, path), latest = await storage.load();
    if (latest.snapshot.revision !== previous.revision) throw new Error("剧集项目已在其他位置修改，请重新打开后再删除");
    await storage.remove();
    seriesProjects.value = seriesProjects.value.filter(item => item.path !== path);
    project.value = undefined; snapshot.value = undefined; activeSeriesPath.value = ""; selectedId.value = ""; scenes.value = []; shots.value = []; assetDrafts.value = [];
    missing.value = !seriesProjects.value.length;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "删除剧集项目失败"; }
  finally { busy.value = false; }
  const available = seriesProjects.value[0];
  if (!error.value && available) await openSeriesProject(available.path);
}

async function changeScriptMode(value: string | number | boolean | undefined) {
  if ((value !== "single" && value !== "full") || scriptModeLocked.value || busy.value) return;
  if (episodeTitle.value !== (selectedEpisode.value?.title ?? "") || episodeScript.value !== (selectedEpisode.value?.script ?? "")) { error.value = "请先保存本集剧本修改"; return; }
  await runChange("正在切换剧本方案…", async current => ({ ...current, scriptMode: value }));
  if (!error.value) { const source = project.value?.sources.find(item => item.id === project.value?.scriptSourceId); sourceName.value = value === "full" ? source?.name ?? "" : project.value?.sources.find(item => item.id === selectedEpisode.value?.sourceId)?.name ?? ""; sourceText.value = value === "full" ? source?.text ?? "" : ""; scriptPasting.value = false; }
}
async function saveFullScript() {
  if (scriptMode.value !== "full" || busy.value) return;
  await runChange("正在保存剧本…", async current => {
    const id = current.scriptSourceId ?? crypto.randomUUID();
    const source = { id, name: sourceName.value || "粘贴的文本", text: sourceText.value, importedAt: current.sources.find(item => item.id === id)?.importedAt ?? new Date().toISOString() };
    return { ...current, scriptSourceId: id, sources: current.sources.some(item => item.id === id) ? current.sources.map(item => item.id === id ? source : item) : [...current.sources, source] };
  });
}
async function addEmptyEpisode() {
  if (busy.value || !project.value) return;
  if (scriptMode.value === "full" && !project.value.scriptSourceId) { await saveFullScript(); if (error.value) return; }
  let id = "";
  await runChange("正在新建分集…", async current => {
    const number = Math.max(0, ...current.episodes.map(episode => episode.number)) + 1;
    const sourceId = scriptMode.value === "full" ? current.scriptSourceId! : crypto.randomUUID();
    id = crypto.randomUUID();
    const sources = scriptMode.value === "full" ? current.sources : [...current.sources, { id: sourceId, name: "粘贴的文本", text: "", importedAt: new Date().toISOString() }];
    return { ...current, sources, episodes: [...current.episodes, { id, number, title: `第 ${number} 集`, script: "", sourceId }] };
  });
  if (!error.value && id) await selectEpisode(id);
}
async function clearScript() {
  scriptPasting.value = false; sourceName.value = "";
  if (scriptMode.value === "single") { episodeScript.value = ""; await saveEpisode(false); }
  else { sourceText.value = ""; await saveFullScript(); }
}
async function splitFullScript() {
  if (!sourceText.value.trim() || busy.value) return;
  const marker = /^[ \t　#]*[【\[（(]?[ \t　]*(?:第[ \t　]*[0-9０-９零一二三四五六七八九十百千两壹贰叁肆伍陆柒捌玖拾]+[ \t　]*[集話话]|(?:episode|ep)\.?[ \t　.:：\-]*[（(]?[0-9]+[）)]?)[ \t　]*[】\]）)]?[ \t　]*[:：\-—–·、，,．.。~～ \t　]*([^\n]*)[ \t]*$/gim;
  const matches = [...sourceText.value.matchAll(marker)];
  if (!matches.length) { error.value = "未识别到「第N集 / Episode N」标记，无法自动分集"; return; }
  const existing = project.value?.episodes ?? [];
  const reusable = existing.length === 1 && !existing[0]?.script.trim() ? existing[0] : undefined;
  if (existing.some(item => item.scenes?.length || item.shots?.length || (item.canvasPath && item.id !== reusable?.id)) || project.value?.assets?.some(asset => asset.episodeIds?.some(id => existing.some(item => item.id === id)))) { error.value = "已有分集包含画布或制作内容，不能自动覆盖；请手动编辑分集"; return; }
  if (project.value?.episodes.some(item => item.script.trim())) {
    const approved = await ElMessageBox.confirm("自动分集会替换当前分集大纲，是否继续？", "自动分集", { type: "warning" }).then(() => true, () => false);
    if (!approved) return;
  }
  await saveFullScript(); if (error.value || !project.value?.scriptSourceId) return;
  const ids: string[] = [];
  await runChange("正在按标题分集…", async current => {
    const sourceId = current.scriptSourceId!;
    const episodes = matches.map((match, index) => { const previous = index === 0 ? reusable : undefined; const id = previous?.id ?? crypto.randomUUID(); ids.push(id); return { ...previous, id, number: index + 1, title: match[1]?.trim() || `第 ${index + 1} 集`, summary: "", script: sourceText.value.slice(index ? match.index : 0, matches[index + 1]?.index ?? sourceText.value.length).trim(), sourceId }; });
    return { ...current, episodes, episodesLocked: false };
  });
  if (!error.value && ids[0]) {
    const selected = project.value?.episodes.find(episode => episode.id === selectedId.value);
    if (selected?.id === ids[0]) { episodeTitle.value = selected.title; episodeScript.value = selected.script; }
    await selectEpisode(ids[0]);
  }
}
async function saveFullEpisode(id: string, change: { title?: string; summary?: string; script?: string }) {
  await runChange("正在保存分集…", async current => updateEpisode(current, id, change));
  if (!error.value && id === selectedId.value) { const episode = project.value?.episodes.find(item => item.id === id); if (episode) { episodeTitle.value = episode.title; episodeScript.value = episode.script; refreshShots(id); } }
}
async function removeFullEpisode(id: string) {
  const initial = project.value, directory = workspace.project?.directory, path = activeSeriesPath.value;
  const episode = initial?.episodes.find(item => item.id === id);
  if (!initial || !directory || !episode || busy.value) return;
  const hasProduction = (current: SeriesProject, item: SeriesProject["episodes"][number]) =>
    item.scenes?.length || item.shots?.length || current.assets?.some(asset => asset.episodeIds?.includes(item.id));
  const protectedMessage = "该集已有制作内容，请先检查后再删除";
  if (hasProduction(initial, episode)) { error.value = protectedMessage; return; }
  const approved = await ElMessageBox.confirm(`确定删除第 ${episode.number} 集？`, "删除分集", { type: "warning" }).then(() => true, () => false);
  if (!approved || busy.value || workspace.project?.directory !== directory || activeSeriesPath.value !== path || project.value?.id !== initial.id) return;
  await runChange("正在删除分集…", async current => {
    const latest = current.episodes.find(item => item.id === id);
    if (!latest) throw new Error("分集不存在");
    if (hasProduction(current, latest)) throw new Error(protectedMessage);
    const episodes = current.episodes.filter(item => item.id !== id);
    const currentEpisodeId = selectedId.value === id || current.currentEpisodeId === id
      ? orderedEpisodes.value.find(item => item.id !== id)?.id
      : current.currentEpisodeId;
    return { ...current, episodes, currentEpisodeId };
  });
  if (error.value || selectedId.value !== id || workspace.project?.directory !== directory || activeSeriesPath.value !== path || project.value?.id !== initial.id) return;
  const next = project.value.episodes.find(item => item.id === project.value?.currentEpisodeId);
  if (next) await displayEpisode(directory, next, undefined, "script");
  else { selectedId.value = ""; episodeTitle.value = ""; episodeScript.value = ""; scenes.value = []; shots.value = []; }
}
function saveScriptOnBlur(event: FocusEvent) {
  if (event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-script-confirm], [data-script-optimize]")) return;
  if (scriptMode.value === "single") void saveEpisode(false);
  else void saveFullScript();
}
// 优化以一集为单位，且只在确认之前：单集模式优化当前集，整本模式在分集卡片上逐集优化。
async function optimizeScript(fullEpisodeId?: string) {
  const directory = workspace.project?.directory, path = activeSeriesPath.value;
  if (busy.value || !project.value || project.value.sourceVideoMode || !directory) return;
  const mode = scriptMode.value, episodeId = selectedId.value, sequence = loadSequence;
  if (fullEpisodeId ? mode !== "full" || project.value.episodesLocked : mode !== "single" || selectedEpisode.value?.confirmed) return;
  const savedScript = () => project.value?.episodes.find(item => item.id === fullEpisodeId)?.script ?? "";
  const original = fullEpisodeId ? savedScript() : episodeScript.value;
  if (!original.trim()) return;
  const stillCurrent = () => workspace.project?.directory === directory && activeSeriesPath.value === path && loadSequence === sequence && scriptMode.value === mode
    && (fullEpisodeId ? !project.value?.episodesLocked && savedScript() === original : selectedId.value === episodeId && episodeScript.value === original);
  let optimized = "";
  optimizingEpisodeId.value = fullEpisodeId ?? "";
  busy.value = true; optimizingScript.value = true; error.value = ""; progress.value = "正在优化剧本…";
  try {
    const identity = selectedModel(optimizationModel.value);
    sceneProgressTitle.value = "优化剧本"; sceneProgressText.value = ""; sceneProgressUsage.value = "";
    sceneProgressState.value = "running"; sceneProgressVisible.value = true;
    optimized = await optimizeScriptText(original, input => ai.generate({ ...identity, ...input, onEvent: event => {
      if (!stillCurrent()) return;
      if (event.type === "usage") sceneProgressUsage.value = `输入 ${event.input} · 输出 ${event.output} tokens`;
      if (event.type === "text" && event.delta) {
        sceneProgressText.value += event.delta;
        void nextTick(() => { if (sceneProgressBody.value) sceneProgressBody.value.scrollTop = sceneProgressBody.value.scrollHeight; });
      }
    } }), async text => {
      if (!stillCurrent()) throw new Error("当前剧本已切换或修改，未替换正文");
      const folder = "assets/series/prompts";
      await ensureSeriesFolders(directory, folder);
      const backupPath = `${folder}/scriptOriginal${crypto.randomUUID()}.md`;
      await useWorkspaceFiles(directory).write(backupPath, text, true);
    });
    if (!stillCurrent()) { optimized = ""; return; }
    if (!fullEpisodeId) episodeScript.value = optimized;
    sceneProgressText.value = optimized;
    sceneProgressState.value = "done";
    if (!fullEpisodeId) ElMessage.success("剧本已优化并回填，原稿已备份。检查后可确认进入下一步。");
  } catch (cause) {
    if (stillCurrent()) {
      error.value = cause instanceof Error ? cause.message : "剧本优化失败，原文已保留";
      sceneProgressState.value = "failed";
      ElMessage.error(error.value);
    }
  } finally { optimizingScript.value = false; optimizingEpisodeId.value = ""; busy.value = false; progress.value = ""; }
  if (!fullEpisodeId || !optimized) return;
  await saveFullEpisode(fullEpisodeId, { script: optimized });
  if (!error.value) ElMessage.success("本集剧本已优化并保存，原稿已备份。");
}
async function confirmScriptPage() {
  if (scriptMode.value === "single") {
    const preferredStage = selectedEpisode.value?.confirmed ? seriesStage.value : "outline";
    await saveEpisode(true);
    if (!error.value) {
      seriesStage.value = preferredStage;
      await prepareConfirmedCanvases();
      if (!error.value) await selectEpisode(selectedId.value, { activate: true, preferredStage });
    }
    return;
  }
  const directory = workspace.project?.directory, path = activeSeriesPath.value;
  await saveFullScript();
  const first = orderedEpisodes.value[0];
  if (error.value || !directory || !first || workspace.project?.directory !== directory || activeSeriesPath.value !== path) return;
  const preferredStage = project.value?.episodesLocked && selectedId.value === first.id ? seriesStage.value : undefined;
  await runChange("正在确认分集…", async current => ({ ...current, currentEpisodeId: first.id, episodesLocked: true,
    episodes: current.episodes.map(episode => ({ ...episode, confirmed: true })) }));
  const confirmed = project.value?.episodes.find(episode => episode.id === first.id);
  if (error.value || !confirmed?.confirmed || workspace.project?.directory !== directory || activeSeriesPath.value !== path) return;
  await displayEpisode(directory, confirmed, undefined, preferredStage);
  void prepareConfirmedCanvases(first.id);
}
async function readScriptFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value) return;
  if (file.size > 5 * 1024 * 1024) { error.value = "剧本文件不能超过 5 MiB"; return; }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (!text.trim()) throw new Error("剧本文件为空");
    if (text.includes("\0")) throw new Error("剧本文件包含无效的空字符");
    sourceName.value = file.name; scriptPasting.value = true; error.value = "";
    if (scriptMode.value === "single") { episodeScript.value = text; await saveEpisode(false); }
    else { sourceText.value = text; await saveFullScript(); }
  } catch (cause) { error.value = cause instanceof TypeError ? "文件不是有效的 UTF-8 文本，请转换编码后重试" : cause instanceof Error ? cause.message : "读取剧本文件失败"; }
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  try { return JSON.parse(match ? match[1]! : trimmed); }
  catch { throw new Error("模型未返回有效 JSON，草稿没有保存，请重试或更换模型"); }
}
async function persist(next: SeriesProject, directory: string, trackDraftChanges = true) {
  if (!snapshot.value || workspace.project?.directory !== directory) throw new Error("工作区已切换，请重新打开剧集项目");
  const previous = snapshot.value, path = activeSeriesPath.value;
  if (!path) throw new Error("请先选择剧集项目");
  const revision = await seriesStorage(directory, path).save(next, previous);
  if (workspace.project?.directory !== directory || activeSeriesPath.value !== path) throw new Error("工作区已切换，请重新打开剧集项目查看保存结果");
  applySavedSeries(next, { ...previous, revision }, trackDraftChanges);
}
function applySavedSeries(next: SeriesProject, saved: NonNullable<typeof snapshot.value>, trackDraftChanges: boolean) {
  const episode = selectedEpisode.value;
  const clean = episode && !shotEditsDirty();
  const previousProject = project.value;
  if (trackDraftChanges && previousProject?.id === next.id) {
    const assetsChanged = !sameStoredValue(previousProject.assets, next.assets);
    for (const current of next.episodes) {
      const previous = previousProject.episodes.find(item => item.id === current.id);
      if (assetsChanged || !sameStoredValue(previous, current)) locallyChangedEpisodes.add(current.id);
    }
  }
  project.value = next;
  snapshot.value = saved;
  const path = activeSeriesPath.value;
  if (seriesProjects.value.some(item => item.path === path)) {
    seriesProjects.value = [{ path, title: next.title }, ...seriesProjects.value.filter(item => item.path !== path)];
  }
}
function sameStoredValue(left: unknown, right: unknown) {
  // Compare the persisted values without treating property order or omitted optional fields as edits.
  return isEqual(JSON.parse(JSON.stringify(left ?? null)), JSON.parse(JSON.stringify(right ?? null)));
}
async function persistRecoverable(next: SeriesProject, directory: string, trackDraftChanges = true) {
  const baseline = project.value, path = activeSeriesPath.value;
  try { await persist(next, directory, trackDraftChanges); }
  catch (cause) {
    if (!baseline || workspace.project?.directory !== directory || activeSeriesPath.value !== path) throw cause;
    let latest: Awaited<ReturnType<ReturnType<typeof seriesStorage>["load"]>>;
    try { latest = await seriesStorage(directory, path).load(); } catch { throw cause; }
    if (workspace.project?.directory !== directory || activeSeriesPath.value !== path || project.value !== baseline) throw cause;
    if (sameStoredValue(latest.project, next)) { applySavedSeries(latest.project, latest.snapshot, trackDraftChanges); return; }
    if (!sameStoredValue(latest.project, baseline)) throw new Error("项目已在其他位置修改，请重新打开后检查画布关联");
    snapshot.value = latest.snapshot;
    await persist(next, directory, trackDraftChanges);
  }
}
function pendingCanvasNodeKey(directory: string, episodeId: string, canvasId: string, kind: string, identity: string) {
  return `toonflow:pendingCanvasNode:${JSON.stringify([directory, activeSeriesPath.value, episodeId, canvasId, kind, identity])}`;
}
async function recoverableCanvasNode(directory: string, episodeId: string, canvas: CanvasContext, kind: string, identity: string, args: { type: string; position: { x: number; y: number }; label: string }) {
  const key = pendingCanvasNodeKey(directory, episodeId, canvas.id, kind, identity);
  let stored: string | null;
  try { stored = localStorage.getItem(key); } catch { throw new Error("本机恢复记录不可用，未创建画布节点"); }
  if (stored !== null) {
    let record: { nodeId?: string };
    try { record = z.object({ nodeId: z.string().min(1).optional() }).strict().parse(JSON.parse(stored)); }
    catch { throw new Error("待恢复节点记录无效，请检查画布"); }
    if (!record.nodeId) throw new Error("节点创建结果不明，请检查画布后再同步");
    const observed = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [record.nodeId], fields: ["type"] } });
    const node = z.object({ nodes: z.array(z.object({ id: z.string(), type: z.string() }).passthrough()).length(1) }).passthrough().parse(observed).nodes[0]!;
    if (node.id !== record.nodeId || node.type !== args.type) throw new Error("待恢复节点与原画布不一致，请检查画布");
    return { nodeId: record.nodeId, key };
  }
  try { localStorage.setItem(key, "{}"); if (localStorage.getItem(key) !== "{}") throw new Error(); }
  catch { throw new Error("本机恢复记录不可用，未创建画布节点"); }
  let result: unknown;
  try { result = await canvas.call({ name: "addNode", args }); }
  catch { throw new Error("节点创建结果不明，请检查画布后再同步"); }
  const nodeId = z.object({ node: z.object({ id: z.string().min(1) }).passthrough() }).passthrough().parse(result).node.id;
  try { localStorage.setItem(key, JSON.stringify({ nodeId })); }
  catch { throw new Error(`节点 ${nodeId} 已创建，但本机恢复记录写入失败，请检查画布`); }
  return { nodeId, key };
}
function clearPendingCanvasNode(key: string) { try { localStorage.removeItem(key); } catch { /* 已保存的关联仍可使用 */ } }
function reconcilePendingCanvasNode(directory: string, episodeId: string, canvasId: string, kind: string, identity: string, nodeId: string) {
  const key = pendingCanvasNodeKey(directory, episodeId, canvasId, kind, identity);
  let raw: string | null;
  try { raw = localStorage.getItem(key); } catch { throw new Error("本机恢复记录不可用，请稍后重试"); }
  if (raw === null) return;
  let recorded: { nodeId?: string };
  try { recorded = z.object({ nodeId: z.string().min(1).optional() }).strict().parse(JSON.parse(raw)); }
  catch { throw new Error("待恢复节点记录无效，请检查画布"); }
  if (recorded.nodeId !== nodeId) throw new Error("待恢复节点与已有画布关联不一致，请检查画布");
  clearPendingCanvasNode(key);
}

async function ensureEpisodeCanvas(directory: string, episode: SeriesProject["episodes"][number], savePath: (path: string) => Promise<void>, prepare = false) {
  if (episode.canvasPath) return episode.canvasPath;
  if (!episode.confirmed && !prepare) return;
  const path = episodeCanvasPath(episode.number);
  await ensureSeriesCanvasFile(directory, path);
  await savePath(path);
  return path;
}

async function openEpisodeCanvas(directory: string, current: SeriesProject, episode: SeriesProject["episodes"][number], savePath: (path: string) => Promise<void>, activate = false) {
  const path = await ensureEpisodeCanvas(directory, episode, savePath, !!current.overviewCanvases);
  if (!path) return;
  if (!activate) return (await getSeriesCanvasAt(directory, path)).canvas;
  return activateEpisodeCanvas(directory, path);
}
async function activateEpisodeCanvas(directory: string, path: string) {
  const active = getCanvas?.();
  if (!active) throw new Error("画布尚未准备好，请稍后重试");
  if (active.id !== path) await active.call({ name: "switchCanvas", args: { canvasId: path } });
  const target = getCanvas?.();
  if (workspace.project?.directory !== directory || !target || target.id !== path) throw new Error("画布切换未完成，请稍后重试");
  return target;
}

let restoreCanvasOnEntry = false;
watch(() => props.active, active => {
  restoreCanvasOnEntry = active;
  if (active) {
    deferredScriptBoardEpisodes.clear();
    const episode = selectedEpisode.value;
    if (!project.value?.sourceVideoMode && episode?.shots?.some(shot => !shot.canvas)) {
      locallyChangedEpisodes.add(episode.id);
      scheduleDraftSync();
    }
    void restoreSeriesCanvas();
  }
});
watch([busy, loading, autoRunning, () => selectedEpisode.value?.canvasPath], restoreSeriesCanvas);
async function restoreSeriesCanvas() {
  const directory = workspace.project?.directory, path = selectedEpisode.value?.canvasPath;
  if (project.value?.sourceVideoMode || !restoreCanvasOnEntry || !props.active || busy.value || loading.value || autoRunning.value || !directory || !path || !getCanvas?.()) return;
  restoreCanvasOnEntry = false;
  if (getCanvas?.()?.id === path) return;
  busy.value = true;
  try { await activateEpisodeCanvas(directory, path); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "无法打开记住的分集画布"; }
  finally { busy.value = false; }
}

async function displayEpisode(directory: string, episode: SeriesProject["episodes"][number], target: CanvasContext | undefined, preferredStage?: SeriesStage) {
  const id = episode.id;
  if (!selectedId.value && !project.value?.sourceVideoMode && episode.shots?.some(shot => !shot.canvas)) locallyChangedEpisodes.add(id);
  if (scriptMode.value === "single") { sourceName.value = project.value?.sources.find(source => source.id === episode.sourceId)?.name ?? ""; scriptPasting.value = false; }
  if (selectedId.value !== id) sceneProgressVisible.value = false;
  selectedId.value = id; episodeTitle.value = episode.title; episodeScript.value = episode.script; scenes.value = (episode.scenes ?? []).map(scene => ({ ...scene, characters: [...scene.characters] })); shots.value = (episode.shots ?? []).map(shot => ({ ...shot, ...(shot.assetRefs ? { assetRefs: shot.assetRefs.map(ref => ({ ...ref })) } : {}) })); selectedSceneId.value = scenes.value[0]?.id ?? "";
  const latest = stageForEpisode(episode);
  seriesStage.value = preferredStage && stageOrder.indexOf(preferredStage) <= stageOrder.indexOf(latest) ? preferredStage : latest;
  if (target && locallyChangedEpisodes.has(id)) {
    await syncEpisodeAssets(directory, id, target, false);
    await recoverLegacyReferenceText(directory, episode.id, target);
  }
  refreshShots(id);
}

async function selectEpisode(id: string, { activate = false, remember = true, preferredStage }: { activate?: boolean; remember?: boolean; preferredStage?: SeriesStage } = {}) {
  await flushSceneSave();
  const episode = project.value?.episodes.find(item => item.id === id);
  if (!episode) return;
  const previous = selectedEpisode.value;
  if (previous && (episodeTitle.value !== previous.title || episodeScript.value !== previous.script || JSON.stringify(scenes.value) !== JSON.stringify(previous.scenes ?? []) || shotEditsDirty())) {
    const leave = await ElMessageBox.confirm("当前集有未保存的修改，切换后将丢失。是否继续？", "未保存的修改", { type: "warning" }).then(() => true, () => false);
    if (!leave) return;
  }
  const directory = workspace.project?.directory, current = project.value;
  if (busy.value) return;
  if (!directory || !current) { error.value = "画布尚未准备好，请稍后重试"; return; }
  busy.value = true; error.value = ""; progress.value = "正在切换分集…";
  try {
    const target = current.sourceVideoMode ? undefined : await openEpisodeCanvas(directory, current, episode, path => {
      const latest = project.value;
      if (!latest || latest.id !== current.id) throw new Error("剧集项目已切换，请重新选择分集");
      return persistRecoverable(setEpisodeCanvas(latest, id, path), directory);
    }, activate);
    const latest = project.value;
    if (!latest || latest.id !== current.id || workspace.project?.directory !== directory) throw new Error("剧集项目已切换，请重新选择分集");
    if (remember && latest.currentEpisodeId !== id) await persistRecoverable({ ...latest, currentEpisodeId: id }, directory);
    await displayEpisode(directory, episode, target, preferredStage);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "切换分集失败"; }
  finally { busy.value = false; progress.value = ""; }
}
async function runChange(label: string, action: (current: SeriesProject, directory: string) => Promise<SeriesProject | void>) {
  const current = project.value, directory = workspace.project?.directory;
  if (!current || !directory || busy.value) return;
  busy.value = true; error.value = ""; progress.value = label;
  try {
    const next = await action(current, directory);
    if (next) await persist(next, directory);
  }
  catch (cause) { error.value = axios.isAxiosError(cause) && cause.response?.status === 409 ? "项目已在其他位置修改，请复制尚未保存的内容并重新打开项目。" : cause instanceof Error ? cause.message : "操作失败"; }
  finally { busy.value = false; progress.value = ""; }
}
function selectedModel(choice: SeriesLanguageModel | undefined = model.value) {
  if (!choice) throw new Error(chatgptModelNotice.value || "请先选择可用的语言模型");
  return getNodeModelIdentity(choice);
}
async function generateSplit(sourceId: string) {
  if (project.value?.splitDraft) {
    const ok = await ElMessageBox.confirm("生成新草稿会替换当前分集草稿，是否继续？", "替换草稿", { type: "warning" }).then(() => true, () => false);
    if (!ok) return;
  }
  await runChange("AI 正在生成分集草稿…", async current => {
    const source = current.sources.find(item => item.id === sourceId);
    if (!source) throw new Error("剧本来源不存在");
    const result = await ai.generate({ ...selectedModel(), systemPrompt: "你是剧集编剧。仅输出合法 JSON，不要 Markdown。不得增删改写原文或改变顺序。", prompt: `将以下完整剧本自然切分为多集。仅返回 {"episodes":[{"title":"集标题","start":"起始标记"}]}。第一集 start 必须为空字符串；从第二集起，start 是本集首段原文中连续的 4 至 160 个字符，必须逐字匹配、在整个原文中唯一且按出现顺序排列。不要输出剧本全文，系统会根据标记从原文切分。\n\n原文：\n${source.text}` });
    const next = splitFromMarkers(current, sourceId, parseJson(result.text));
    draftEpisodes.value = structuredClone(next.splitDraft!.episodes);
    return next;
  });
}
async function approveSplit() {
  await runChange("正在保存分集…", async current => {
    if (!current.splitDraft) throw new Error("分集草稿不存在");
    return confirmSplit(setSplitDraft(current, current.splitDraft.sourceId, { episodes: draftEpisodes.value }));
  });
  if (!error.value) { draftEpisodes.value = []; episodeNumber.value = Math.max(0, ...(project.value?.episodes ?? []).map(episode => episode.number)) + 1; }
}
async function saveSplit() {
  await runChange("正在保存草稿…", async current => {
    if (!current.splitDraft) throw new Error("分集草稿不存在");
    return setSplitDraft(current, current.splitDraft.sourceId, { episodes: draftEpisodes.value });
  });
}
async function discardSplit() {
  await runChange("正在丢弃草稿…", async current => { const { splitDraft: _draft, ...rest } = current; return rest; });
  if (!error.value) draftEpisodes.value = [];
}
async function saveEpisode(confirm: boolean) {
  const id = selectedId.value;
  if (sceneEditsDirty() || shotEditsDirty()) { error.value = "请先保存或放弃本集未保存的分场与分镜修改"; return; }
  await runChange("正在保存剧本…", async current => {
    if (!episodeTitle.value.trim() || (confirm && !episodeScript.value.trim())) throw new Error("标题和剧本不能为空");
    const updated = updateEpisode(current, id, { title: episodeTitle.value.trim(), script: episodeScript.value });
    const sourceId = selectedEpisode.value?.sourceId;
    const named = { ...updated, sources: updated.sources.map(source => source.id === sourceId && updated.episodes.filter(episode => episode.sourceId === sourceId).length === 1 ? { ...source, name: sourceName.value || "粘贴的文本", text: episodeScript.value } : source) };
    return confirm ? { ...updateEpisode(named, id, { confirmed: true }), scriptMode: "single" as const, episodesLocked: true } : named;
  });
  if (!error.value) refreshShots(id);
}
let sceneSaveTimer: ReturnType<typeof setTimeout> | undefined;
let sceneSaveInFlight: Promise<void> | undefined;
function scheduleSceneSave() {
  clearTimeout(sceneSaveTimer);
  sceneSaveTimer = setTimeout(() => { sceneSaveTimer = undefined; void flushSceneSave(); }, 700);
}
async function flushSceneSave() {
  clearTimeout(sceneSaveTimer); sceneSaveTimer = undefined;
  if (sceneSaveInFlight) await sceneSaveInFlight;
  if (!sceneEditsDirty()) return;
  if (busy.value) { scheduleSceneSave(); return; }
  sceneSaveInFlight = saveScenes(false);
  try { await sceneSaveInFlight; } finally { sceneSaveInFlight = undefined; }
}
onScopeDispose(() => { clearTimeout(sceneSaveTimer); });
function setSceneCharacters(scene: SeriesScene, value: string) {
  scene.characters = value.split(/[、,，]/).map(name => name.trim()).filter(Boolean);
  scheduleSceneSave();
}
function sceneEditsDirty() { return !!selectedEpisode.value && JSON.stringify(scenes.value) !== JSON.stringify(selectedEpisode.value.scenes ?? []); }
const shotDraftDirty = computed(shotEditsDirty);
function shotEditsDirty() {
  return !!selectedEpisode.value && !sameStoredValue(shots.value, selectedEpisode.value.shots ?? []);
}
const reaOutlineLifetime = new AbortController();
onScopeDispose(() => reaOutlineLifetime.abort());

async function generateVideoOutline() {
  await flushSceneSave();
  const episode = selectedEpisode.value;
  const source = episode?.sourceVideo;
  if (!episode || !source || !outlineReady.value || busy.value) return;
  if (sceneEditsDirty()) { error.value = "请先保存分场修改"; return; }
  if (episode.scenes?.length) {
    const ok = await ElMessageBox.confirm("重新反推会替换当前分场正文和镜头提示词，原有分场仍保存在项目历史里。", "重新生成分场", { type: "warning" }).then(() => true, () => false);
    if (!ok) return;
  }
  sceneProgressTitle.value = "生成分场";
  sceneProgressText.value = "正在读取原片切点和关键帧…";
  sceneProgressUsage.value = "";
  sceneProgressState.value = "running";
  sceneProgressVisible.value = true;
  const signal = reaOutlineLifetime.signal;
  if (!source.shots.length || source.shots.some(shot => !shot.keyframes)) {
    await runChange("rea-video 正在分析原片…", async (current, directory) => {
      const ranges = source.shots.length ? source.shots.map(({ start, end }) => ({ start, end })) : undefined;
      const result = await analyzeSourceVideo(directory, source.path, signal, ranges);
      if (ranges) {
        if (result.shots.length !== ranges.length || result.shots.some((shot, index) =>
          shot.index !== index + 1 || shot.start !== ranges[index]?.start || shot.end !== ranges[index]?.end)) {
          throw new Error("分析返回的时间段与已有镜头不一致");
        }
        const shots = source.shots.map((shot, index) => ({ ...shot, keyframes: result.shots[index]!.keyframes }));
        return updateEpisode(current, episode.id, { sourceVideo: { ...source, shots } });
      }
      const starts = result.shots.map((shot, index) => index === 0 ? 0 : shot.start);
      const shots = result.shots.map((shot, index) => {
        const start = starts[index]!, end = starts[index + 1] ?? source.duration;
        if (end <= start || end > source.duration || shot.end <= shot.start || (index > 0 && shot.index <= result.shots[index - 1]!.index)) throw new Error("rea-video 返回的切点超出原片范围");
        return { start, end, keyframes: shot.keyframes, selected: false };
      });
      return updateEpisode(current, episode.id, { sourceVideo: { ...source, shots } });
    });
    if (error.value) {
      sceneProgressText.value = error.value;
      sceneProgressState.value = "failed";
      return;
    }
  }
  const latest = selectedEpisode.value;
  if (latest?.id !== episode.id || !latest.sourceVideo?.shots.length) return;
  const frames = latest.sourceVideo.shots.map((shot, index) => {
    if (!shot.keyframes) throw new Error("原片没有对应的关键帧联系表，请重新导入");
    return { index: index + 1, start: shot.start, end: shot.end, keyframes: shot.keyframes };
  });
  let dialogueNotice = "";
  await runChange("正在转写原片对白并反推分场…", async (current, directory) => {
    const sourceVideo = latest.sourceVideo!;
    let speech: Awaited<ReturnType<typeof transcribeSourceDialogue>> | undefined;
    if (sourceVideo.analysisMode === "reaVideo") {
      sceneProgressText.value = "正在转写原片音轨，并按镜头时间对齐对白…";
      try {
        speech = await transcribeSourceDialogue(directory, sourceVideo.path, sourceVideo.offset, frames.map(({ start, end }) => ({ start, end })), signal);
        dialogueNotice = speech.hasAudio
          ? speech.dialogues.some(Boolean) ? "已回填原片对白，未确认的人物可试听后修订。" : "音轨中未识别出对白。"
          : "原片无音轨。";
      } catch (cause) {
        signal.throwIfAborted();
        dialogueNotice = `原片对白暂未转写：${cause instanceof Error ? cause.message : "语音识别失败"}。可核听原声补录。`;
      }
    }
    const drafts: SeriesScene[] = [];
    const previous = new Map((episode.scenes ?? []).map(scene => [scene.sourceShot, scene]));
    const identity = selectedModel();
    let style = "";
    const names = new Set<string>();
    for (let start = 0; start < frames.length; start += 6) {
      const batch = frames.slice(start, start + 6);
      sceneProgressText.value = "已识别 " + frames.length + " 个镜头。正在反推第 " + (start + 1) + "–" + (start + batch.length) + " 场…";
      const result = await ai.generate({
        ...identity, ...reverseScenePrompt(batch, [...names].join("、"), speech?.lines), directory, signal,
        references: batch.map(shot => ({ dataType: "IMAGE" as const, value: { url: shot.keyframes, mimeType: "image/jpeg" } })),
        onEvent: event => { if (event.type === "usage") sceneProgressUsage.value = "输入 " + event.input + " · 输出 " + event.output + " tokens"; },
      });
      const parsed = reaVideoSceneBatchSchema.parse(parseJson(result.text));
      const rows = new Map(parsed.scenes.map(scene => [scene.index, scene]));
      if (parsed.scenes.length !== batch.length || rows.size !== batch.length || batch.some(shot => !rows.has(shot.index))) throw new Error("模型返回的分场与原片镜头编号不一致，请重试");
      style ||= parsed.style;
      for (const item of batch) {
        const scene = rows.get(item.index)!;
        scene.characters.forEach(name => names.add(name));
        const sourceShot = item.index - 1;
        const prior = previous.get(sourceShot);
        const raw = speech?.dialogues[sourceShot];
        const lines = speech?.lines?.[sourceShot];
        const inferred = lines ? formatSourceDialogue(lines, scene.characters, scene.speakers) : raw;
        drafts.push({ id: prior?.id ?? crypto.randomUUID(), title: scene.title, summary: scene.summary, script: scene.script, characters: [...new Set(scene.characters)],
          sourceShot, reversePrompt: scene.reversePrompt, replacePerson: prior?.replacePerson ?? false,
          ...reconcileSourceDialogue(prior, raw, inferred) });
      }
    }
    const shots = sourceVideo.shots.map(shot => shot.optimizedPrompt ? { ...shot, optimizedPrompt: undefined } : shot);
    const updated = updateEpisode(current, episode.id, { scenes: drafts, sourceVideo: { ...sourceVideo, shots, hasAudio: speech?.hasAudio ?? sourceVideo.hasAudio } });
    return current.visualStyle?.trim() || !style ? updated : setVisualStyle(updated, style);
  });
  sceneProgressState.value = error.value ? "failed" : "done";
  sceneProgressText.value = error.value || `已反推 ${frames.length} 场。${dialogueNotice}检查分场正文后，可以确认大纲并提取资产。`;
  if (!error.value) {
    const saved = selectedEpisode.value?.scenes ?? [];
    scenes.value = saved.map(scene => ({ ...scene, characters: [...scene.characters] }));
    selectedSceneId.value = saved[0]?.id ?? "";
    visualStyleDraft.value = project.value?.visualStyle ?? "";
  }
}

async function generateScenes(signal?: AbortSignal, textChoice?: SeriesLanguageModel) {
  if (busy.value) return;
  await flushSceneSave();
  const episode = selectedEpisode.value;
  if (!episode || episode.sourceVideo || busy.value) return;
  if (sceneEditsDirty()) { error.value = "请先保存分场修改"; return; }
  if (episodeTitle.value !== episode.title || episodeScript.value !== episode.script) { error.value = "请先保存当前剧本修改"; return; }
  let generated: SeriesScene[] | undefined;
  await runChange("", async current => {
    if (episode.scenes?.length) {
      const ok = await ElMessageBox.confirm("AI 生成将替换现有分场，继续？", "生成分场", {
        type: "warning", confirmButtonText: "继续", cancelButtonText: "取消",
      }).then(() => true, () => false);
      if (!ok) return;
    }
    const input = scenePrompt(episode, (current.assets ?? []).filter(asset => asset.kind === "character"));
    progress.value = sceneGenerationProgress;
    let streamStarted = false;
    let usage = "";
    const result = await ai.generate({ ...selectedModel(textChoice), ...input, signal, onEvent: event => {
      if (event.type === "usage") {
        usage = `输入 ${event.input} · 输出 ${event.output} tokens`;
        if (streamStarted) sceneProgressUsage.value = usage;
        return;
      }
      if ((event.type !== "text" && event.type !== "reasoning") || !event.delta) return;
      if (!streamStarted) {
        streamStarted = true;
        sceneProgressTitle.value = "生成分场";
        sceneProgressText.value = "";
        sceneProgressUsage.value = usage;
        sceneProgressState.value = "running";
        sceneProgressVisible.value = true;
      }
      sceneProgressText.value += event.delta;
      void nextTick(() => { if (sceneProgressBody.value) sceneProgressBody.value.scrollTop = sceneProgressBody.value.scrollHeight; });
    } });
    signal?.throwIfAborted();
    if (result.truncated) { sceneProgressState.value = "failed"; throw new Error("模型输出达到上限，分场不完整，未保存。请缩短本集剧本或改用输出上限更高的模型后重试"); }
    if (streamStarted) sceneProgressState.value = "done";
    const scenesFromModel = parseSceneOutput(result.text, episode);
    generated = scenesFromModel;
    return { ...current, episodes: current.episodes.map(item => item.id === episode.id ? { ...item, scenes: scenesFromModel } : item) };
  });
  if (signal?.aborted) { if (sceneProgressState.value === "running") sceneProgressState.value = "stopped"; return; }
  if (error.value) { ElMessage.error(error.value); return; }
  if (!generated || selectedEpisode.value?.id !== episode.id) return;
  scenes.value = generated.map(scene => ({ ...scene, characters: [...scene.characters] }));
  selectedSceneId.value = generated[0]?.id ?? "";
  ElMessage.success(`已生成 ${generated.length} 个分场`);
}
function addScene() {
  if (!outlineReady.value) return;
  const scene = { id: crypto.randomUUID(), title: `第 ${scenes.value.length + 1} 场`, summary: "", script: "", characters: [] };
  scenes.value.push(scene); selectedSceneId.value = scene.id; scheduleSceneSave();
}
function removeScene(index: number) {
  const sourceShot = scenes.value[index]?.sourceShot;
  if (sourceShot !== undefined && selectedEpisode.value?.sourceVideo?.shots[sourceShot]?.taskId) {
    ElMessage.warning("请先处理该镜头的视频任务");
    return;
  }
  scenes.value.splice(index, 1);
  selectedSceneId.value = scenes.value[Math.min(index, scenes.value.length - 1)]?.id ?? "";
  scheduleSceneSave();
}
async function continueToVideo() {
  const entering = selectedId.value;
  const path = activeSeriesPath.value, directory = workspace.project?.directory;
  if (!entering || !canContinueToVideo.value || busy.value) return;
  await flushAssetSaves();
  const episode = selectedEpisode.value;
  if (!episode || episode.id !== entering || activeSeriesPath.value !== path || workspace.project?.directory !== directory || !canContinueToVideo.value || busy.value) return;
  if (assetDrafts.value.some(assetHasEdits)) {
    error.value ||= "请先完成未保存的资产修改";
    return;
  }
  if (!episode.productionStarted) {
    await runChange("正在保存资产设定…", async current => updateEpisode(current, episode.id, { productionStarted: true }));
    if (error.value || selectedId.value !== episode.id || activeSeriesPath.value !== path || workspace.project?.directory !== directory) return;
  } else {
    error.value = "";
  }
  seriesStage.value = "video";
}
function confirmEpisodeOutline(current: SeriesProject, episode: SeriesProject["episodes"][number]) {
  const source = episode.sourceVideo;
  if (source?.analysisMode !== "reaVideo") return updateEpisode(current, episode.id, { scenesConfirmed: true });
  const linkedScenes = new Map((episode.scenes ?? []).map(scene => [scene.sourceShot, scene]));
  const shots = source.shots.map((shot, index) => {
    const scene = linkedScenes.get(index);
    return { ...shot, selected: !!scene && (shot.selected || scene.replacePerson === true) };
  });
  const selectionChanged = shots.some((shot, index) => shot.selected !== source.shots[index]!.selected);
  return updateEpisode(current, episode.id, { scenesConfirmed: true,
    sourceVideo: { ...source, shots, ...(selectionChanged ? { exported: undefined } : {}) } });
}

async function saveScenes(confirm: boolean, style?: string, signal?: AbortSignal, textChoice?: SeriesLanguageModel) {
  clearTimeout(sceneSaveTimer); sceneSaveTimer = undefined;
  if (sceneSaveInFlight && confirm) await sceneSaveInFlight;
  const episode = selectedEpisode.value;
  if (!episode || busy.value) return;
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const charactersOnly = confirm && style === undefined && !autoRunning.value && !model.value;
  const manualStyle = autoRunning.value ? undefined : style;
  await runChange("正在保存分场…", async current => {
    if (confirm && !scenes.value.length) throw new Error("请先添加分场");
    const updated = updateEpisode(current, episode.id, { scenes: scenes.value });
    if (!charactersOnly) return manualStyle === undefined ? updated : setVisualStyle(updated, manualStyle);

    const names = [...new Set(scenes.value.flatMap(scene => scene.characters).map(name => name.trim()).filter(Boolean))];
    const assets = names.map(name => ({ kind: "character", name, description: "", prompt: "" }));
    const merged = mergeAssets(updated, episode.id, { assets });
    return confirmEpisodeOutline(merged, merged.episodes.find(item => item.id === episode.id)!);
  });
  if (error.value || selectedEpisode.value?.id !== episode.id) return;
  refreshShots(episode.id);
  if (!confirm) return;
  if (manualStyle !== undefined) visualStyleDraft.value = project.value?.visualStyle ?? "";
  if (charactersOnly) {
    assetDrafts.value = (project.value?.assets ?? []).map(asset => ({ ...asset, images: asset.images.map(image => ({ ...image })) }));
    ElMessage.success("分场已确认，进入资产设定");
  } else {
    if (signal?.aborted) return;
    await extractAssets(true, signal, textChoice, autoRunning.value ? style : undefined);
    if (signal?.aborted) return;
    if (error.value) {
      error.value = `分场已保存，但资产提取未完成：${error.value}。请重新确认大纲并重试。`;
      return;
    }
  }
  seriesStage.value = "assets";
}
async function extractAssets(confirm = false, signal?: AbortSignal, textChoice?: SeriesLanguageModel, style?: string) {
  const episode = selectedEpisode.value;
  if (!episode || (!episode.scenesConfirmed && !confirm)) return;
  if (JSON.stringify(scenes.value) !== JSON.stringify(episode.scenes ?? [])) { error.value = "请先保存并确认分场修改"; return; }
  if (JSON.stringify(assetDrafts.value) !== JSON.stringify(project.value?.assets ?? [])) { error.value = "请先保存已修改的资产"; return; }
  sceneProgressTitle.value = "提取资产"; sceneProgressText.value = ""; sceneProgressUsage.value = ""; sceneProgressState.value = "running"; sceneProgressVisible.value = true;
  let counts: { added: number; reused: number } | undefined;
  let mergeReport: string[] = [];
  extractingAssets.value = true;
  await runChange("AI 正在提取角色、场景和道具…", async (current, directory) => {
    const identity = selectedModel(textChoice);
    let availableModels: Awaited<ReturnType<typeof ai.getModels>>;
    try { availableModels = await ai.getModels(signal); }
    catch (cause) { throw new Error(`读取语言模型列表失败：${cause instanceof Error ? cause.message : "请检查连接"}`); }
    if (!availableModels.length) throw new Error("语言模型列表为空，请检查语言模型连接后重试");
    const snapshot = availableModels.find(item => item.providerId === identity.providerId && getNodeModelIdentity(item).modelId === identity.modelId);
    if (!snapshot) throw new Error("所选模型已不可用，请重新选择语言模型");
    let styledProject = style === undefined ? current : setVisualStyle(current, style);
    const knownStyle = styledProject.visualStyle?.trim() ?? "";
    if (!knownStyle) throw new Error("请先选择视频风格");
    let spec = styledProject.visualStyleSpec?.trim() ?? "";
    const onEvent: NonNullable<Parameters<typeof ai.generate>[0]["onEvent"]> = event => {
      if (event.type === "usage") { sceneProgressUsage.value = `输入 ${event.input} · 输出 ${event.output} tokens`; return; }
      if (event.type !== "text" && event.type !== "reasoning") return;
      sceneProgressText.value = (sceneProgressText.value + event.delta).slice(-100000);
      void nextTick(() => { if (sceneProgressBody.value) sceneProgressBody.value.scrollTop = sceneProgressBody.value.scrollHeight; });
    };
    if (!spec) {
      sceneProgressTitle.value = "解析视频风格";
      try { const result = await ai.generate({ ...identity, ...stylePrompt(knownStyle, current.sources.find(source => source.id === current.scriptSourceId)?.text || episode.script), onEvent, signal }, snapshot); if (result.text.trim().length >= 20) spec = result.text.trim(); }
      catch { signal?.throwIfAborted(); /* 解析失败时使用用户指定的风格继续提取。 */ }
      if (spec) {
        signal?.throwIfAborted();
        styledProject = { ...styledProject, visualStyleSpec: spec };
        await persist(styledProject, directory);
      }
    }
    sceneProgressTitle.value = "提取资产"; sceneProgressText.value = ""; sceneProgressUsage.value = "";
    const result = await ai.generate({ ...identity, ...assetPrompt(spec || knownStyle, episode.scenes ?? [], current.assets ?? []), onEvent, signal }, snapshot);
    signal?.throwIfAborted();
    if (result.truncated) throw new Error("模型输出达到上限，资产清单不完整，未保存。请改用输出上限更高的模型后重试");
    const items = z.array(z.object({ group: z.enum(["character", "scene", "prop"]), name: z.string(), prompt: z.string(), aliases: z.array(z.string()).optional(), derivatives: z.array(z.unknown()).optional() }).passthrough()).max(500).parse(readModelJsonList(result.text));
    const assets = normalizeAssets(items);
    if (!assets.length) throw new Error("未提取到资产，请检查分场内容后重试");
    const updated = mergeAssets(styledProject, episode.id, { assets });
    const known = new Set((current.assets ?? []).map(asset => asset.id));
    const unmatched = (updated.assets ?? []).filter(asset => !known.has(asset.id) && !asset.prompt.trim()).map(asset => asset.name);
    if (unmatched.length) throw new Error(`模型把「${unmatched.join("、")}」标为复用，但已有资产中找不到，且未给出设定，未保存，请重试`);
    const added = (updated.assets?.length ?? 0) - (current.assets?.length ?? 0);
    counts = { added, reused: assets.length - added };
    const key = (name: string) => name.trim().toLocaleLowerCase();
    const kinds = { character: "角色", scene: "场景", prop: "道具" };
    mergeReport = assets.map(item => {
      const target = updated.assets?.find(asset => asset.kind === item.kind && [asset.name, ...(asset.aliases ?? [])].some(name => key(name) === key(item.name)));
      const merged = !!target && known.has(target.id);
      const how = !target ? "未找到合并结果" : !merged ? "新增" : key(target.name) === key(item.name) ? "按名称复用" : `按别名并入「${target.name}」`;
      const status = items.find(raw => raw.group === item.kind && raw.name.trim() === item.name)?.status;
      const mismatch = (status === "new" || status === "reused") && (status === "reused") !== merged ? `（模型标为${status === "reused" ? "复用" : "新增"}）` : "";
      return `${kinds[item.kind]}·${item.name}：${how}${mismatch}`;
    });
    return confirm ? confirmEpisodeOutline(updated, episode) : updated;
  });
  extractingAssets.value = false;
  if (signal?.aborted) { sceneProgressState.value = "stopped"; return; }
  sceneProgressState.value = error.value ? "failed" : "done";
  if (!error.value) {
    visualStyleDraft.value = project.value?.visualStyle ?? "";
    assetDrafts.value = (project.value?.assets ?? []).map(asset => ({ ...asset, images: asset.images.map(image => ({ ...image })) }));
    if (mergeReport.length) sceneProgressText.value += `\n\n【合并结果】\n${mergeReport.join("\n")}`;
    if (counts) ElMessage.success(`资产提取完成：新增 ${counts.added} 项、复用 ${counts.reused} 项，进入资产设定`);
  }
}
const assetSaving = ref(false);
const queuedAssetSaves = new Set<string>();
let assetSaveTimer: ReturnType<typeof setTimeout> | undefined;
let assetSaveInFlight: Promise<void> | undefined;
function queueAssetSave(id: string) {
  queuedAssetSaves.add(id);
  scheduleAssetSave();
}
function scheduleAssetSave() {
  clearTimeout(assetSaveTimer);
  assetSaveTimer = setTimeout(() => { void flushAssetSaves(); }, 300);
}
async function flushAssetSaves() {
  clearTimeout(assetSaveTimer);
  while (assetSaveInFlight) await assetSaveInFlight;
  if (busy.value || !queuedAssetSaves.size) return;
  const ids = [...queuedAssetSaves];
  queuedAssetSaves.clear();
  assetSaveInFlight = (async () => {
    for (const id of ids) await saveAsset(id);
  })();
  try { await assetSaveInFlight; } finally { assetSaveInFlight = undefined; }
}
watch(busy, value => { if (!value && queuedAssetSaves.size) scheduleAssetSave(); });
watch([activeSeriesPath, () => workspace.project?.directory], () => {
  clearTimeout(assetSaveTimer);
  queuedAssetSaves.clear();
});
onScopeDispose(() => { clearTimeout(assetSaveTimer); });
async function saveAsset(id: string) {
  const asset = assetDrafts.value.find(item => item.id === id);
  if (!asset) return;
  const saved = project.value?.assets?.find(item => item.id === id);
  if (saved && !assetHasEdits(asset)) return;
  const { kind, name: enteredName, description, prompt } = asset;
  const enteredNotes = asset.derivativeNotes, enteredVoice = asset.voiceDescription;
  const derivativeNotes = Object.fromEntries(Object.entries(enteredNotes ?? {}).map(([key, note]) => [key, note.trim().slice(0, 500)]).filter(([, note]) => note));
  const name = enteredName.trim();
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  assetSaving.value = true;
  try {
    await runChange("正在保存资产…", async current => {
      if (saved) return updateAsset(current, id, { name, description, prompt, derivativeNotes, voiceDescription: (asset.voiceDescription ?? "").trim() });
      const episodeId = asset.episodeIds?.[0];
      if (!episodeId || !current.episodes.some(episode => episode.id === episodeId)) throw new Error("分集不存在");
      return { ...current, assets: [...(current.assets ?? []), { id, kind, name, description, prompt, episodeIds: [episodeId], images: [] }] };
    });
  } finally { assetSaving.value = false; }
  if (error.value) return;
  const editedDuringSave = {
    ...(asset.name !== enteredName ? { name: asset.name } : {}),
    ...(asset.description !== description ? { description: asset.description } : {}),
    ...(asset.prompt !== prompt ? { prompt: asset.prompt } : {}),
    ...(asset.derivativeNotes !== enteredNotes ? { derivativeNotes: asset.derivativeNotes } : {}),
    ...(asset.voiceDescription !== enteredVoice ? { voiceDescription: asset.voiceDescription } : {}),
  };
  refreshAssetDraft(id);
  const draft = assetDrafts.value.find(item => item.id === id);
  if (draft) Object.assign(draft, editedDuringSave);
  refreshShots(selectedId.value);
}
async function loadImageModels() {
  try {
    const models = await ai.getMediaModels(undefined, true);
    imageModels.value = models.filter(item => item.type === "image");
    videoModels.value = models.filter(item => item.type === "video");
    if (!imageModels.value.some(item => getNodeModelKey(item) === imageSettings.value.model)) {
      const preferred = imageModels.value.find(item => item.providerId === "localCodex" && item.modelId === "gptImage") ?? imageModels.value[0];
      imageSettings.value.model = preferred ? getNodeModelKey(preferred) : "";
    }
    mediaError.value = "";
  }
  catch (cause) { mediaError.value = cause instanceof Error ? cause.message : "读取图片模型失败"; }
}
async function generateAssetImage(id: string) {
  const draftBeforeSave = assetDrafts.value.find(item => item.id === id);
  if (!draftBeforeSave?.name.trim() || !draftBeforeSave.prompt.trim()) { error.value = "请先填写资产名称和生图提示词"; return; }
  await flushAssetSaves();
  if (detailAssetId.value && !assetDrafts.value.some(asset => asset.id === id)) id = detailAssetId.value;
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory, current = project.value, choice = imageModel.value;
  const asset = current?.assets?.find(item => item.id === id), draft = assetDrafts.value.find(item => item.id === id);
  if (!directory || !current || !asset || !draft || !choice || busy.value) return;
  if (asset.imageTask?.state === "pending") { error.value = "该资产已有待核查的任务"; return; }
  if (!asset.prompt.trim() || asset.name !== draft.name || asset.description !== draft.description || asset.prompt !== draft.prompt) { error.value = "请填写生图提示词并先保存资产设定"; return; }
  const identity = getNodeModelIdentity(choice);
  if (visualStyleDraft.value.trim() !== (current.visualStyle ?? "").trim()) { error.value = "请先保存全剧视觉风格"; return; }
  const prompt = assetImagePrompt(asset.kind, current.visualStyleSpec ?? current.visualStyle ?? "", asset.prompt);
  const request = { directory, ...identity, prompt, outputDirectory: seriesAssetDirectory, size: imageSettings.value.size, ratio: assetImageRatio(asset.kind, choice.imageRatios, imageSettings.value.ratio, videoSettings.value.ratio), other: { ...imageSettings.value.other } };
  busy.value = true; error.value = ""; progress.value = "正在查询资产图片费用…";
  try {
    // 新图会自动采用，替换所有集里引用原图的分镜参考；已有采用图时说明影响范围。
    const usage = asset.selectedImageId ? current.episodes.flatMap(episode => {
      const boards = (episode.shots ?? []).filter(shot => shot.assetRefs?.some(ref => ref.assetId === id && !ref.derivative));
      return boards.length ? [{ number: episode.number, boards: boards.length, videos: boards.filter(shot => shot.selectedVideoId).length }] : [];
    }) : [];
    const boards = usage.reduce((sum, item) => sum + item.boards, 0), videos = usage.reduce((sum, item) => sum + item.videos, 0);
    const estimate = choice.supportsPrice ? await ai.getMediaPrice({ ...request, mediaType: "image" }).catch(() => null) : null;
    const approved = await ElMessageBox.confirm([`资产：${asset.name}`, `模型：${choice.label}`, `预计费用：${estimate?.price ?? "未知，以供应商实际结算为准"}`,
      boards ? `生成后将自动采用新图片。${usage.map(item => `第 ${item.number} 集`).join("、")}共 ${boards} 板分镜引用了当前图片，参考图会随之替换${videos ? `，其中 ${videos} 板已选用的视频会标记需要复核` : ""}。` : ""].filter(Boolean).join("\n"),
    "确认生成资产图片", { type: "warning", confirmButtonText: "生成", cancelButtonText: "取消" }).then(() => true, () => false);
    if (!approved) return;
    progress.value = "正在生成资产图片…";
    const task: AssetImageTask = { taskId: crypto.randomUUID(), state: "pending", ...identity, prompt: request.prompt, size: request.size, ratio: request.ratio, createdAt: new Date().toISOString() };
    generatingAssetIds.value.add(id);
    await persist(setAssetTask(current, id, task), directory);
    refreshAssetDraft(id);
    progress.value = "正在生成资产图片…";
    let taskFailed = false;
    try {
      const files = await ai.generateImage(request, undefined, { taskId: task.taskId, onStatus: status => { taskFailed = status.state === "failed"; } });
      if (!project.value) throw new Error("工作区已关闭，请检查任务");
      await persist(completeAssetTask(project.value, id, task.taskId, files), directory);
      refreshAssetDraft(id);
    } catch (cause) {
      const rejected = taskFailed || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected;
      if (rejected && project.value && workspace.project?.directory === directory) {
        const latest = project.value.assets?.find(item => item.id === id)?.imageTask;
        if (latest?.taskId === task.taskId) { await persist(setAssetTask(project.value, id, { ...latest, state: "failed", message: cause instanceof Error ? cause.message : "供应商拒绝请求" }), directory); refreshAssetDraft(id); }
      }
      throw new Error(`${cause instanceof Error ? cause.message : "图片生成未完成"}${rejected ? "" : "；请检查任务状态，确认前不会重新提交。"}`);
    }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "图片生成失败"; }
  finally { generatingAssetIds.value.delete(id); busy.value = false; progress.value = ""; }
  if (!error.value && project.value?.assets?.find(item => item.id === id)?.imageTask?.state === "succeeded") { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
function derivativeImagePrompt(current: SeriesProject, asset: SeriesAsset, name: string) {
  // 版式与原资产图一致（角色仍为四视角设定图），衍生图与原图作为参考时表现方式相同。
  return [(current.visualStyleSpec ?? current.visualStyle)?.trim(), asset.prompt.trim(), assetLayout(asset.kind), `以参考图为原资产，保持同一主体及其身份和结构，版式与参考图一致，生成以下衍生状态：${name}${asset.derivativeNotes?.[name] ? `（${asset.derivativeNotes[name]}）` : ""}`].filter(Boolean).join("\n\n");
}
// 自动做剧用：为本集分镜实际引用、尚未采用图片的衍生状态逐个生成，不弹窗确认，完成即采用。
// ACT: 逐个串行生成，单集用到的衍生状态通常不多；数量大时改为沿用资产批量的并发路由。
async function generateDerivativeBatch(episodeId: string, fallback: boolean, signal: AbortSignal, retryKeys?: readonly string[]) {
  const directory = workspace.project?.directory, current = project.value;
  const choice = fallback ? autoFallbackImageModel.value : autoImageModel.value, settings = fallback ? autoFallbackImageSettings.value : autoImageSettings.value;
  const failures: { key?: string; message: string }[] = [], attempted: { key: string; assetId: string; name: string; taskId: string }[] = [];
  if (!directory || !current || !choice) return { retryableKeys: [] as string[], failures };
  const targets = new Map<string, { asset: SeriesAsset; name: string }>();
  for (const shot of current.episodes.find(item => item.id === episodeId)?.shots ?? []) {
    for (const ref of shot.assetRefs ?? []) {
      const asset = current.assets?.find(item => item.id === ref.assetId);
      if (!asset || !ref.derivative || ref.needsReview || asset.derivativeImages?.find(item => item.name === ref.derivative)?.selectedImageId) continue;
      targets.set(`${asset.id}\u0000${ref.derivative}`, { asset, name: ref.derivative });
    }
  }
  const ratio = fallback && choice.imageRatios?.includes(autoImageSettings.value.ratio) ? autoImageSettings.value.ratio : settings.ratio;
  busy.value = true;
  try {
    for (const [key, { asset, name }] of targets) {
      signal.throwIfAborted();
      const task = asset.derivativeImages?.find(item => item.name === name)?.imageTask;
      if (task?.state === "pending") { failures.push({ message: `「${asset.name}（${name}）」衍生图有待核查任务，已跳过` }); continue; }
      if (retryKeys && !retryKeys.includes(key)) continue;
      const base = asset.images.find(image => image.id === asset.selectedImageId);
      if (!base) { failures.push({ message: `「${asset.name}（${name}）」原资产图未采用，无法生成衍生图` }); continue; }
      progress.value = `正在生成衍生图：${asset.name} · ${name}`;
      const identity = getNodeModelIdentity(choice), prompt = derivativeImagePrompt(current, asset, name);
      const request = { directory, ...identity, prompt, outputDirectory: seriesAssetDirectory, images: [{ path: base.path, mimeType: base.mimeType }], size: settings.size, ratio: assetImageRatio(asset.kind, choice.imageRatios, ratio, autoVideoSettings.value.ratio), other: { ...settings.other } };
      const created: AssetImageTask = { taskId: crypto.randomUUID(), state: "pending", ...identity, prompt, size: request.size, ratio: request.ratio, createdAt: new Date().toISOString() };
      if (!project.value) throw new Error("工作区已关闭");
      await persist(updateDerivativeImage(project.value, asset.id, name, item => ({ ...item, imageTask: created })), directory);
      attempted.push({ key, assetId: asset.id, name, taskId: created.taskId });
      let failed = false;
      try {
        const files = await ai.generateImage(request, signal, { taskId: created.taskId, onStatus: status => { if (status.state === "failed") failed = true; } });
        if (!project.value) throw new Error("工作区已关闭，请检查任务");
        await persist(updateDerivativeImage(project.value, asset.id, name, item => {
          if (item.imageTask?.taskId !== created.taskId || !files.length || files.some(file => file.mediaType !== "image")) throw new Error("衍生图片任务结果无效");
          const images = [...item.images];
          for (const file of files) if (!images.some(image => image.path === file.path)) images.push({ id: crypto.randomUUID(), path: file.path, mimeType: file.mimeType, taskId: created.taskId });
          return { ...item, images, selectedImageId: images.find(image => image.path === files[0]!.path)!.id, imageTask: { ...created, state: "succeeded" } };
        }), directory);
      } catch (cause) {
        signal.throwIfAborted();
        const rejected = failed || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected;
        if (rejected && project.value) await persist(updateDerivativeImage(project.value, asset.id, name, item => item.imageTask?.taskId === created.taskId ? { ...item, imageTask: { ...created, state: "failed", message: cause instanceof Error ? cause.message : "生成失败" } } : item), directory);
        failures.push({ key, message: `「${asset.name}（${name}）」${cause instanceof Error ? cause.message : "衍生图生成失败"}${rejected ? "" : "；请检查任务状态，确认前不会重新提交"}` });
      }
    }
  } finally { busy.value = false; progress.value = ""; assetDrafts.value = structuredClone(project.value?.assets ?? []); refreshShots(episodeId); }
  const retryableKeys = attempted.filter(item => project.value?.assets?.find(asset => asset.id === item.assetId)?.derivativeImages?.find(entry => entry.name === item.name)?.imageTask?.taskId === item.taskId
    && project.value?.assets?.find(asset => asset.id === item.assetId)?.derivativeImages?.find(entry => entry.name === item.name)?.imageTask?.state === "failed").map(item => item.key);
  return { retryableKeys, failures };
}
async function generateDerivativeImage(id: string, name: string) {
  await flushAssetSaves();
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory, current = project.value, choice = imageModel.value;
  const asset = current?.assets?.find(item => item.id === id), draft = assetDrafts.value.find(item => item.id === id);
  const base = asset?.images.find(image => image.id === asset.selectedImageId);
  if (!directory || !current || !choice || !asset || !draft || busy.value) return;
  if (!base) { error.value = "请先生成并采用原资产图片，作为衍生图参考"; return; }
  if (assetHasEdits(draft) || visualStyleDraft.value.trim() !== (current.visualStyle ?? "").trim()) { error.value = "请先保存资产设定和全剧视觉风格"; return; }
  if (asset.derivativeImages?.find(item => item.name === name)?.imageTask?.state === "pending") { error.value = "该衍生项已有待核查任务"; return; }
  const identity = getNodeModelIdentity(choice);
  const prompt = derivativeImagePrompt(current, asset, name);
  const request = { directory, ...identity, prompt, outputDirectory: seriesAssetDirectory, images: [{ path: base.path, mimeType: base.mimeType }], size: imageSettings.value.size, ratio: assetImageRatio(asset.kind, choice.imageRatios, imageSettings.value.ratio, videoSettings.value.ratio), other: { ...imageSettings.value.other } };
  busy.value = true; error.value = ""; progress.value = "正在查询衍生图片费用…";
  try {
    const estimate = choice.supportsPrice ? await ai.getMediaPrice({ ...request, mediaType: "image" }).catch(() => null) : null;
    const approved = await ElMessageBox.confirm(`资产：${asset.name} · ${name}\n模型：${choice.label}\n预计费用：${estimate?.price ?? "未知，以供应商实际结算为准"}\n使用已采用的原资产图片作为参考。`, "确认生成衍生图片", { type: "warning", confirmButtonText: "生成", cancelButtonText: "取消" }).then(() => true, () => false);
    if (!approved) return;
    const task: AssetImageTask = { taskId: crypto.randomUUID(), state: "pending", ...identity, prompt, size: request.size, ratio: request.ratio, createdAt: new Date().toISOString() };
    generatingDerivative.value = { assetId: id, name };
    await persist(updateDerivativeImage(current, id, name, item => ({ ...item, imageTask: task })), directory); refreshAssetDraft(id);
    progress.value = "正在生成衍生图片…";
    let failed = false;
    try {
      const files = await ai.generateImage(request, undefined, { taskId: task.taskId, onStatus: status => { if (status.state === "failed") failed = true; } });
      if (!project.value) throw new Error("工作区已关闭，请检查任务");
      await persist(updateDerivativeImage(project.value, id, name, item => {
        if (item.imageTask?.taskId !== task.taskId || !files.length || files.some(file => file.mediaType !== "image")) throw new Error("衍生图片任务结果无效");
        const images = [...item.images];
        for (const file of files) if (!images.some(image => image.path === file.path)) images.push({ id: crypto.randomUUID(), path: file.path, mimeType: file.mimeType, taskId: task.taskId });
        return { ...item, images, selectedImageId: images.find(image => image.path === files[0]!.path)!.id, imageTask: { ...task, state: "succeeded" } };
      }), directory); refreshAssetDraft(id);
    } catch (cause) {
      if ((failed || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected) && project.value && workspace.project?.directory === directory) {
        await persist(updateDerivativeImage(project.value, id, name, item => item.imageTask?.taskId === task.taskId ? { ...item, imageTask: { ...task, state: "failed", message: cause instanceof Error ? cause.message : "生成失败" } } : item), directory); refreshAssetDraft(id);
      }
      throw cause;
    }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "衍生图片生成失败"; }
  finally { generatingDerivative.value = undefined; busy.value = false; progress.value = ""; }
  if (!error.value && project.value?.assets?.find(item => item.id === id)?.derivativeImages?.find(item => item.name === name)?.imageTask?.state === "succeeded") { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
async function chooseDerivativeImage(id: string, name: string, imageId: string) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  await runChange("正在保存衍生图片…", async current => updateDerivativeImage(current, id, name, item => {
    if (!item.images.some(image => image.id === imageId)) throw new Error("衍生图片不存在");
    return { ...item, selectedImageId: imageId };
  }));
  if (!error.value) { refreshAssetDraft(id); refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
async function checkDerivativeImage(id: string, name: string) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory, current = project.value;
  const task = current?.assets?.find(item => item.id === id)?.derivativeImages?.find(item => item.name === name)?.imageTask;
  if (!directory || !current || task?.state !== "pending" || busy.value) return;
  busy.value = true; error.value = "";
  try {
    const { data } = await axios.post<{ code: number; data: { taskId: string; state?: string; result?: { message?: string; data?: { path: string; mimeType: string; mediaType: string }[] | null } }[] }>("/api/ai/media/tasks/status", { directory, taskIds: [task.taskId], resume: true }, { headers: { "x-toonflow-workspace": "1" } });
    const status = data.data?.find(item => item.taskId === task.taskId);
    if (data.code !== 200 || !status) throw new Error("无法确认衍生图片任务状态");
    if (status.state !== "succeeded" && status.state !== "failed" && status.state !== "cancelled") throw new Error("衍生图片任务仍待核查，请稍后重试");
    await persist(updateDerivativeImage(current, id, name, item => {
      if (item.imageTask?.taskId !== task.taskId) throw new Error("衍生任务已改变");
      const images = [...item.images];
      if (status.state === "succeeded") {
        const files = status.result?.data;
        if (!files?.length || files.some(file => file.mediaType !== "image")) throw new Error("任务没有返回有效图片");
        for (const file of files) if (!images.some(image => image.path === file.path)) images.push({ id: crypto.randomUUID(), path: file.path, mimeType: file.mimeType, taskId: task.taskId });
      }
      const state = status.state === "succeeded" ? "succeeded" : status.state === "failed" ? "failed" : "cancelled";
      return { ...item, images, ...(state === "succeeded" ? { selectedImageId: images.find(image => image.path === status.result!.data![0]!.path)!.id } : {}), imageTask: { ...task, state, message: status.result?.message } };
    }), directory); refreshAssetDraft(id);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "检查衍生任务失败"; }
  finally { busy.value = false; }
  if (!error.value && project.value?.assets?.find(item => item.id === id)?.derivativeImages?.find(item => item.name === name)?.imageTask?.state === "succeeded") { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
function assetImageStatus(asset: SeriesAsset) {
  if (asset.imageTask?.state === "pending") return "已有生成任务，结果待核查";
  if (asset.imageTask?.state === "failed") return "生成失败，尚无图片";
  if (asset.imageTask?.state === "cancelled") return "任务已取消，尚无图片";
  return "未生成";
}
function assetNeedsImage(asset: SeriesAsset, kind: SeriesAsset["kind"] | undefined, autoEpisodeId?: string) {
  return (!kind || asset.kind === kind) && !asset.images.length
    && (!autoEpisodeId || (asset.episodeIds?.includes(autoEpisodeId) && asset.prompt.trim().length > 0));
}
async function generateAssetBatch(autoEpisodeId?: string, fallback = false, signal?: AbortSignal, retryAssetIds?: readonly string[]) {
  if (!autoEpisodeId) await flushAssetSaves();
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory, current = project.value, kind = autoEpisodeId ? undefined : assetFilter.value;
  const choice = autoEpisodeId ? (fallback ? autoFallbackImageModel.value : autoImageModel.value)
    : (fallback ? fallbackImageModel.value : imageModel.value);
  if (!directory || !current || !choice || busy.value) return;
  if (visualStyleDraft.value.trim() !== (current.visualStyle ?? "").trim()) { error.value = "请先保存全剧视觉风格"; return; }
  const missingImages = (autoEpisodeId ? current.assets ?? [] : filteredAssets.value).filter(asset => assetNeedsImage(asset, kind, autoEpisodeId));
  const pending = missingImages.filter(asset => asset.imageTask?.state === "pending");
  const pendingMessage = pending.length ? `${pending.length} 项缺图资产有待核查任务（${pending.map(asset => asset.name || "未命名").join("、")}），已跳过以免重复提交。点击对应资产打开详情，先检查或恢复任务。` : "";
  const candidates = missingImages.filter(asset =>
    asset.imageTask?.state !== "pending" && (!fallback || asset.imageTask?.state === "failed")
    && (!retryAssetIds || retryAssetIds.includes(asset.id)));
  if (!candidates.length) {
    if (autoEpisodeId) error.value = pendingMessage || "本类没有待生成的资产；已有图片或待核查任务不会重复提交。";
    else if (pendingMessage) { error.value = pendingMessage; ElMessage.warning(pendingMessage); }
    else ElMessage.info("本类没有待生成的资产");
    return;
  }
  if (!autoEpisodeId && pendingMessage) ElMessage.warning(pendingMessage);
  const failures: { assetId?: string; message: string }[] = [];
  const assets = candidates.flatMap(candidate => {
    const asset = current.assets?.find(item => item.id === candidate.id);
    const draft = assetDrafts.value.find(item => item.id === candidate.id);
    if (asset?.name.trim() && asset.prompt.trim() && draft && !assetHasEdits(draft)) return [asset];
    failures.push({ assetId: candidate.id, message: `「${draft?.name.trim() || "未命名"}」请填写并保存资产名称和生图提示词` });
    return [];
  });
  if (!assets.length) { error.value = failures.map(failure => failure.message).join("；"); return; }
  const settings = autoEpisodeId ? (fallback ? autoFallbackImageSettings.value : autoImageSettings.value)
    : (fallback ? fallbackImageSettings.value : imageSettings.value);
  const identity = getNodeModelIdentity(choice), size = settings.size, other = { ...settings.other };
  const autoRatio = autoImageSettings.value.ratio;
  const fallbackRatio = autoEpisodeId && fallback && choice.imageRatios?.includes(autoRatio) ? autoRatio : settings.ratio;
  const requests = assets.map(asset => {
    const prompt = assetImagePrompt(asset.kind, current.visualStyleSpec ?? current.visualStyle ?? "", asset.prompt);
    const ratio = assetImageRatio(asset.kind, choice.imageRatios, fallbackRatio, autoEpisodeId ? autoVideoSettings.value.ratio : videoSettings.value.ratio);
    return { asset, request: { directory, ...identity, prompt, outputDirectory: seriesAssetDirectory, size, ratio, other }, task: { taskId: crypto.randomUUID(), state: "pending" as const, ...identity, prompt, size, ratio, createdAt: new Date().toISOString() } satisfies AssetImageTask };
  });
  busy.value = true; assetBatchRunning.value = true; error.value = "";
  let completed = 0, writeQueue = Promise.resolve();
  const adopted: string[] = [];
  const write = (update: (latest: SeriesProject) => SeriesProject, id: string) => {
    const operation = writeQueue.then(async () => {
      if (!project.value) throw new Error("工作区已关闭，请检查任务状态");
      await persist(update(project.value), directory);
      refreshAssetDraft(id);
    });
    writeQueue = operation.catch(() => {});
    return operation;
  };
  async function worker(item: typeof requests[number], server: NodeMediaModel) {
      const selectedIdentity = getNodeModelIdentity(server);
      item.request = { ...item.request, ...selectedIdentity };
      item.task = { ...item.task, ...selectedIdentity };
      let registered = false, failed = false;
      try {
        signal?.throwIfAborted();
        generatingAssetIds.value.add(item.asset.id);
        await write(latest => { signal?.throwIfAborted(); return setAssetTask(latest, item.asset.id, item.task); }, item.asset.id);
        registered = true;
        if (signal?.aborted) {
          await write(latest => setAssetTask(latest, item.asset.id, { ...item.task, state: "cancelled" }), item.asset.id);
          return;
        }
        const files = await ai.generateImage(item.request, signal, { taskId: item.task.taskId, onStatus: status => { if (status.state === "failed") failed = true; } });
        await write(latest => completeAssetTask(latest, item.asset.id, item.task.taskId, files), item.asset.id);
        adopted.push(item.asset.id);
      } catch (cause) {
        if (registered && (failed || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected)) {
          try { await write(latest => setAssetTask(latest, item.asset.id, { ...item.task, state: "failed", message: cause instanceof Error ? cause.message : "供应商拒绝请求" }), item.asset.id); } catch { /* 保留任务记录以便核查 */ }
        }
        if (signal?.aborted) return;
        failures.push({ assetId: item.asset.id, message: `${item.asset.name}（${server.providerLabel}）：${cause instanceof Error ? cause.message : "生成未完成"}${registered && !failed && !(cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected ? "，请核查任务状态" : ""}` });
        if (server.providerId === "chenyuComfy" || server.providerId.startsWith("comfyServer")) throw cause;
      } finally {
        generatingAssetIds.value.delete(item.asset.id);
        completed++; progress.value = `已处理 ${completed}/${requests.length} 项资产`;
      }
  }
  try {
    progress.value = `正在生成 0/${requests.length} 项资产`;
    const servers = selectComfyServers(choice, imageModels.value, globalMediaConfigs(), Math.max(1, assetBatchConcurrency.value));
    const result = await routeComfyBatch(requests, servers, Math.max(1, assetBatchConcurrency.value), worker, () => !!autoEpisodeId && autoStop.value);
    if (result.unstarted.length) failures.push({ message: `${result.unstarted.length} 项未启动，可稍后重试` });
    if (failures.length) error.value = failures.map(failure => failure.message).join("；");
  } finally { assetBatchRunning.value = false; busy.value = false; progress.value = ""; }
  if (adopted.length) {
    refreshShots(selectedId.value);
    const batchError = error.value;
    for (const id of adopted) { await syncAssetCanvases(id); if (error.value) failures.push({ message: error.value }); }
    error.value = [...new Set([batchError, ...failures.map(failure => failure.message)].filter(Boolean))].join("；");
    if (!autoEpisodeId) ElMessage.success(`已生成 ${adopted.length} 张资产图`);
  }
  const retryableAssetIds = requests.filter(item => {
    const task = project.value?.assets?.find(asset => asset.id === item.asset.id)?.imageTask;
    return task?.taskId === item.task.taskId && task.state === "failed";
  }).map(item => item.asset.id);
  return { retryableAssetIds, retainedFailures: failures.filter(failure => !failure.assetId || !retryableAssetIds.includes(failure.assetId)).map(failure => failure.message) };
}
async function reconcileAssetTask(id: string, directory: string, resume: boolean) {
  const current = project.value, task = current?.assets?.find(asset => asset.id === id)?.imageTask;
  if (!current || !task || task.state !== "pending") throw new Error("没有待核查的图片任务");
  const { data } = await axios.post<{ code: number; data: { taskId: string; state?: string; resumable?: boolean; result?: { code: number; message?: string; data?: { path: string; mimeType: string; mediaType: string }[] | null } }[] }>("/api/ai/media/tasks/status", { directory, taskIds: [task.taskId], resume }, { headers: { "x-toonflow-workspace": "1" } });
  const status = data.data?.find(item => item.taskId === task.taskId);
  if (data.code !== 200 || !status) throw new Error("无法确认任务状态，请稍后重试");
  if (status.state === "succeeded" && status.result?.data) await persist(completeAssetTask(current, id, task.taskId, status.result.data), directory);
  else if (status.state === "failed" || status.state === "cancelled") await persist(setAssetTask(current, id, { ...task, state: status.state, message: status.result?.message }), directory);
  else throw new Error(status.state === "interrupted" && !status.resumable ? `${status.result?.message ?? "任务无法自动恢复"}；请核对供应商任务，再决定是否放弃。` : "任务仍在处理，请稍后再次检查。");
  refreshAssetDraft(id);
}
async function checkAssetTask(id: string) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory;
  if (!directory || busy.value) return;
  busy.value = true; error.value = ""; progress.value = "正在检查图片任务…";
  try { await reconcileAssetTask(id, directory, true); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "检查任务失败"; }
  finally { busy.value = false; progress.value = ""; }
  if (!error.value && project.value?.assets?.find(item => item.id === id)?.imageTask?.state === "succeeded") { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
async function cancelAssetTask(id: string) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const directory = workspace.project?.directory, task = project.value?.assets?.find(asset => asset.id === id)?.imageTask;
  if (!directory || !task || task.state !== "pending" || busy.value) return;
  const approved = await ElMessageBox.confirm("将请求取消当前任务。供应商可能已经接单或收费；已成功的结果会优先保留。是否继续？", "放弃图片任务", { type: "warning" }).then(() => true, () => false);
  if (!approved) return;
  busy.value = true; error.value = ""; progress.value = "正在取消图片任务…";
  try { await ai.cancelMedia(directory, task.taskId); await reconcileAssetTask(id, directory, false); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "取消任务失败，请再次检查"; }
  finally { busy.value = false; progress.value = ""; }
  if (!error.value && project.value?.assets?.find(item => item.id === id)?.imageTask?.state === "succeeded") { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
async function deleteAsset(id: string) {
  if (busy.value) return;
  queuedAssetSaves.delete(id);
  const draft = assetDrafts.value.find(item => item.id === id);
  if (draft && !project.value?.assets?.some(item => item.id === id)) { removeAssetDraft(id); return; }
  const directory = workspace.project?.directory, initial = project.value, asset = initial?.assets?.find(item => item.id === id);
  if (!directory || !initial || !asset || busy.value) return;
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  if (asset.imageTask?.state === "pending" || asset.derivativeImages?.some(item => item.imageTask?.state === "pending") || initial.episodes.some(episode => episode.shots?.some(shot => shot.videoTask?.state === "pending" && shot.assetRefs?.some(ref => ref.assetId === id)))) { error.value = "该资产有未核查的生成任务，请先检查任务"; return; }
  const seriesPath = activeSeriesPath.value;
  const originalCanvas = getCanvas?.()?.id; busy.value = true; error.value = ""; progress.value = "正在删除资产…";
  try {
    for (const item of initial.episodes) {
      const latest = project.value?.episodes.find(episode => episode.id === item.id);
      if (!latest) throw new Error("分集不存在");
      const nodes = [...(latest.canvasAssets ?? []).filter(binding => binding.assetId === id).map(binding => binding.nodeId), ...(latest.canvasVoices ?? []).filter(binding => binding.assetId === id).map(binding => binding.nodeId), ...(latest.shots ?? []).flatMap(shot => (shot.canvas?.assetNodes ?? []).filter(binding => binding.assetId === id).map(binding => binding.nodeId))];
      const ids = [...new Set(nodes)];
      if (!ids.length && !latest.shots?.some(shot => shot.assetRefs?.some(ref => ref.assetId === id))) continue;
      if (ids.length) {
        if (!latest.canvasPath) throw new Error(`第 ${latest.number} 集画布未关联，无法清理资产节点`);
        let canvas = getCanvas?.(); if (!canvas) throw new Error("画布尚未准备好");
        if (canvas.id !== latest.canvasPath) await canvas.call({ name: "switchCanvas", args: { canvasId: latest.canvasPath } });
        canvas = getCanvas?.(); if (!canvas || canvas.id !== latest.canvasPath) throw new Error(`第 ${latest.number} 集画布切换失败`);
        for (const binding of [...(latest.canvasAssets ?? []), ...(latest.shots ?? []).flatMap(shot => shot.canvas?.assetNodes ?? [])].filter(binding => binding.assetId === id && binding.ready)) {
          const image = referenceImage(asset, { derivative: binding.derivative, imageId: binding.imageId });
          const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [binding.nodeId], path: ["outputs", "image", "value", "url"], textLimit: 4000 } });
          const parsed = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result);
          if (!image || parsed.nodes[0]!.truncated.length || parsed.nodes[0]!.value !== image.path) throw new Error(`第 ${latest.number} 集画布资产图片已更改，请先检查`);
        }
        for (const binding of (latest.canvasVoices ?? []).filter(binding => binding.assetId === id && binding.ready)) {
          const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [binding.nodeId], path: ["outputs", "audio", "value", "url"], textLimit: 4000 } });
          const parsed = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result);
          if (parsed.nodes[0]!.truncated.length || parsed.nodes[0]!.value !== binding.path) throw new Error(`第 ${latest.number} 集画布音色已更改，请先检查`);
        }
        for (let offset = 0; offset < ids.length; offset += 64) await canvas.call({ name: "deleteNodes", args: { nodeIds: ids.slice(offset, offset + 64) } });
      }
      if (!project.value) throw new Error("工作区已关闭");
      await persist(detachEpisodeAsset(project.value, latest.id, id), directory);
    }
    const current = project.value;
    if (!current) throw new Error("工作区已关闭");
    const checkOwnership = () => {
      if (project.value !== current || activeSeriesPath.value !== seriesPath || workspace.project?.directory !== directory) {
        throw new Error("工作区或剧集项目已切换，请重新删除资产");
      }
    };
    checkOwnership();
    const next = removeSeriesAsset(current, id);
    const retainedNodes = new Set(next.assets?.flatMap(item => [item.canvasNodeId, item.canvasImageNodeId]));
    const overviewNodes = [...new Set([asset.canvasNodeId, asset.canvasImageNodeId])]
      .filter((nodeId): nodeId is string => !!nodeId && !retainedNodes.has(nodeId));
    if (overviewNodes.length) {
      const target = await getSeriesCanvasAt(directory, overviewCanvasPath("assets"));
      checkOwnership();
      const removed = await target.removeAssetNodes(overviewNodes, checkOwnership);
      if (removed.length !== overviewNodes.length) throw new Error("总资产画布包含无法清理的关联节点，请检查后重试");
    }
    checkOwnership();
    await persist(next, directory);
    removeAssetDraft(id);
    refreshShots(selectedId.value);
  } catch (cause) { error.value = `${cause instanceof Error ? cause.message : "资产删除失败"}；已完成的分集关联已保存，可重试。`; }
  finally { try { const canvas = getCanvas?.(); if (canvas && originalCanvas && canvas.id !== originalCanvas) await canvas.call({ name: "switchCanvas", args: { canvasId: originalCanvas } }); } catch { error.value ||= "画布切换失败，请重新选择分集"; } busy.value = false; progress.value = ""; }
}
function removeAssetDraft(id: string) {
  assetDrafts.value = assetDrafts.value.filter(item => item.id !== id);
  if (detailAssetId.value === id) assetDetailsVisible.value = false;
}
function addManualAsset() {
  const episode = selectedEpisode.value;
  if (!episode || !project.value || busy.value) return;
  const id = crypto.randomUUID();
  assetDrafts.value.push({ id, kind: assetFilter.value, name: "", description: "", prompt: "", episodeIds: [episode.id], images: [] });
  queueAssetSave(id);
  assetPage.value = Math.ceil(filteredAssets.value.length / assetPageSize.value);
}
function refreshAssetDraft(id: string) {
  const current = project.value?.assets?.find(asset => asset.id === id);
  const index = assetDrafts.value.findIndex(asset => asset.id === id);
  if (current && index >= 0) assetDrafts.value[index] = { ...current, episodeIds: current.episodeIds ? [...current.episodeIds] : undefined, images: current.images.map(image => ({ ...image })) };
}
async function uploadAssetVoice(id: string, event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = "";
  if (file) await flushAssetSaves();
  const directory = workspace.project?.directory, current = project.value;
  if (!file || !directory || !current || busy.value) return;
  if (!current.assets?.some(asset => asset.id === id)) { error.value = "请先填写资产名称"; return; }
  if (!/^audio\/[a-z0-9.+-]+$/i.test(file.type) || !file.size || file.size > 100 * 1024 * 1024) { error.value = "请选择不超过 100 MiB 的音频文件"; return; }
  if (shotEditsDirty() || assetDrafts.value.some(asset => asset.id === id && assetHasEdits(asset))) { error.value = "请先保存资产和分镜修改"; return; }
  busy.value = true; error.value = ""; let path = "";
  try { path = await uploadWorkspaceFile(useWorkspaceFiles(directory), seriesAssetDirectory, file); await persist(setAssetVoice(current, id, { path, mimeType: file.type }), directory); refreshAssetDraft(id); await syncAssetCanvases(id); }
  catch (cause) { error.value = `${cause instanceof Error ? cause.message : "音色上传失败"}${path ? `；文件保留在 ${path}` : ""}`; }
  finally { busy.value = false; }
}
async function removeAssetVoice(id: string) {
  await flushAssetSaves();
  if (shotEditsDirty() || assetDrafts.value.some(asset => asset.id === id && assetHasEdits(asset))) { error.value = "请先保存资产和分镜修改"; return; }
  await runChange("正在移除音色…", async current => setAssetVoice(current, id));
  if (!error.value) { refreshAssetDraft(id); await syncAssetCanvases(id); }
}
async function uploadAssetImage(id: string, event: Event) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = "";
  if (file) await flushAssetSaves();
  if (!project.value?.assets?.some(asset => asset.id === id) && file) { error.value = "请先填写资产名称"; return; }
  const directory = workspace.project?.directory, current = project.value;
  if (!file || !directory || !current || busy.value) return;
  if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type) || !file.size || file.size > 100 * 1024 * 1024) { error.value = "请选择不超过 100 MiB 的 PNG、JPEG、WebP 或 GIF 图片"; return; }
  const draft = assetDrafts.value.find(asset => asset.id === id), saved = current.assets?.find(asset => asset.id === id);
  if (!draft || !saved || draft.name !== saved.name || draft.description !== saved.description || draft.prompt !== saved.prompt) { error.value = "请先保存资产设定"; return; }
  busy.value = true; error.value = ""; progress.value = "正在导入资产图片…";
  let path = "";
  try {
    path = await uploadWorkspaceFile(useWorkspaceFiles(directory), seriesAssetDirectory, file);
    await persist(addAssetImage(current, id, path, file.type), directory);
    refreshAssetDraft(id);
  } catch (cause) { error.value = `${cause instanceof Error ? cause.message : "图片导入失败"}${path ? `；图片文件保留在 ${path}，但尚未关联到资产` : ""}`; }
  finally { busy.value = false; progress.value = ""; }
  if (!error.value && path) { refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
async function chooseAssetImage(id: string, imageId: string) {
  if (shotEditsDirty()) { error.value = "请先保存或放弃未保存的分镜修改"; return; }
  await runChange("正在保存采用图片…", async current => selectAssetImage(current, id, imageId));
  if (!error.value) { refreshAssetDraft(id); refreshShots(selectedId.value); await syncAssetCanvases(id); }
}
let assetCanvasRetryTimer: ReturnType<typeof setTimeout> | undefined;
let assetCanvasRetryAttempts = 0;
onScopeDispose(() => clearTimeout(assetCanvasRetryTimer));
async function syncAssetCanvases(id: string, retrying = false) {
    if (!retrying) { clearTimeout(assetCanvasRetryTimer); assetCanvasRetryTimer = undefined; assetCanvasRetryAttempts = 0; }
    const directory = workspace.project?.directory, episode = selectedEpisode.value, seriesPath = activeSeriesPath.value;
    if (directory && episode) {
      busy.value = true; error.value = ""; progress.value = "正在更新本集画布中的资产图片…";
      try {
        for (const item of project.value?.episodes ?? []) {
          if (!item.canvasPath || !(item.canvasAssets?.some(binding => binding.assetId === id) || item.shots?.some(shot => shot.canvas?.assetNodes?.some(binding => binding.assetId === id)) || item.canvasVoices?.some(binding => binding.assetId === id))) continue;
          const target = await getSeriesCanvasAt(directory, item.canvasPath);
          await syncEpisodeAssets(directory, item.id, target.canvas, false);
          await target.flush();
        }
      }
      catch (cause) { error.value = cause instanceof Error ? cause.message : "画布资产更新失败"; }
      finally {
        busy.value = false; progress.value = "";
        if (/关联暂未保存/.test(error.value) && !/项目已在其他位置修改|待恢复节点与已有画布关联不一致/.test(error.value) && ++assetCanvasRetryAttempts < 15) {
          const retry = () => {
            assetCanvasRetryTimer = undefined;
            if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath) return;
            if (busy.value || loading.value || autoRunning.value || navigationOpen.value || shotEditsDirty() || sceneEditsDirty()) { assetCanvasRetryTimer = setTimeout(retry, 2000); return; }
            void syncAssetCanvases(id, true);
          };
          assetCanvasRetryTimer = setTimeout(retry, 2000);
        } else if (!error.value) assetCanvasRetryAttempts = 0;
      }
    }
}
function episodeAssets(current: SeriesProject, episodeId: string) {
  return (current.assets ?? []).filter(asset => !asset.episodeIds?.length || asset.episodeIds.includes(episodeId));
}
async function reviewStoryboard(choice: SeriesLanguageModel, basis: string, candidates: { board: number; scene: string; duration: number; dialogue: string; prompt: string; original?: string }[], cancelSignal?: AbortSignal, strict = true) {
  const signal = AbortSignal.any([boardPromptLifetime.signal, AbortSignal.timeout(600000), ...(cancelSignal ? [cancelSignal] : [])]);
  sceneProgressTitle.value = "分镜保存前核对";
  sceneProgressText.value = "正在核对台词、情绪与停顿、人物位置、素材编号和时长…\n";
  sceneProgressUsage.value = "";
  sceneProgressState.value = "running";
  sceneProgressVisible.value = true;
  try {
    const result = await ai.generate({ ...getNodeModelIdentity(choice), systemPrompt: storyboardReviewInstructions,
      prompt: `${basis}\n\n【待核对成稿】\n${JSON.stringify(candidates)}`, signal,
      onEvent: event => {
        if (event.type === "usage") sceneProgressUsage.value = `输入 ${event.input} · 输出 ${event.output} tokens`;
        if (event.type === "text" && event.delta) sceneProgressText.value += event.delta;
      },
    });
    signal.throwIfAborted();
    if (result.truncated) throw new Error("核对输出达到上限，核对未完成");
    const issues = readStoryboardReview(result.text, candidates.map(item => item.board));
    if (strict && issues.size) throw new Error(reviewFailureMessage(issues));
    sceneProgressText.value += issues.size ? `\n核对发现 ${issues.size} 板有问题，已标记待复核，正在保存。` : "\n核对通过，正在保存。";
    return issues;
  } catch (cause) {
    sceneProgressState.value = signal.aborted ? "stopped" : "failed";
    sceneProgressText.value += `\n${cause instanceof Error ? cause.message : "核对未完成，原内容保留"}`;
    throw cause;
  }
}
async function generateScriptStoryboard(signal?: AbortSignal, textChoice?: SeriesLanguageModel, target = { model: videoModel.value, resolution: videoSettings.value.resolution, ratio: videoSettings.value.ratio }) {
  const episode = selectedEpisode.value;
  if (!episode || episode.shots?.length || busy.value) return;
  let streamStarted = false;
  let usage = "";
  let flaggedBoards = 0;
  await runChange("AI 正在生成分镜草稿…", async current => {
    if (!episode.scenes?.length) throw new Error("请先生成分场大纲");
    if (episodeTitle.value !== episode.title || episodeScript.value !== episode.script || sceneEditsDirty()) {
      throw new Error("请先保存剧本和分场修改");
    }
    const outline = current.outlineModel;
    const choice = textChoice ?? (outline && modelChoices.value.find(item => item.value === getNodeModelKey(outline)))
      ?? optimizationModel.value ?? modelChoices.value[0];
    if (!choice) throw new Error("请先在设置中配置语言模型");
    const assets = current.assets ?? [];
    const scenes = episode.scenes;
    const durations = storyboardDurations(target.model, target.resolution);
    if (durations.length && !durations.some(value => value <= 15)) throw new Error("当前模型没有15秒以内的时长档位，请选择适合分镜的模型");
    const basis = originalStoryboardInput(scenes, assets, episode.id, { script: episode.script, visualStyle: current.visualStyle,
      visualStyleSpec: current.visualStyleSpec, durations, ratio: target.ratio, resolution: target.resolution });
    const result = await ai.generate({
      ...getNodeModelIdentity(choice), systemPrompt: originalStoryboardInstructions, prompt: basis, signal,
      onEvent: event => {
        if (event.type === "usage") {
          usage = `输入 ${event.input} · 输出 ${event.output} tokens`;
          if (streamStarted) sceneProgressUsage.value = usage;
          return;
        }
        if ((event.type !== "text" && event.type !== "reasoning") || !event.delta) return;
        if (!streamStarted) {
          streamStarted = true;
          storyboardCanvas.value = undefined;
          sceneProgressTitle.value = "生成分镜板";
          sceneProgressText.value = "";
          sceneProgressUsage.value = usage;
          sceneProgressState.value = "running";
          sceneProgressVisible.value = true;
        }
        sceneProgressText.value += event.delta;
        void nextTick(() => { if (sceneProgressBody.value) sceneProgressBody.value.scrollTop = sceneProgressBody.value.scrollHeight; });
      },
    });
    signal?.throwIfAborted();
    if (current !== project.value || selectedId.value !== episode.id) throw new Error("项目已变化，请重新打开本集");
    if (result.truncated) throw new Error("模型输出达到上限，分镜不完整，未保存。请改用输出上限更高的模型，或缩短本集剧本后重试");
    const rows = readStoryboardJson(result.text);
    if (!Array.isArray(rows)) throw new Error("分镜结果必须为完整列表，未保存");
    let generated = parseStoryboard(normalizeOriginalBoards(rows, scenes.length), scenes, assets);
    for (const [index, shot] of generated.entries()) {
      try { validateBoardDuration(shot.duration, durations); validateBoardPrompt(shot.description, shot.duration, shot.dialogue); }
      catch (cause) { throw new Error(`板 ${index + 1}：${cause instanceof Error ? cause.message : "分镜核对失败"}`); }
    }
    // 整集结果不因个别板核对未通过而作废：有问题的板标记待复核，核对未完成时全部标记。
    let issues: Map<number, string[]>;
    try {
      issues = await reviewStoryboard(choice, basis, generated.map((shot, index) => ({ board: index + 1, scene: shot.scene, duration: shot.duration, dialogue: shot.dialogue, prompt: shot.description })), signal, false);
    } catch (cause) {
      signal?.throwIfAborted();
      if (boardPromptLifetime.signal.aborted) throw cause;
      const reason = `保存前核对未完成：${(cause instanceof Error ? cause.message : "未知原因").replace(/，?原内容保留/, "")}`;
      issues = new Map(generated.map((_, index) => [index + 1, [reason]]));
    }
    signal?.throwIfAborted();
    flaggedBoards = issues.size;
    generated = generated.map((shot, index) => issues.has(index + 1) ? { ...shot, reviewIssues: issues.get(index + 1) } : shot);
    if (current !== project.value || selectedId.value !== episode.id) throw new Error("项目已变化，核对结果未保存，请重新打开本集");
    // The original saves the board draft first. Its independent canvas sync creates the nodes.
    deferredScriptBoardEpisodes.add(episode.id);
    return updateEpisode(current, episode.id, { productionStarted: true, shots: generated });
  });
  if (signal?.aborted) { if (streamStarted) sceneProgressState.value = "stopped"; return; }
  if (error.value) { sceneProgressState.value = "failed"; sceneProgressText.value += `\n${error.value}`; deferredScriptBoardEpisodes.delete(episode.id); ElMessage.error(error.value); return; }
  sceneProgressState.value = "done";
  refreshShots(episode.id);
  if (flaggedBoards) ElMessage.warning(`已生成 ${shots.value.length} 块分镜板，其中 ${flaggedBoards} 块核对发现问题，已标记待复核`);
  else ElMessage.success(`已生成 ${shots.value.length} 块分镜板`);
}

const rewriteVisible = ref(false), rewriteShotId = ref(""), rewriteInstruction = ref(""), rewriteRunning = ref(false), rewriteProgress = ref(""), rewriteError = ref("");
const rewriteResult = ref<{ shot: SeriesShot; issues: string[]; baseDescription: string }>();
let rewriteController: AbortController | undefined;
const rewriteBoard = computed(() => (selectedEpisode.value?.shots ?? []).findIndex(shot => shot.id === rewriteShotId.value) + 1);
const rewriteSides = computed(() => {
  const original = selectedEpisode.value?.shots?.find(shot => shot.id === rewriteShotId.value), result = rewriteResult.value;
  if (!original || !result) return [];
  return [{ title: "原稿", shot: original }, { title: "重写稿", shot: result.shot }].map(({ title, shot }) => ({
    title, duration: shot.duration, text: shot.description, shots: boardShotOutline(shot.description, original.dialogue).shots }));
});
function openBoardRewrite(shotId: string) {
  if (rewriteShotId.value !== shotId) { rewriteInstruction.value = ""; rewriteResult.value = undefined; }
  rewriteShotId.value = shotId; rewriteError.value = "";
  rewriteVisible.value = true;
}
function cancelBoardRewrite() { rewriteController?.abort(); }
onScopeDispose(cancelBoardRewrite);
// 重写结果先供对比，用户采用后才写入；台词与所属分场必须不变，格式与时长校验不通过则不给出结果。
async function runBoardRewrite() {
  const current = project.value, episode = selectedEpisode.value, shotId = rewriteShotId.value;
  const shots = episode?.shots ?? [], index = shots.findIndex(shot => shot.id === shotId), original = shots[index];
  if (!current || !episode || !original || busy.value) return;
  if (shotEditsDirty()) { rewriteError.value = "请先保存当前分镜修改"; return; }
  if (original.videoTask?.state === "pending") { rewriteError.value = "本板有待核查的视频任务，请先处理"; return; }
  const scenes = episode.scenes ?? [], sceneIndex = scenes.findIndex(scene => scene.title === original.scene) + 1;
  if (!sceneIndex) { rewriteError.value = "无法确定本板所属分场，请先检查分镜的场景"; return; }
  const outline = current.outlineModel;
  const choice = (outline && modelChoices.value.find(item => item.value === getNodeModelKey(outline))) ?? optimizationModel.value ?? modelChoices.value[0];
  if (!choice) { rewriteError.value = "请先在设置中配置语言模型"; return; }
  const assets = current.assets ?? [];
  const controller = rewriteController = new AbortController(), signal = controller.signal;
  busy.value = true; rewriteRunning.value = true; rewriteError.value = ""; rewriteResult.value = undefined; rewriteProgress.value = "AI 正在重写本板…";
  try {
    const durations = storyboardDurations(videoModel.value, videoSettings.value.resolution);
    const basis = originalStoryboardInput(scenes, assets, episode.id, { script: episode.script, visualStyle: current.visualStyle,
      visualStyleSpec: current.visualStyleSpec, durations, ratio: videoSettings.value.ratio, resolution: videoSettings.value.resolution });
    const context = boardContinuityContext(shots, shotId, assets);
    const result = await ai.generate({ ...getNodeModelIdentity(choice), systemPrompt: `${originalStoryboardInstructions}\n${boardRewriteInstructions}`,
      prompt: [basis, context, boardRewriteRequest(original, index + 1, sceneIndex, rewriteInstruction.value)].join("\n\n"), signal });
    if (result.truncated) throw new Error("模型输出达到上限，重写结果不完整，请重试");
    const rows = readStoryboardJson(result.text);
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error("重写结果必须只包含一块板，请重试");
    const shot = parseStoryboard(normalizeOriginalBoards(rows, scenes.length), scenes, assets)[0]!;
    const compact = (text: string) => text.replace(/\s+/g, "");
    if (shot.scene !== original.scene) throw new Error("重写结果改变了所属分场，请重试");
    if (compact(shot.dialogue) !== compact(original.dialogue)) throw new Error("重写结果改动了台词，请重试");
    validateBoardDuration(shot.duration, durations);
    validateBoardPrompt(shot.description, shot.duration, original.dialogue);
    rewriteProgress.value = "正在核对重写稿…";
    let issues: string[];
    try {
      const review = await reviewStoryboard(choice, `${basis}\n\n${context}`, [{ board: index + 1, scene: shot.scene, duration: shot.duration, dialogue: original.dialogue, prompt: shot.description, original: original.description }], signal, false);
      issues = review.get(index + 1) ?? [];
    } catch (cause) {
      signal.throwIfAborted();
      issues = [`保存前核对未完成：${(cause instanceof Error ? cause.message : "未知原因").replace(/，?原内容保留/, "")}`];
    }
    rewriteResult.value = { shot, issues, baseDescription: original.description };
  } catch (cause) {
    if (!signal.aborted) rewriteError.value = cause instanceof Error ? cause.message : "重写失败";
  } finally {
    if (rewriteController === controller) rewriteController = undefined;
    busy.value = false; rewriteRunning.value = false; rewriteProgress.value = "";
  }
}
async function adoptBoardRewrite() {
  const result = rewriteResult.value, episode = selectedEpisode.value, shotId = rewriteShotId.value;
  if (!result || !episode || busy.value) return;
  if (shotEditsDirty()) { rewriteError.value = "请先保存当前分镜修改"; return; }
  // 保留分镜 ID 与画布、视频候选等关联；内容变化后提示词与分镜图会显示未更新，已选视频标记复核。
  await runChange("正在保存重写的分镜…", async latest => {
    const shots = latest.episodes.find(item => item.id === episode.id)?.shots ?? [];
    const original = shots.find(shot => shot.id === shotId);
    if (!original || original.description !== result.baseDescription) throw new Error("本板在重写期间已被修改，请重新生成");
    const next = { ...original, boardTitle: result.shot.boardTitle, scene: result.shot.scene, description: result.shot.description, duration: result.shot.duration,
      assetRefs: result.shot.assetRefs, reviewIssues: result.issues.length ? result.issues : undefined };
    return updateEpisode(latest, episode.id, { shots: shots.map(shot => shot.id === shotId ? next : shot) });
  });
  if (error.value) { rewriteError.value = error.value; return; }
  refreshShots(episode.id);
  rewriteVisible.value = false; rewriteResult.value = undefined; rewriteInstruction.value = "";
  ElMessage.success("已采用重写稿，旧版本已存入历史分镜");
}
async function generateStoryboard(enteringProduction = false) {
  if (!project.value?.sourceVideoMode) return generateScriptStoryboard();
  const episode = selectedEpisode.value;
  if (legacySourceProduction.value || busy.value || !episode || !episode.scenesConfirmed) return;
  if (episodeTitle.value !== episode.title || episodeScript.value !== episode.script) { error.value = "请先保存并确认当前剧本修改"; return; }
  if (JSON.stringify(scenes.value) !== JSON.stringify(episode.scenes ?? [])) { error.value = "请先保存并确认分场修改"; return; }
  if (episode.shots?.length) {
    const ok = await ElMessageBox.confirm("重新生成将替换本集现有分镜，是否继续？", "替换分镜", { type: "warning" }).then(() => true, () => false);
    if (!ok) return;
  }
  storyboardError.value = "";
  storyboardCanvas.value = undefined;
  sceneProgressTitle.value = "生成分镜板"; sceneProgressText.value = ""; sceneProgressUsage.value = ""; sceneProgressState.value = "running"; sceneProgressVisible.value = true;
  await runChange("AI 正在生成分镜草稿…", async current => {
    const assets = current.assets ?? [];
    const choices = await ai.getModels(undefined, true);
    const choice = choices.find(item => model.value && getNodeModelKey(item) === getNodeModelKey(model.value)) ?? choices.find(item => item.providerId === "toonflowChatgpt" && /gpt/i.test(item.modelId)) ?? choices[0];
    if (!choice) throw new Error("请先在设置中配置语言模型");
    const result = await ai.generate({ ...getNodeModelIdentity(choice), onEvent: event => {
      if (event.type === "usage") { sceneProgressUsage.value = `输入 ${event.input} · 输出 ${event.output} tokens`; return; }
      if (event.type !== "text") return;
      sceneProgressText.value = (sceneProgressText.value + event.delta).slice(-100000);
      void nextTick(() => { if (sceneProgressBody.value) sceneProgressBody.value.scrollTop = sceneProgressBody.value.scrollHeight; });
    }, systemPrompt: storyboardInstructions, prompt: storyboardInput(episode.scenes ?? [], assets, current.visualStyleSpec || current.visualStyle) }, choice);
    if (current !== project.value || selectedId.value !== episode.id) throw new Error("项目已变化，请重新打开本集");
    const generated = parseStoryboard(parseJson(result.text), episode.scenes ?? [], assets);
    return updateEpisode(current, episode.id, { productionStarted: true, shots: generated });
  });
  storyboardError.value = error.value;
  sceneProgressState.value = error.value ? "failed" : "done";
  if (error.value) return;
  refreshShots(episode.id);
  if (enteringProduction || (episode.sourceVideo?.analysisMode === "reaVideo" && !episode.canvasPath)) {
    await prepareStoryboardCanvas(episode.id);
  }
}
async function prepareStoryboardCanvas(episodeId: string) {
  storyboardCanvas.value = { episodeId, pending: true, message: "分镜板已保存，正在同步本集画布…" };
  draftSyncAttempts = 0;
  clearTimeout(draftSyncTimer);
  draftSyncTimer = undefined;
  await runDraftCanvasSync();
}
// 只在实际进入本集制作页时自动准备一次；失败后保留手动重试入口。
const visibleProductionEpisode = computed(() => props.active && !legacySourceProduction.value && seriesStage.value === "video" ? selectedEpisode.value?.id : undefined);
let attemptedEpisode: string | undefined;
watch([visibleProductionEpisode, busy, loading, autoRunning], ([id, working, opening, automatic]) => {
  if (id !== attemptedEpisode) attemptedEpisode = undefined;
  if (!id || working || opening || automatic || attemptedEpisode === id) return;
  attemptedEpisode = id;
  const episode = selectedEpisode.value;
  if (!episode?.productionStarted || !episode.scenesConfirmed) return;
  if (!episode.shots?.length) void generateStoryboard(true);
  else if (episode.sourceVideo?.analysisMode === "reaVideo" && !episode.canvasPath) void prepareStoryboardCanvas(id);
  else scheduleDraftSync();
}, { flush: "post" });
function addShot() {
  if (!selectedEpisode.value?.scenesConfirmed) return;
  shots.value.push({ id: crypto.randomUUID(), scene: scenes.value[0]?.title ?? "", description: "", dialogue: "", duration: 5 });
}
function setShotAssets(shot: SeriesShot, ids: string[]) {
  shot.assetRefs = ids.map(id => {
    const previous = shot.assetRefs?.find(ref => ref.assetId === id);
    const asset = project.value?.assets?.find(item => item.id === id);
    if (!asset) throw new Error("所选资产不存在，请重新打开项目");
    return previous ?? { assetId: id, ...(asset.selectedImageId ? { imageId: asset.selectedImageId } : {}) };
  });
}
function setShotDerivative(shot: SeriesShot, assetId: string, name: string) {
  const asset = project.value?.assets?.find(item => item.id === assetId);
  if (!asset) throw new Error("资产不存在");
  const imageId = name ? asset.derivativeImages?.find(item => item.name === name)?.selectedImageId : asset.selectedImageId;
  shot.assetRefs = (shot.assetRefs ?? []).map(ref => ref.assetId === assetId ? { assetId, ...(name ? { derivative: name } : {}), ...(imageId ? { imageId } : {}) } : ref);
}
function refreshShotAssetImages(shot: SeriesShot) {
  shot.assetRefs = (shot.assetRefs ?? []).map(ref => {
    const asset = project.value?.assets?.find(item => item.id === ref.assetId);
    const imageId = ref.derivative ? asset?.derivativeImages?.find(item => item.name === ref.derivative)?.selectedImageId : asset?.selectedImageId;
    return { assetId: ref.assetId, ...(ref.derivative ? { derivative: ref.derivative } : {}), ...(imageId ? { imageId } : {}) };
  });
}
const frameSettings = ref<Record<string, { first: string; last: string }>>({});
function setFrameMode(shotId: string, enabled: boolean) {
  if (enabled) frameSettings.value[shotId] = { first: "", last: "" };
  else delete frameSettings.value[shotId];
}
const videoModeSchema = z.union([z.enum(["singleImage", "startEndRequired", "endFrameOptional", "startFrameOptional", "text"]), z.array(z.templateLiteral([z.enum(["image", "video", "audio"]), "Reference:", z.number()])).min(1).max(3)]);
function prepareVideoRequest(directory: string, shot: SeriesShot, choice: NodeMediaModel, config = videoSettings.value): { request: NodeVideoRequest; task: Omit<ShotVideoTask, "taskId" | "state" | "createdAt"> } {
  // 衍生状态缺图或参考状态待确认时，shotReferences 会直接略去该资产；提交前拦截，避免角色在没有参考图时出片。
  const missing = (shot.assetRefs ?? []).flatMap(ref => {
    const asset = project.value?.assets?.find(item => item.id === ref.assetId);
    if (!asset) return [];
    if (ref.needsReview) return [`「${asset.name}」参考状态待确认`];
    if (ref.derivative && !asset.derivativeImages?.find(item => item.name === ref.derivative)?.selectedImageId) return [`「${asset.name}（${ref.derivative}）」衍生图尚未采用`];
    return [];
  });
  if (missing.length) throw new Error(`${missing.join("、")}，请先在资产设定中生成并采用，或在本板改用原资产图`);
  const refs = shotReferences(shot, project.value?.assets ?? []);
  const { images: references, voices: voiceReferences } = refs;
  const frames = frameSettings.value[shot.id];
  if (frames && voiceReferences.length) throw new Error("首尾帧模式无法使用音色参考，请更换支持音色参考的模型");
  let selected: NonNullable<NodeMediaModel["mode"]>[number] | undefined;
  if (frames) {
    selected = choice.mode?.find(mode => mode === "startEndRequired" || mode === "startFrameOptional" || mode === "endFrameOptional");
    if (!selected) throw new Error("当前模型不支持指定首尾帧，请更换模型或关闭首尾帧选项");
    if (!frames.first || !frames.last || frames.first === frames.last) throw new Error("请选择两张不同的资产图片作为首帧和尾帧");
    if (references.length !== 2 || !references.some(item => item.assetId === frames.first) || !references.some(item => item.assetId === frames.last)) throw new Error("首尾帧模式需要且仅能引用所选的两张资产图片，请调整本板关联资产");
  } else if (references.length || voiceReferences.length) {
    const candidates = (choice.mode ?? []).filter(Array.isArray);
    const capacity = (mode: string[], kind: "image" | "audio") => Number(mode.find(item => item.startsWith(`${kind}Reference:`))?.split(":")[1] ?? 0);
    selected = candidates.find(mode => capacity(mode, "image") >= references.length && capacity(mode, "audio") >= voiceReferences.length);
    if (!selected && voiceReferences.length) throw new Error(`本板需要 ${voiceReferences.length} 个音色参考，当前模型不支持或数量不足，请更换模型`);
    if (!selected) {
      const maximum = Math.max(0, ...candidates.map(mode => capacity(mode, "image")));
      throw new Error(maximum ? `本板引用 ${references.length} 张图片，当前模型最多支持 ${maximum} 张参考图，请调整关联资产或更换模型` : "当前模型不支持参考图，请更换支持参考图的模型或调整关联资产");
    }
  } else if (choice.mode?.length) {
    selected = choice.mode.find(mode => mode === "text");
    if (!selected) throw new Error("当前模型不支持文字生成；请关联资产图片并选择支持参考图的模型");
  }
  const mode = selected === undefined ? undefined : videoModeSchema.parse(selected);
  const duration = shot.duration;
  validateBoardDuration(duration, storyboardDurations(choice, config.resolution));
  const prompt = shotReferencePrompt(shot, refs);
  const identity = getNodeModelIdentity(choice);
  const images = references.map(({ path, mimeType }) => ({ path, mimeType }));
  const frameMode = mode === "startEndRequired" || mode === "endFrameOptional" || mode === "startFrameOptional";
  const firstFrame = frameMode ? images[references.findIndex(item => item.assetId === frames?.first)] : undefined;
  const lastFrame = frameMode ? images[references.findIndex(item => item.assetId === frames?.last)] : undefined;
  const referenceOrder: NonNullable<NodeVideoRequest["referenceOrder"]> = [...references.map((item, index) => frameMode ? { type: item.assetId === frames?.first ? "firstFrame" as const : "lastFrame" as const } : { type: "image" as const, index }), ...voiceReferences.map((_, index) => ({ type: "audio" as const, index }))];
  const request: NodeVideoRequest = { directory, ...identity, prompt, outputDirectory: seriesVideoDirectory, duration, ...(choice.imageRatios?.includes(config.ratio) ? { ratio: config.ratio } : {}), resolution: config.resolution || undefined, mode, generateAudio: choice.audio === "optional" || choice.audio, other: { ...config.other }, ...(frameMode ? { firstFrame, lastFrame } : { images, ...(voiceReferences.length ? { audios: voiceReferences.map(({ path, mimeType }) => ({ path, mimeType })) } : {}) }), referenceOrder };
  const task = { ...identity, prompt, duration, ratio: request.ratio ?? "", ...(request.resolution ? { resolution: request.resolution } : {}), ...(mode ? { mode } : {}), references: references.map(({ name: _name, derivative: _derivative, ...item }) => item), ...(voiceReferences.length ? { voiceReferences: voiceReferences.map(({ name: _name, ...item }) => item) } : {}) };
  return { request, task };
}
// 请求只在模型声明支持所选画幅时才带上 ratio，否则按模型默认画幅出片；这里只提示，不拦截。
function ratioNotice(choice: NodeMediaModel, ratio: string) {
  if (!choice.imageRatios?.length) return "当前视频模型未声明支持的画幅，将按模型默认画幅生成，可能不是所需画幅";
  if (!choice.imageRatios.includes(ratio)) return ratio ? `所选画幅 ${ratio} 不在当前视频模型支持的列表中，将按模型默认画幅生成` : "未选择画幅，将按模型默认画幅生成";
  return "";
}
function newVideoTask(task: ReturnType<typeof prepareVideoRequest>["task"]): ShotVideoTask {
  return { ...task, taskId: crypto.randomUUID(), state: "pending", createdAt: new Date().toISOString() };
}
function refreshShots(episodeId: string) {
  if (selectedId.value !== episodeId) return;
  const episode = project.value?.episodes.find(item => item.id === episodeId);
  if (episode) shots.value = JSON.parse(JSON.stringify(episode.shots ?? [])) as SeriesShot[];
}
type VideoProductionItem = { episodeId: string; shotId: string; request: NodeVideoRequest; task: ShotVideoTask };
function serializeSeriesOperations() {
  let queue = Promise.resolve();
  return (run: () => Promise<void>) => {
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  };
}
function videoWriter(directory: string, seriesPath: string, serialize = serializeSeriesOperations()) {
  return (update: (latest: SeriesProject) => SeriesProject) => serialize(async () => {
    if (!project.value || activeSeriesPath.value !== seriesPath || workspace.project?.directory !== directory) throw new Error("剧集项目已切换，请返回原项目检查任务");
    await persist(update(project.value), directory);
    refreshShots(selectedId.value);
  });
}
async function runShotVideo(item: VideoProductionItem, cancellation: VideoBatchCancellation, write: ReturnType<typeof videoWriter>, stopped?: () => boolean) {
  const { episodeId, shotId, request, task } = item;
  const saveState = (state: ShotVideoTask["state"], message?: string) => write(latest => setVideoTask(latest, episodeId, shotId, { ...task, state, message }));
  await saveState("pending");
  if (cancellation.stopped || stopped?.()) { await saveState("cancelled"); return; }
  const signal = cancellation.register(task.taskId);
  activeVideoTasks.value.add(task.taskId);
  try {
    let terminal: "failed" | "cancelled" | undefined;
    let files: Awaited<ReturnType<typeof ai.generateVideo>>;
    try {
      files = await ai.generateVideo(request, undefined, { taskId: task.taskId, isCancelled: () => signal.aborted, onStatus(status) {
        if (status.state === "failed" || status.state === "cancelled") terminal = status.state;
      } });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "视频生成未完成";
      if (terminal === "cancelled") { await saveState("cancelled", message); return; }
      if (terminal === "failed" || (cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected) {
        await saveState("failed", message);
        return message;
      }
      throw new Error(`${message}；请检查任务状态，确认前不会重新提交。`);
    }
    await write(latest => completeVideoTask(latest, episodeId, shotId, task.taskId, files));
  } finally {
    cancellation.finish(task.taskId);
    activeVideoTasks.value.delete(task.taskId);
    cancellingVideoTasks.value.delete(task.taskId);
  }
}
async function generateShotVideo(shotId: string) {
  const directory = workspace.project?.directory, current = project.value, episode = selectedEpisode.value, choice = videoModel.value;
  const shot = episode?.shots?.find(item => item.id === shotId);
  if (!directory || !current || !episode || !shot || !choice || busy.value) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  if (shot.videoTask?.state === "pending") { error.value = "本板已有待核查的视频任务"; return; }
  if (promptOutdated(shot, project.value?.assets ?? [])) {
    const ok = await ElMessageBox.confirm("本板的视频提示词是根据修改前的分镜生成的，分镜之后的修改不会体现在视频中。仍使用旧提示词生成？", "提示词未随分镜更新", {
      type: "warning", confirmButtonText: "仍然生成", cancelButtonText: "取消",
    }).then(() => true, () => false);
    if (!ok || busy.value) return;
  }
  const seriesPath = activeSeriesPath.value;
  busy.value = true; error.value = ""; progress.value = "正在生成分镜视频…";
  try {
    const { request, task } = prepareVideoRequest(directory, shot, choice);
    const notice = ratioNotice(choice, videoSettings.value.ratio);
    if (notice) ElMessage.warning(notice);
    const cancellation = videoBatch = new VideoBatchCancellation(id => ai.cancelMedia(directory, id));
    try {
      const failure = await runShotVideo({ episodeId: episode.id, shotId, request, task: newVideoTask(task) }, cancellation, videoWriter(directory, seriesPath));
      if (failure) error.value = failure;
    }
    finally { if (videoBatch === cancellation) videoBatch = undefined; }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "视频生成失败"; }
  finally { busy.value = false; progress.value = ""; }
}
function canvasPrompt(shot: SeriesShot) {
  return shotReferencePrompt(shot, shotReferences(shot, project.value?.assets ?? []));
}
function savedPrompt(shot: SeriesShot, text: string) {
  return { videoPrompt: text.trim() || undefined, videoPromptRefs: text.trim() ? shotReferences(shot, project.value?.assets ?? []).available : undefined, videoPromptBasis: text.trim() ? promptBasis(shot, project.value?.assets ?? []) : undefined };
}
function canReplaceCanvasPrompt(shot: SeriesShot, actual: string, desired: string) {
  if (!actual || actual === desired || actual === shot.canvas?.lastPrompt || (shot.promptSyncPending && actual === shot.videoPrompt)) return true;
  return sameLegacyReferenceText(shot, actual, desired);
}
function sameLegacyReferenceText(shot: SeriesShot, actual: string, desired: string) {
  if (!shot.videoPrompt || !actual.includes("{{ref")) return false;
  return canvasPrompt({ ...shot, videoPrompt: actual, videoPromptRefs: undefined }) === desired;
}
async function recoverLegacyReferenceText(directory: string, episodeId: string, canvas: CanvasContext) {
  const current = project.value;
  const boards = current?.episodes.find(item => item.id === episodeId)?.shots ?? [];
  const candidates = boards.filter(shot => shot.videoPrompt && !shot.promptSyncPending && shot.canvas?.canvasId === canvas.id && shot.canvas.lastPrompt === canvasPrompt(shot));
  if (!current || !candidates.length) return;
  // Read the saved canvas once. The retry checks the live node again before writing.
  const file = await useWorkspaceFiles(directory).readJson(canvas.id);
  const parsed = z.object({ nodes: z.array(z.object({ id: z.string(), data: z.unknown() })) }).parse(file);
  const nodes = new Map(parsed.nodes.map(node => [node.id, node.data]));
  let next = current;
  for (const shot of candidates) {
    const node = z.object({ prompt: z.string() }).safeParse(nodes.get(shot.canvas!.nodeId));
    const desired = shot.canvas!.lastPrompt!;
    if (node.success && node.data.prompt !== desired && sameLegacyReferenceText(shot, node.data.prompt, desired)) next = setPromptSyncPending(next, episodeId, shot.id, true);
  }
  if (next !== current && project.value === current && workspace.project?.directory === directory) await persist(next, directory);
}
function promptDrawerText(shot: SeriesShot) {
  const source = sourceVideoBoardMap.value.get(shot.id);
  return source ? source.prompt : shot.videoPrompt || canvasPrompt(shot);
}
function showPromptDraft(text: string) {
  promptDraft.value = text;
  promptChinese.value = "";
  promptLanguage.value = "original";
}
function openPromptDrawer(shotId: string) {
  const shot = videoPageShots.value.find(item => item.id === shotId);
  if (!shot) return;
  promptDrawerId.value = shotId;
  showPromptDraft(promptDrawerText(shot));
  promptDrawerVisible.value = true;
}
async function openPromptBoardEditor() {
  const shot = promptDrawerShot.value;
  if (!shot || busy.value) return;
  const source = sourceVideoBoardMap.value.get(shot.id);
  if (promptDraft.value !== promptDrawerText(shot)) {
    ElMessage.warning("请先保存提示词修改");
    return;
  }
  promptDrawerVisible.value = false;
  if (source) {
    openSourceBoardDetails(shot.id, promptDrawerIndex.value + 1);
    return;
  }
  expandedShotId.value = shot.id;
  await nextTick();
  document.getElementById(`seriesVideoEditor-${shot.id}`)?.scrollIntoView({ block: "nearest" });
}
async function showChinesePrompt() {
  if (promptChinese.value) { promptLanguage.value = "chinese"; return; }
  const directory = workspace.project?.directory, choice = optimizationModel.value, source = promptDraft.value;
  if (!directory || !choice || !source.trim() || busy.value) return;
  busy.value = true; translatingPrompt.value = true; error.value = "";
  try {
    const result = await ai.generate({ ...getNodeModelIdentity(choice), directory, systemPrompt: "将视频提示词翻译成中文，仅输出译文。保留所有 {{ref N}} 引用、字段名称、人物姓名、对白原文、数字和时间标记；不要增删剧情。", prompt: source });
    if (!validatePromptTranslation(source, result.text)) throw new Error("译文为空或素材引用不一致，请重试");
    if (promptDraft.value !== source || workspace.project?.directory !== directory) throw new Error("原文已变化，请重新翻译");
    promptChinese.value = result.text.trim(); promptLanguage.value = "chinese";
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "翻译失败，请重试"; }
  finally { busy.value = false; translatingPrompt.value = false; }
}
function restorePromptTemplate() {
  const shot = promptDrawerShot.value;
  if (shot) showPromptDraft(canvasPrompt({ ...shot, videoPrompt: undefined }));
}
async function saveDrawerPrompt() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, id = promptDrawerId.value;
  if (!directory || !episode || !project.value || busy.value) return;
  const original = sourceVideoBoardMap.value.get(id);
  if (original) {
    if (await sourceVideoControls.value?.savePrompt(original.index, promptDraft.value)) {
      promptDrawerVisible.value = false;
      ElMessage.success("视频提示词已保存");
    }
    return;
  }
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  busy.value = true; error.value = "";
  try {
    const shot = episode.shots?.find(item => item.id === id);
    if (!shot) throw new Error("分镜已删除，请重新选择");
    await persistRecoverable(saveShotPrompt(project.value, episode.id, id, savedPrompt(shot, promptDraft.value)), directory);
    const key = `${episode.id}:${id}`;
    promptRetryBlocked.delete(key); promptRetryAttempts.delete(key); promptRetryAfter.delete(key);
    refreshShots(episode.id); promptDrawerVisible.value = false; ElMessage.success("视频提示词已保存");
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "保存提示词失败"; }
  finally { busy.value = false; }
}
async function optimizeDrawerPrompt() {
  const id = promptDrawerId.value;
  const before = promptDrawerShot.value && promptDrawerText(promptDrawerShot.value);
  await optimizeVideoPrompts(id);
  const shot = promptDrawerShot.value;
  if (!promptDrawerVisible.value || promptDrawerId.value !== id || !shot) return;
  const text = promptDrawerText(shot);
  if (!error.value || text !== before) showPromptDraft(text);
}
async function completeEpisode() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, current = project.value;
  if (!directory || !episode || !current || busy.value || !canCompleteEpisode.value) return;
  const legacy = legacySourceProduction.value;
  if (legacy && shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  busy.value = true; error.value = "";
  try {
    if (!episode.completed) await persistRecoverable(updateEpisode(current, episode.id, { completed: true }), directory, legacy);
    ElMessage.success(legacy ? `第 ${episode.number} 集制作完成` : `第 ${episode.number} 集制作完成；可在顶部新建下一集`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "保存完成状态失败"; }
  finally { busy.value = false; }
}
const boardPromptLifetime = new AbortController();
onScopeDispose(() => boardPromptLifetime.abort());
async function optimizeBoardFile(directory: string, runId: string, file: string, model: string, shot: SeriesShot, input: string, materials: ReturnType<typeof shotReferences>, continuity: string, signal?: AbortSignal) {
  const frames = frameSettings.value[shot.id];
  const frameIndex = (id: string) => materials.images.findIndex(image => image.assetId === id) + 1;
  if (frames && (!frameIndex(frames.first) || !frameIndex(frames.last) || frames.first === frames.last || materials.images.length !== 2 || materials.voices.length)) {
    throw new Error("请为首尾帧选择两张不同的可用资产图片，或关闭首尾帧选项");
  }
  const mode = frames ? "FL2VA" : materials.available.length ? "Ref2VA" : "T2VA";
  const guide = mode === "Ref2VA" ? "ref" : "base";
  const frameNote = frames ? `首帧 {{ref ${frameIndex(frames.first)}}}，尾帧 {{ref ${frameIndex(frames.last)}}}。` : "";
  const prompt = [
    `/skill:h3-prompt-writing 本板素材模式为 ${mode}。${frameNote}请先使用 read 读取技能目录中的 references/${guide}-en.txt，再按该指南写作。`,
    "保留指南的字段名；正文用中文。严格保留原稿的剧情、时长、有图资产名{{ref N}}、音色编号及无图的 @资产名。保留对应镜头的环境音效及发生时机。不要给无图资产编号。",
    boardOptimizationConstraints,
    continuity,
    `用 write 把完整成稿写入 ${file}，不要写入其他文件。只优化提示词，不生成媒体，不提问。写完简短回复已完成。`,
    "", "待优化的提示词：", input,
  ].join("\n");
  return runBoardPromptFile(directory, runId, file, model, guide, prompt, signal);
}
async function runBoardPromptFile(directory: string, runId: string, file: string, model: string, guide: "base" | "ref", prompt: string, cancelSignal?: AbortSignal) {
  if (!workspace.runBoardPrompt) throw new Error("右侧 Agent 尚未就绪");
  const signals = [boardPromptLifetime.signal, AbortSignal.timeout(600000)];
  if (cancelSignal) signals.push(cancelSignal);
  const signal = AbortSignal.any(signals);
  await workspace.runBoardPrompt({ directory, model, prompt, runId, guide, signal });
  signal.throwIfAborted();
  const text = (await useWorkspaceFiles(directory).readText(file)).trim();
  if (!text) throw new Error("Agent 写出的分镜成稿为空");
  return text;
}

async function syncOptimizedPrompt(directory: string, episodeId: string, shotId: string) {
  const seriesPath = activeSeriesPath.value, projectId = project.value?.id;
  const episode = project.value?.episodes.find(item => item.id === episodeId);
  let shot = episode?.shots?.find(item => item.id === shotId);
  const canvasPath = shot?.canvas?.canvasId ?? episode?.canvasPath;
  if (!episode || !shot || !canvasPath) throw new Error("提示词已保存；画布未就绪，请稍后同步画布");
  function checkProject() {
    if (!project.value || project.value.id !== projectId || activeSeriesPath.value !== seriesPath || workspace.project?.directory !== directory)
      throw new Error("剧集项目已切换，请重新同步");
    return project.value;
  }
  const target = await getSeriesCanvasAt(directory, canvasPath);
  const canvas = target.canvas;
  checkProject();
  // Explicit resets follow the last synced template, independent of edits on the canvas.
  if (shot.promptSyncPending === "reset" && shot.canvas) {
    const binding = shot.canvas;
    const text = boardPromptForCanvasSync(shot, shotReferences(shot, checkProject().assets ?? []));
    if (binding.lastPrompt !== text) {
      await canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:setPrompt", args: { prompt: text } } });
      await target.flush();
    }
    const synced = setShotCanvas(checkProject(), episodeId, shotId, { ...binding, lastPrompt: text });
    await persistRecoverable(setPromptSyncPending(synced, episodeId, shotId, false), directory, false);
    refreshShots(episodeId);
    return;
  }
  if (!shot.canvas) {
    const index = episode.shots!.findIndex(item => item.id === shotId);
    const pending = await recoverableCanvasNode(directory, episodeId, canvas, "shot", shotId, { type: "remote-videoGenerationNode", position: { x: 460, y: index * 300 }, label: `第${episode.number}集 · 板${index + 1}` });
    await target.flush();
    await persistRecoverable(setShotCanvas(checkProject(), episodeId, shotId, { canvasId: canvas.id, nodeId: pending.nodeId }), directory);
    clearPendingCanvasNode(pending.key);
    shot = checkProject().episodes.find(item => item.id === episodeId)!.shots!.find(item => item.id === shotId)!;
  }
  const binding = shot.canvas!;
  reconcilePendingCanvasNode(directory, episodeId, canvas.id, "shot", shotId, binding.nodeId);
  const text = canvasPrompt(shot);
  const actual = await readCanvasPrompt(canvas, binding.nodeId);
  if (!canReplaceCanvasPrompt(shot, actual, text))
    throw new Error("提示词已保存；画布提示词有未同步修改，请先提取后同步");
  checkProject();
  const isEpisodeCanvas = episode.canvasPath === canvas.id;
  if (isEpisodeCanvas && shotReferences(shot, project.value?.assets ?? []).available.length) {
    await syncEpisodeAssets(directory, episodeId, canvas, true, false, shotId);
    checkProject();
  }
  if (actual !== text) await canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:setPrompt", args: { prompt: text } } });
  const latestProject = checkProject();
  const latest = latestProject.episodes.find(item => item.id === episodeId)!;
  const scoped = isEpisodeCanvas ? latest : { ...latest, canvasAssets: binding.assetNodes, canvasVoices: undefined };
  const assetNodes = await syncShotReferences(canvas, scoped, shot, latestProject.assets ?? []);
  await target.flush();
  const synced = setShotCanvas(checkProject(), episodeId, shotId, { ...binding, assetNodes, lastPrompt: text });
  await persistRecoverable(setPromptSyncPending(synced, episodeId, shotId, false), directory);
  refreshShots(episodeId);
}
let promptRetryTimer: ReturnType<typeof setTimeout> | undefined;
let promptRetryDisposed = false;
let promptRetryRunning = false;
const promptRetryAttempts = new Map<string, number>();
const promptRetryAfter = new Map<string, number>();
const promptRetryBlocked = new Set<string>();
function schedulePromptRetry() {
  if (promptRetryDisposed || promptRetryRunning || promptRetryTimer || busy.value || loading.value || autoRunning.value || navigationOpen.value || shotEditsDirty() || !navigator.onLine) return;
  const directory = workspace.project?.directory, path = activeSeriesPath.value;
  const candidates = project.value?.episodes.flatMap(episode => (episode.shots ?? []).flatMap(shot => {
    const key = `${episode.id}:${shot.id}`;
    return shot.promptSyncPending && !promptRetryBlocked.has(key) ? [{ episode, shot, key, readyAt: promptRetryAfter.get(key) ?? 0 }] : [];
  }));
  const next = candidates?.sort((a, b) => a.readyAt - b.readyAt)[0];
  if (!directory || !next) return;
  const { episode, shot, key } = next;
  promptRetryTimer = setTimeout(async () => {
    promptRetryTimer = undefined;
    if (promptRetryDisposed) return;
    if (busy.value || loading.value || autoRunning.value || navigationOpen.value || shotEditsDirty() || workspace.project?.directory !== directory || activeSeriesPath.value !== path) { schedulePromptRetry(); return; }
    const current = project.value?.episodes.find(item => item.id === episode.id)?.shots?.find(item => item.id === shot.id);
    if (!current?.promptSyncPending) { schedulePromptRetry(); return; }
    promptRetryRunning = true;
    let ownsBusy = false;
    try {
      // Canvas persistence already owns its save queue. Retry a failed flush without
      // locking the series UI; acquire the task lock only when it is ready to sync.
      const canvasPath = current.canvas?.canvasId ?? project.value?.episodes.find(item => item.id === episode.id)?.canvasPath;
      if (!canvasPath) throw new Error("提示词已保存；画布未就绪，请稍后同步画布");
      const target = await getSeriesCanvasAt(directory, canvasPath);
      await target.flush();
      if (promptRetryDisposed || busy.value || loading.value || autoRunning.value || navigationOpen.value || shotEditsDirty()
        || workspace.project?.directory !== directory || activeSeriesPath.value !== path) return;
      const latest = project.value?.episodes.find(item => item.id === episode.id)?.shots?.find(item => item.id === shot.id);
      if (!latest?.promptSyncPending) return;
      busy.value = true;
      ownsBusy = true;
      await syncOptimizedPrompt(directory, episode.id, shot.id);
      promptRetryAttempts.delete(key); promptRetryAfter.delete(key);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "画布同步失败";
      const attempts = (promptRetryAttempts.get(key) ?? 0) + 1;
      promptRetryAttempts.set(key, attempts);
      if (message.includes("画布提示词有未同步修改")) {
        promptRetryBlocked.add(key);
        error.value = `板 ${(episode.shots ?? []).findIndex(item => item.id === shot.id) + 1}：${message}`;
      } else {
        promptRetryAfter.set(key, Date.now() + Math.min(30000, 2000 * 2 ** Math.min(attempts - 1, 4)));
      }
    } finally {
      if (ownsBusy) busy.value = false;
      promptRetryRunning = false;
      schedulePromptRetry();
    }
  }, Math.max(400, next.readyAt - Date.now()));
}
function resumePromptRetry() {
  clearTimeout(promptRetryTimer); promptRetryTimer = undefined;
  promptRetryAttempts.clear(); promptRetryAfter.clear(); schedulePromptRetry();
}
watch([() => selectedId.value, () => activeSeriesPath.value, () => getCanvas?.()?.id], () => { promptRetryBlocked.clear(); resumePromptRetry(); });
window.addEventListener("online", resumePromptRetry);
watch([busy, loading, autoRunning, navigationOpen, () => project.value?.episodes.flatMap(item => item.shots?.filter(shot => shot.promptSyncPending).map(shot => shot.id) ?? []).join("|")], schedulePromptRetry);
onScopeDispose(() => { promptRetryDisposed = true; clearTimeout(promptRetryTimer); window.removeEventListener("online", resumePromptRetry); });
async function optimizeSourceVideoPrompts(shotId?: string) {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, choice = optimizationModel.value;
  if (!directory || !episode?.sourceVideo || busy.value || sourceVideoControls.value?.busy) return;
  if (!choice) { error.value = "请先选择已授权的语言模型"; return; }
  const targets = sourceOptimizationBoards.value.filter(item => shotId ? item.board.id === shotId : !item.source.optimizedPrompt);
  if (!targets.length) {
    ElMessage.info(!shotId && sourceOptimizationBoards.value.length ? "本集可优化的原片分镜已全部优化" : "当前没有可优化的原片分镜");
    return;
  }
  const seriesPath = activeSeriesPath.value;
  const stillActive = () => !boardPromptLifetime.signal.aborted && workspace.project?.directory === directory
    && activeSeriesPath.value === seriesPath && selectedId.value === episode.id;
  const roleNames = sourceVideoControls.value?.roles.map(role => role.subject) ?? [];
  const files = useWorkspaceFiles(directory);
  const failures: string[] = [];
  let completed = 0;
  busy.value = true; optimizingPrompts.value = true; error.value = "";
  try {
    for (const [position, target] of targets.entries()) {
      if (!stillActive()) break;
      const boardNumber = sourceVideoBoards.value.findIndex(item => item.board.id === target.board.id) + 1;
      optimizingBoardId.value = target.board.id;
      progress.value = shotId ? `正在优化板 ${boardNumber} 提示词…` : `正在优化第 ${position + 1} / ${targets.length} 板提示词…`;
      const runId = crypto.randomUUID();
      const file = `assets/series/prompts/${runId}.md`;
      const prompt = [
        "/skill:h3-prompt-writing 本板是 Ref2VA 原片编辑。先使用 read 读取技能目录中的 references/ref-en.txt，再按指南撰写。",
        "保留指南的字段与时间顺序，正文用中文，保留原始对白和字幕。依据反推内容保留构图、运镜、背景、前景遮挡和原声。不要添加未描述的情节或音效。",
        roleNames.length ? "使用以下已选人物的名称：" + roleNames.join("、") + "。仅替换出现在本镜头中的已选人物。" : "保留原片中的人物描述。",
        "用「原镜头」和人物名称指代素材。参考素材由提交层编号，成稿中不要使用 {{ref N}}、<Video N> 等编号占位符。",
        `用 write 把完整成稿写入 ${file}，不要写入其他文件。只优化提示词，不生成媒体，不提问。写完简短回复已完成。`,
        `原镜头时长：${Number((target.source.end - target.source.start).toFixed(6))} 秒`,
        "待优化的提示词：", target.input,
      ].join("\n");
      try {
        const text = await runBoardPromptFile(directory, runId, file, getNodeModelKey(choice), "ref", prompt);
        if (text.length > 8000) throw new Error("优化成稿超过 8000 字");
        if (/\{\{ref\s*\d+\}\}|<(?:Video|Picture|Image|Audio|Subject)\s+\d+>/i.test(text)) throw new Error("优化成稿包含未绑定的参考素材编号");
        const current = project.value, sourceVideo = selectedEpisode.value?.sourceVideo;
        if (!stillActive() || !current || !sourceVideo) throw new Error("工作区或分集已切换，结果未保存");
        const shot = sourceVideo.shots[target.index];
        if (!shot || shot.taskId || shot.start !== target.source.start || shot.end !== target.source.end) {
          throw new Error("原镜头已变化，结果未保存");
        }
        const shots = sourceVideo.shots.map((item, index) => index === target.index ? { ...item, optimizedPrompt: text } : item);
        await persist(updateEpisode(current, episode.id, { sourceVideo: { ...sourceVideo, shots } }), directory);
        completed++;
      } catch (cause) {
        failures.push(`板 ${boardNumber}：${cause instanceof Error ? cause.message : "优化失败"}`);
      } finally {
        await files.remove(file).catch(cause => {
          if (!axios.isAxiosError(cause) || cause.response?.status !== 404) failures.push(`板 ${boardNumber}：临时文件清理失败（${file}）`);
        });
      }
    }
    if (failures.length) error.value = `已优化 ${completed} 板；${failures.join("；")}`;
    else if (completed) ElMessage.success(`已优化 ${completed} 板提示词，请审核`);
  } finally {
    busy.value = false; optimizingPrompts.value = false; optimizingBoardId.value = ""; progress.value = "";
  }
}
async function optimizeVideoPrompts(shotId?: string, automatic = false, signal?: AbortSignal, textChoice?: SeriesLanguageModel) {
  if (legacySourceProduction.value) return optimizeSourceVideoPrompts(shotId);
  if (!automatic && skipBoardOptimization.value) { error.value = skipOptimizationTitle; return; }
  const directory = workspace.project?.directory, episode = selectedEpisode.value, choice = automatic ? textChoice : optimizationModel.value;
  if (!directory || !episode || busy.value) return;
  if (!choice) { error.value = "请先选择已授权的语言模型"; return; }
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改，再优化提示词"; return; }
  const seriesPath = activeSeriesPath.value;
  const targets = (episode.shots ?? []).filter(shot => shotId ? shot.id === shotId : !shot.videoPrompt?.trim() || promptOutdated(shot, project.value?.assets ?? []));
  if (shotId && !targets.length) { error.value = "没有可优化的分镜"; return; }
  busy.value = true; optimizingPrompts.value = true; error.value = "";
  const boardNumber = shotId ? (episode.shots ?? []).findIndex(shot => shot.id === shotId) + 1 : undefined;
  const failures: string[] = [], syncFailures: string[] = [];
  let completed = 0;
  try {
    for (const [index, original] of targets.entries()) {
      optimizingBoardId.value = original.id;
      progress.value = boardNumber ? `正在优化板 ${boardNumber} 提示词…` : `正在优化第 ${index + 1} / ${targets.length} 板提示词…`;
      const board = (episode.shots ?? []).findIndex(shot => shot.id === original.id) + 1;
      const runId = crypto.randomUUID();
      const file = `assets/series/prompts/${runId}.md`;
      try {
        if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) throw new Error("工作区或分集已切换");
        const materials = shotReferences(original, project.value?.assets ?? []);
        const originalPrompt = shotReferencePrompt(original, materials).trim();
        if (!originalPrompt) throw new Error("分镜没有可优化的内容");
        const input = `总时长：${original.duration}秒\n${originalPrompt}`;
        const latestEpisode = project.value?.episodes.find(item => item.id === episode.id);
        if (!latestEpisode) throw new Error("分集已不存在，无法读取原始表演要求");
        const continuity = [
          boardContinuityContext(latestEpisode.shots ?? [], original.id, project.value?.assets ?? []),
          boardPerformanceContext(original, latestEpisode.scenes ?? [], latestEpisode.script),
          boardAssetContext(original, project.value?.assets ?? [], project.value?.visualStyleSpec || project.value?.visualStyle),
        ].join("\n\n");
        const text = await optimizeBoardFile(directory, runId, file, getNodeModelKey(choice), original, input, materials, continuity, signal);
        signal?.throwIfAborted();
        if (!text) throw new Error("模型未返回提示词");
        validateBoardReferences(text, input, materials);
        validateBoardPrompt(text, original.duration, original.dialogue, input);
        progress.value = `正在核对板 ${board} 的原文保留和连续性…`;
        await reviewStoryboard(choice, continuity, [{ board, scene: original.scene, duration: original.duration, dialogue: original.dialogue, original: input, prompt: text }], signal);
        signal?.throwIfAborted();
        if (!project.value || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) throw new Error("工作区或分集已切换，结果未保存");
        const current = project.value.episodes.find(item => item.id === episode.id);
        const currentShot = current?.shots?.find(shot => shot.id === original.id);
        if (!current?.shots || !currentShot) throw new Error("分镜已不存在，结果未保存");
        const currentBasis = [boardContinuityContext(current.shots, original.id, project.value.assets ?? []),
          boardPerformanceContext(currentShot, current.scenes ?? [], current.script),
          boardAssetContext(currentShot, project.value.assets ?? [], project.value.visualStyleSpec || project.value.visualStyle)].join("\n\n");
        if (currentBasis !== continuity || currentShot.duration !== original.duration || shotReferencePrompt(currentShot, shotReferences(currentShot, project.value.assets ?? [])).trim() !== originalPrompt) {
          throw new Error("核对期间剧本、分镜或资产已变化，结果未保存");
        }
        const changed = updateEpisode(project.value, episode.id, { shots: current.shots.map(shot => shot.id === original.id ? { ...shot, videoPrompt: text, videoPromptRefs: materials.available, videoPromptBasis: promptBasis(shot, project.value?.assets ?? []), ...(!automatic ? { promptSyncPending: true } : {}) } : shot) });
        const next = updateEpisode(changed, episode.id, { shotsConfirmed: current.shotsConfirmed, completed: current.completed });
        // Agent drafts are isolated by run. Keep the validated prompt under the board ID.
        await useWorkspaceFiles(directory).write("assets/series/prompts/" + original.id + ".md", text);
        await persist(next, directory);
        sceneProgressState.value = "done";
        refreshShots(episode.id);
        completed++;
        if (!automatic) {
          try { await syncOptimizedPrompt(directory, episode.id, original.id); }
          catch (cause) { syncFailures.push(`板 ${board}：${cause instanceof Error ? cause.message : "画布同步失败"}`); }
        }
      } catch (cause) {
        if (signal?.aborted) break;
        const reason = cause instanceof Error ? cause.message : "优化失败";
        if (sceneProgressTitle.value === "分镜保存前核对") { sceneProgressState.value = "failed"; sceneProgressText.value += `\n${reason}`; }
        failures.push(`板 ${board}：${reason}`);
        if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) break;
      } finally {
        await useWorkspaceFiles(directory).remove(file).catch(cause => {
          if (!axios.isAxiosError(cause) || cause.response?.status !== 404) failures.push(`板 ${board}：临时文件清理失败（${file}）`);
        });
      }
    }
    if (signal?.aborted) return;
    const result = `已优化并保存 ${completed} 板提示词`;
    if (failures.length || syncFailures.length) {
      error.value = [result, failures.length ? `优化未完成：${failures.join("；")}` : "",
        syncFailures.length ? `画布同步未完成：${syncFailures.join("；")}` : ""].filter(Boolean).join("。");
    } else ElMessage.success(`已优化 ${completed} 板提示词，请审核`);
  } finally {
    busy.value = false; optimizingPrompts.value = false; optimizingBoardId.value = ""; progress.value = "";
  }
}
function readCanvasPrompt(canvas: CanvasContext, nodeId: string) {
  return readCanvasText(canvas, nodeId, ["data", "prompt"]);
}
async function syncShotsToCanvas() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value;
  if (!directory || !episode?.canvasPath || busy.value) return;
  if (!episode.shotsConfirmed || shotEditsDirty()) { error.value = "请先保存并确认当前分镜"; return; }
  busy.value = true; error.value = ""; progress.value = "正在同步本集分镜…";
  try {
    const target = await getSeriesCanvasAt(directory, episode.canvasPath);
    await syncEpisodeShots(directory, episode.id, target.canvas);
    await target.flush();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "画布同步失败"; }
  finally { busy.value = false; progress.value = ""; }
}
async function syncEpisodeShots(directory: string, episodeId: string, canvas: CanvasContext) {
  const episode = project.value?.episodes.find(item => item.id === episodeId);
  if (!episode || episode.canvasPath !== canvas.id) throw new Error("当前画布与分集不一致");
  const checkpoints = new Map<string, string>();
  for (const [index, original] of (episode.shots ?? []).entries()) {
    if (workspace.project?.directory !== directory || project.value?.episodes.find(item => item.id === episodeId)?.canvasPath !== canvas.id) throw new Error("分集画布或工作区已切换，请重新同步");
    let binding = original.canvas;
    if (binding && binding.canvasId !== canvas.id) throw new Error("第 " + (index + 1) + " 板关联其他画布，请先切换到对应画布");
    if (binding) reconcilePendingCanvasNode(directory, episode.id, canvas.id, "shot", original.id, binding.nodeId);
    if (!binding) {
      const pending = await recoverableCanvasNode(directory, episodeId, canvas, "shot", original.id, {
        type: "remote-videoGenerationNode", position: { x: 460, y: index * 300 }, label: "第" + episode.number + "集 · 板" + (index + 1),
      });
      binding = { canvasId: canvas.id, nodeId: pending.nodeId };
      try {
        if (!project.value) throw new Error("工作区已关闭");
        await persistRecoverable(setShotCanvas(project.value, episode.id, original.id, binding), directory);
        clearPendingCanvasNode(pending.key);
      } catch (cause) { throw new Error("节点 " + pending.nodeId + " 的关联暂未保存：" + (cause instanceof Error ? cause.message : "保存失败")); }
    }
    const refs = shotReferences(original, project.value?.assets ?? []);
    const desired = boardPromptForCanvasSync(original, refs);
    // Original shoots compare the saved storyboard prompt with its last synced text.
    // The canvas can contain a local edit even when there is nothing to push.
    if (binding.lastPrompt === desired && !original.promptSyncPending) continue;
    if (binding.lastPrompt !== desired) {
      // 用户可能在画布节点里改过提示词；除显式重置外，改过就停下，由用户先提取再同步。
      const actual = await readCanvasPrompt(canvas, binding.nodeId);
      if (original.promptSyncPending !== "reset" && !canReplaceCanvasPrompt(original, actual, desired)) throw new Error(`第 ${index + 1} 板画布提示词已修改，请先提取后同步`);
      if (actual !== desired) await canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:setPrompt", args: { prompt: desired } } });
    }
    checkpoints.set(original.id, desired);
  }
  if (checkpoints.size) {
    await (await getSeriesCanvasAt(directory, canvas.id)).flush();
    const current = project.value;
    const latest = current?.episodes.find(item => item.id === episodeId);
    if (!current || workspace.project?.directory !== directory || latest?.canvasPath !== canvas.id) throw new Error("分集画布或工作区已切换，请重新同步");
    const shots = latest.shots?.map(shot => {
      const text = checkpoints.get(shot.id);
      return text !== undefined && shot.canvas ? { ...shot, promptSyncPending: undefined, canvas: { ...shot.canvas, lastPrompt: text } } : shot;
    });
    await persistRecoverable({ ...current, episodes: current.episodes.map(item => item.id === episodeId ? { ...item, shots } : item) }, directory);
    refreshShots(episodeId);
  }
  await syncShotLabels(directory, episodeId, canvas);
  await syncEpisodeMedia(directory, episodeId);
}
// 分镜节点创建时按板号命名，插入或删除板后改回当前板号；只改仍为自动格式的标签，用户自定义的标签不动。
async function syncShotLabels(directory: string, episodeId: string, canvas: CanvasContext) {
  const episode = project.value?.episodes.find(item => item.id === episodeId);
  const labels = new Map((episode?.shots ?? []).flatMap((shot, index) => shot.canvas?.canvasId === canvas.id ? [[shot.canvas.nodeId, `第${episode!.number}集 · 板${index + 1}`] as const] : []));
  if (!labels.size) return;
  try {
    const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [...labels.keys()], path: ["label"] } });
    const nodes = z.object({ nodes: z.array(z.object({ id: z.string(), value: z.unknown() }).passthrough()) }).passthrough().parse(result).nodes;
    const renames = nodes.flatMap(node => {
      const label = labels.get(node.id);
      return label && typeof node.value === "string" && node.value !== label && /^第\d+集 · 板\d+$/.test(node.value) ? [{ nodeId: node.id, label }] : [];
    });
    if (!renames.length) return;
    await canvas.call({ name: "renameNodes", args: { renames } });
    await (await getSeriesCanvasAt(directory, canvas.id)).flush();
  } catch { /* 标签只影响显示；节点缺失等问题由其他同步步骤报告。 */ }
}


const canvasMediaResult = z.object({ skipped: z.boolean().optional(), changed: z.boolean().optional(), output: z.object({ url: z.string().min(1), mimeType: z.string().regex(/^video\/[a-z0-9.+-]+$/i) }).nullish() });
async function syncEpisodeMedia(directory: string, episodeId: string, background = false) {
  const initial = project.value, path = activeSeriesPath.value;
  const episode = initial?.episodes.find(item => item.id === episodeId);
  if (!initial || !episode?.shots?.length) return;
  const current = () => project.value === initial && workspace.project?.directory === directory && activeSeriesPath.value === path &&
    (!background || (visibleProductionEpisode.value === episodeId && !busy.value && !loading.value && !autoRunning.value && !shotEditsDirty()));
  let next = initial;
  const byCanvas = new Map<string, SeriesShot[]>();
  for (const shot of episode.shots) {
    if (!shot.canvas || shot.videoTask?.state === "pending") continue;
    const list = byCanvas.get(shot.canvas.canvasId) ?? [];
    list.push(shot); byCanvas.set(shot.canvas.canvasId, list);
  }
  let failure: unknown;
  for (const [canvasId, boards] of byCanvas) {
    if (!current()) return;
    const target = await getSeriesCanvasAt(directory, canvasId);
    const results: { shot: SeriesShot; output: { url: string; mimeType: string } }[] = [];
    let changed = false;
    for (const shot of boards) {
      if (!current()) return;
      const binding = shot.canvas!, selected = currentShotVideo(shot);
      try {
        const result = canvasMediaResult.parse(await target.canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:syncBoardMedia",
          args: {
            seconds: shot.duration,
            ...(binding.lastVideoPath ? { previousPath: binding.lastVideoPath } : {}),
            ...(selected ? { video: { path: selected.path, mimeType: selected.mimeType } } : {}),
          } } }));
        if (result.skipped) continue;
        changed ||= !!result.changed;
        if (result.output && (result.output.url !== binding.lastVideoPath || result.output.url !== selected?.path)) results.push({ shot, output: result.output });
      } catch (cause) { failure ??= cause; }
    }
    if (changed || results.length) await target.flush();
    if (!current()) return;
    for (const { shot, output } of results) next = recordCanvasVideo(next, episodeId, shot, output);
  }
  if (next !== initial && current()) {
    if (background) busy.value = true;
    try { await persistRecoverable(next, directory); refreshShots(episodeId); }
    finally { if (background) busy.value = false; }
  }
  if (failure) throw failure;
}

let mediaSyncRunning = false;
async function pollCanvasMedia() {
  const directory = workspace.project?.directory, episodeId = visibleProductionEpisode.value;
  if (!directory || !episodeId || !locallyChangedEpisodes.has(episodeId) || mediaSyncRunning || busy.value || loading.value || autoRunning.value || !navigator.onLine || shotEditsDirty()) return;
  mediaSyncRunning = true;
  try { await syncEpisodeMedia(directory, episodeId, true); }
  catch { /* 尚未挂载或连接中断的节点会在下一次读取时重试。 */ }
  finally { mediaSyncRunning = false; }
}
const canvasMediaTimer = window.setInterval(pollCanvasMedia, 3000);
onScopeDispose(() => window.clearInterval(canvasMediaTimer));

function episodeTextItems(episode: NonNullable<typeof selectedEpisode.value>) {
  return [
    ...(episode.confirmed && !episode.nativeScriptSynced ? [{ key: "script", label: `第${episode.number}集 · 剧本`, text: episode.script }] : []),
    ...(episode.scenesConfirmed && !episode.nativeScenesSynced ? (episode.scenes ?? []).map((scene, index) => ({ key: scene.id, label: `场${index + 1} · ${scene.title}`, text: `场${index + 1} ${scene.title}\n${scene.summary}\n${scene.script}` })) : []),
  ];
}
function assetSyncPending(episode: NonNullable<typeof selectedEpisode.value>) {
  const assets = project.value ? episodeAssets(project.value, episode.id) : [];
  if ((episode.shots ?? []).some(shot => shotVoiceAssets(shot, project.value?.assets ?? []).some(asset => asset.voice && !episode.canvasVoices?.some(binding => binding.assetId === asset.id && binding.path === asset.voice!.path && binding.mimeType === asset.voice!.mimeType && binding.ready)))) return true;
  if (assets.some(asset => asset.selectedImageId && !episode.canvasAssets?.some(binding => binding.assetId === asset.id && !binding.derivative && binding.imageId === asset.selectedImageId && binding.ready))) return true;
  return (episode.shots ?? []).some(shot => {
    const refs = shotReferences(shot, project.value?.assets ?? []);
    const bound = shot.canvas?.assetNodes ?? [];
    return (shot.canvas && boardPromptForCanvasSync(shot, refs) !== shot.canvas.lastPrompt) || refs.images.length !== bound.length
      || refs.images.some((image, index) => bound[index]?.assetId !== image.assetId || bound[index]?.derivative !== image.derivative || bound[index]?.imageId !== image.imageId || !bound[index]?.ready);
  });
}
function storyboardSyncPending(episode: NonNullable<typeof selectedEpisode.value>) {
  return (episode.shots ?? []).some(shot => shot.canvas && shot.storyboardImages?.some(image => !image.nodeId || image.syncedPath !== image.path));
}
// 分镜图节点摆在本板视频节点右侧，只供对照，不连线：连到视频节点的图片会作为参考图提交给视频模型。
async function syncStoryboardImageNodes(directory: string, episodeId: string, canvas: CanvasContext) {
  const episode = project.value?.episodes.find(item => item.id === episodeId);
  for (const [shotIndex, original] of (episode?.shots ?? []).entries()) {
    if (original.canvas?.canvasId !== canvas.id || !original.storyboardImages?.length) continue;
    const order = boardShotOutline(original.description).shots.map(item => item.label);
    const entries = [...original.storyboardImages].sort((a, b) => (order.indexOf(a.label) + 1 || 99) - (order.indexOf(b.label) + 1 || 99));
    for (const [panelIndex, entry] of entries.entries()) {
      if (workspace.project?.directory !== directory || project.value?.episodes.find(item => item.id === episodeId)?.canvasPath !== canvas.id) throw new Error("分集画布或工作区已切换，请重新同步");
      if (entry.nodeId && entry.canvasId !== canvas.id) continue;
      const identity = `${original.id}:${entry.label}`;
      let nodeId = entry.nodeId;
      if (nodeId) reconcilePendingCanvasNode(directory, episodeId, canvas.id, "storyboard", identity, nodeId);
      else {
        const pending = await recoverableCanvasNode(directory, episodeId, canvas, "storyboard", identity, {
          type: "remote-imageNode", position: { x: 1000 + panelIndex * 240, y: shotIndex * 300 }, label: `板${shotIndex + 1} · ${entry.label}`,
        });
        nodeId = pending.nodeId;
        await saveStoryboardBinding(directory, episodeId, original.id, entry.label, { canvasId: canvas.id, nodeId });
        clearPendingCanvasNode(pending.key);
      }
      if (entry.nodeId && entry.syncedPath === entry.path) continue;
      if (entry.syncedPath) {
        const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [nodeId], path: ["outputs", "image", "value", "url"], textLimit: 4000 } });
        const node = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result).nodes[0]!;
        if (node.truncated.length || (node.value !== entry.syncedPath && node.value !== entry.path)) throw new Error(`第 ${shotIndex + 1} 板「${entry.label}」的画布图片已被修改，请先检查画布`);
      }
      await canvas.call({ name: "nodeTools", args: { nodeId, name: "node:setImage", args: { path: entry.path, mimeType: entry.mimeType } } });
      await saveStoryboardBinding(directory, episodeId, original.id, entry.label, { canvasId: canvas.id, nodeId, syncedPath: entry.path });
    }
  }
}
async function saveStoryboardBinding(directory: string, episodeId: string, shotId: string, label: string, binding: { canvasId: string; nodeId: string; syncedPath?: string }) {
  if (!project.value) throw new Error("工作区已关闭");
  const shot = project.value.episodes.find(item => item.id === episodeId)?.shots?.find(item => item.id === shotId);
  if (!shot) throw new Error("分镜已不存在");
  // 只在仍是同一张图时记录已同步路径；同步期间重画了这一格，则留待下一次同步。
  const images = (shot.storyboardImages ?? []).map(item => item.label !== label ? item
    : { ...item, canvasId: binding.canvasId, nodeId: binding.nodeId, ...(binding.syncedPath === undefined ? {} : item.path === binding.syncedPath ? { syncedPath: binding.syncedPath } : {}) });
  await persist(setShotStoryboardImages(project.value, episodeId, shotId, images), directory);
}
function textSyncPending(episode: NonNullable<typeof selectedEpisode.value>) {
  return episodeTextItems(episode).some(item => episode.canvasTextNodes?.find(binding => binding.key === item.key)?.lastText !== item.text);
}
async function readCanvasText(canvas: CanvasContext, nodeId: string, path: string[] = ["outputs", "text", "value"]) {
  let text = "", offset = 0;
  for (;;) {
    const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [nodeId], path, textOffset: offset, textLimit: 4000 } });
    const node = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.object({ reason: z.string(), nextOffset: z.number().optional() }).passthrough()) }).passthrough()).length(1) }).passthrough().parse(result).nodes[0]!;
    text += node.value;
    const truncated = node.truncated.find(item => item.reason === "text");
    if (node.truncated.some(item => item.reason !== "text")) throw new Error("画布文本读取不完整，请稍后重试");
    if (truncated?.nextOffset === undefined) return text;
    if (truncated.nextOffset <= offset) throw new Error("画布文本读取未推进");
    offset = truncated.nextOffset;
  }
}
async function setSeriesCanvasText(canvas: CanvasContext, nodeId: string, text: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await canvas.call({ name: "nodeTools", args: { nodeId, name: "node:setText", args: { text } } });
      return;
    } catch (cause) {
      if (!(cause instanceof Error) || cause.message !== "文本尚未加载" || attempt >= 15) throw cause;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
}
async function syncEpisodeText(directory: string, episodeId: string, canvas: CanvasContext, includeScript = true) {
  const initial = project.value?.episodes.find(item => item.id === episodeId);
  if (!initial || initial.canvasPath !== canvas.id) throw new Error("当前画布与本集不一致，请重新选择分集");
  let previousSceneNode = "";
  const currentKeys = new Set(episodeTextItems(initial).map(item => item.key));
  for (const [index, item] of episodeTextItems(initial).filter(item => includeScript || item.key !== "script").entries()) {
    if (workspace.project?.directory !== directory || project.value?.episodes.find(item => item.id === episodeId)?.canvasPath !== canvas.id) throw new Error("分集画布或工作区已切换，请重新同步");
    let bindings = project.value?.episodes.find(episode => episode.id === episodeId)?.canvasTextNodes ?? [];
    let binding = bindings.find(entry => entry.key === item.key);
    // 重新生成分场后分场 ID 全部更换；按顺序复用旧分场的文本节点，避免新节点叠在旧节点上。多出的旧节点保留原绑定，供以后复用。
    const orphan = binding || item.key === "script" ? undefined : bindings.find(entry => entry.key !== "script" && !currentKeys.has(entry.key));
    if (orphan) {
      binding = { ...orphan, key: item.key };
      bindings = bindings.map(entry => entry === orphan ? binding! : entry);
      if (!project.value) throw new Error("工作区已关闭");
      await persistRecoverable(setEpisodeCanvasTextNodes(project.value, episodeId, bindings), directory);
      await canvas.call({ name: "renameNodes", args: { renames: [{ nodeId: binding.nodeId, label: item.label }] } });
    }
    if (binding) reconcilePendingCanvasNode(directory, episodeId, canvas.id, "text", item.key, binding.nodeId);
    if (!binding) {
      const pending = await recoverableCanvasNode(directory, episodeId, canvas, "text", item.key, { type: "remote-textNode", position: { x: -800, y: index * 260 }, label: item.label });
      binding = { key: item.key, nodeId: pending.nodeId };
      bindings = [...bindings, binding];
      if (!project.value) throw new Error(`文本节点 ${pending.nodeId} 的关联暂未保存，请重新打开项目`);
      try { await persistRecoverable(setEpisodeCanvasTextNodes(project.value, episodeId, bindings), directory); clearPendingCanvasNode(pending.key); }
      catch (cause) { throw new Error(`文本节点 ${pending.nodeId} 的关联暂未保存：${cause instanceof Error ? cause.message : "保存失败"}`); }
    }
    let actual = await readCanvasText(canvas, binding.nodeId);
    // A newly opened canvas can expose the text output before its content file has loaded.
    for (let attempt = 0; !actual && binding.lastText && attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      actual = await readCanvasText(canvas, binding.nodeId);
    }
    if (actual !== item.text && actual !== (binding.lastText ?? "")) throw new Error(`${item.label}的画布文本已修改，请先检查画布`);
    if (actual !== item.text || binding.lastText !== item.text) await setSeriesCanvasText(canvas, binding.nodeId, item.text);
    if (!project.value) throw new Error("工作区已关闭");
    bindings = (project.value.episodes.find(episode => episode.id === episodeId)?.canvasTextNodes ?? []).map(entry => entry.key === item.key ? { ...entry, lastText: item.text } : entry);
    await persist(setEpisodeCanvasTextNodes(project.value, episodeId, bindings), directory);
    if (item.key !== "script") {
      if (previousSceneNode) await canvas.call({ name: "connectNodes", args: { connections: [{ source: previousSceneNode, sourceHandle: "text", target: binding.nodeId, targetHandle: "in" }] } });
      previousSceneNode = binding.nodeId;
    }
  }
}
let draftSyncTimer: ReturnType<typeof setTimeout> | undefined;
let draftSyncAttempts = 0;
let draftSyncDisposed = false;
function scheduleDraftSync() {
  if (legacySourceProduction.value || (project.value?.sourceVideoMode && seriesStage.value !== "video") || draftSyncDisposed || draftSyncTimer || busy.value || seriesCreateDialogOpen.value || navigationOpen.value || loading.value || autoRunning.value || error.value || shotEditsDirty()) return;
  const episode = selectedEpisode.value;
  if (!episode?.confirmed) return;
  const preparationPending = storyboardCanvas.value?.episodeId === episode.id && storyboardCanvas.value.pending;
  if (!preparationPending && !locallyChangedEpisodes.has(episode.id)) return;
  const boardsPending = !deferredScriptBoardEpisodes.has(episode.id) && episode.shots?.some(shot => !shot.canvas);
  if (!preparationPending && (!episode.canvasPath || (!textSyncPending(episode) && !assetSyncPending(episode) && !boardsPending && !storyboardSyncPending(episode)))) return;
  const directory = workspace.project?.directory, episodeId = episode.id;
  if (!directory) return;
  draftSyncTimer = setTimeout(async () => {
    draftSyncTimer = undefined;
    if (draftSyncDisposed || workspace.project?.directory !== directory || selectedId.value !== episodeId) return;
    if (busy.value || seriesCreateDialogOpen.value || navigationOpen.value || loading.value || autoRunning.value || shotEditsDirty()) { scheduleDraftSync(); return; }
    await runDraftCanvasSync();
  }, 2000);
}
async function runDraftCanvasSync() {
  const episodeId = selectedId.value;
  const preparation = storyboardCanvas.value?.episodeId === episodeId && storyboardCanvas.value.pending ? storyboardCanvas.value : undefined;
  const synced = await syncDraftShotsToCanvas(!!preparation);
  if (error.value) {
    const retryable = ++draftSyncAttempts < 15 && !/画布提示词已修改|画布文本已修改|画布图片已被修改|画布音色已被修改|节点创建结果不明|待恢复节点记录无效|待恢复节点与原画布不一致|本机恢复记录不可用|本机恢复记录写入失败|项目已在其他位置修改/.test(error.value);
    if (preparation) {
      preparation.pending = retryable;
      preparation.message = `分镜板已保存，${retryable ? "画布同步暂未完成，稍后自动重试" : "画布同步失败"}：${error.value}`;
    }
    if (retryable) { error.value = ""; scheduleDraftSync(); }
    return;
  }
  if (!synced) return;
  draftSyncAttempts = 0;
  if (preparation) {
    preparation.pending = false;
    const count = project.value?.episodes.find(item => item.id === episodeId)?.shots?.length ?? 0;
    preparation.message = `已生成 ${count} 块分镜板，已同步本集画布`;
  }
}
watch([() => selectedId.value, () => activeSeriesPath.value], () => { draftSyncAttempts = 0; clearTimeout(draftSyncTimer); draftSyncTimer = undefined; storyboardCanvas.value = undefined; scheduleDraftSync(); });
watch([busy, seriesCreateDialogOpen, navigationOpen, loading, autoRunning, () => getCanvas?.()?.id, () => selectedEpisode.value && JSON.stringify([episodeTextItems(selectedEpisode.value), selectedEpisode.value.canvasTextNodes, selectedEpisode.value.canvasAssets, selectedEpisode.value.shots?.map(shot => [shot.id, shot.canvas, shot.assetRefs]), project.value?.assets])], scheduleDraftSync);
onScopeDispose(() => { draftSyncDisposed = true; clearTimeout(draftSyncTimer); });
async function syncDraftShotsToCanvas(prepare = false) {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, current = project.value;
  if (!directory || !episode || !current || (!episode.canvasPath && !prepare) || busy.value) return false;
  if (shotEditsDirty() || sceneEditsDirty() || episodeTitle.value !== episode.title || episodeScript.value !== episode.script) { error.value = "请先保存剧本、分场和分镜修改"; return; }
  busy.value = true; error.value = ""; progress.value = "正在同步本集画布…";
  try {
    const path = episode.canvasPath ?? await ensureEpisodeCanvas(directory, episode, async path => {
      if (project.value?.id !== current.id || selectedId.value !== episode.id) throw new Error("剧集项目已切换，请重新同步");
      await persistRecoverable(setEpisodeCanvas(project.value, episode.id, path), directory);
    });
    if (!path) throw new Error("本集画布尚未准备好");
    const target = await getSeriesCanvasAt(directory, path);
    await syncEpisodeText(directory, episode.id, target.canvas);
    if (episode.shots?.length && !deferredScriptBoardEpisodes.has(episode.id)) await syncEpisodeShots(directory, episode.id, target.canvas);
    await syncEpisodeAssets(directory, episode.id, target.canvas, true, true);
    await syncStoryboardImageNodes(directory, episode.id, target.canvas);
    await target.flush();
    refreshShots(episode.id);
    return true;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "画布同步失败"; refreshShots(episode.id); return false; }
  finally { busy.value = false; progress.value = ""; }
}

async function syncScriptOverview(directory: string, current: SeriesProject) {
  const episode = selectedEpisode.value;
  if (!episode?.scenesConfirmed || episode.nativeScriptSynced) return;
  const target = await getSeriesCanvasAt(directory, overviewCanvasPath("script"));
  const types = target.overviewNodeTypes();
  if (episode.canvasNodeId && types.get(episode.canvasNodeId) === "remote-textNode") {
    await persistRecoverable(updateEpisode(current, episode.id, { nativeScriptSynced: true }), directory);
    return;
  }
  const { nodeId, key } = await recoverableCanvasNode(directory, episode.id, target.canvas, "overview-script", episode.id, {
    type: "remote-textNode",
    label: ("第" + episode.number + "集 " + episode.title.trim()).trim(),
    position: { x: 0, y: types.size * 240 },
  });
  await setSeriesCanvasText(target.canvas, nodeId, scriptOverviewText(episode));
  const previous = current.episodes.find(item => item.number === episode.number - 1)?.canvasNodeId;
  if (previous && types.get(previous) === "remote-textNode") {
    await target.canvas.call({ name: "connectNodes", args: { connections: [
      { source: previous, sourceHandle: "text", target: nodeId, targetHandle: "in" },
    ] } });
  }
  await target.flush();
  await persistRecoverable(updateEpisode(current, episode.id, { canvasNodeId: nodeId, nativeScriptSynced: true }), directory);
  clearPendingCanvasNode(key);
}

async function syncAssetOverview(directory: string, current: SeriesProject) {
  const target = await getSeriesCanvasAt(directory, overviewCanvasPath("assets"));
  const types = target.overviewNodeTypes();
  const groupIds = { ...current.assetGroupNodeIds };
  const assets = [...(current.assets ?? [])];
  const indexes = assets.map((asset, index) => ({ asset, index })).filter(({ asset }) => asset.name && asset.prompt.trim());
  const nodes: Node[] = [];
  const images: { nodeId: string; path: string; mimeType: string }[] = [];
  let y = 0;
  for (const kind of ["character", "scene", "prop"] as const) {
    const group = indexes.filter(({ asset }) => asset.kind === kind);
    const label = overviewAssetGroups[kind];
    const groupId = groupIds[kind];
    const id = groupId && types.get(groupId) === "canvasGroup" ? groupId : crypto.randomUUID();
    groupIds[kind] = id;
    const height = Math.max(1, Math.ceil(group.length / 4)) * 360 + 64;
    nodes.push({
      id, type: "canvasGroup", position: { x: 0, y }, style: { width: "1888px", height: height + "px" },
      connectable: false, data: { label: label + "资产" },
    });
    group.forEach(({ asset, index }, slot) => {
      const existing = asset.canvasNodeId && types.has(asset.canvasNodeId);
      const nodeId = existing ? asset.canvasNodeId! : crypto.randomUUID();
      const image = asset.images.find(item => item.id === asset.selectedImageId);
      const updateImage = image && (!existing || asset.canvasImageNodeId !== nodeId);
      const prompt = existing ? undefined : assetImagePrompt(kind, current.visualStyleSpec ?? "", asset.prompt);
      nodes.push({
        id: nodeId, type: "remote-imageGenerationNode", parentNode: id,
        position: { x: 24 + slot % 4 * 460, y: 40 + Math.floor(slot / 4) * 360 },
        data: {
          label: label + "·" + asset.name,
          ...(prompt ? { prompt, promptModel: prompt.split("\n").map(text => [{ type: "Write", text }]) } : {}),
        },
      });
      if (updateImage) images.push({ nodeId, path: image.path, mimeType: image.mimeType });
      assets[index] = {
        ...asset, canvasNodeId: nodeId, canvasImageNodeId: updateImage ? nodeId : existing ? asset.canvasImageNodeId : undefined,
      };
    });
    y += height + 200;
  }
  await target.syncAssetNodes(nodes);
  for (const { nodeId, ...args } of images) {
    await target.canvas.call({ name: "nodeTools", args: { nodeId, name: "node:setImage", args } });
  }
  await target.flush();
  if (sameStoredValue(assets, current.assets) && sameStoredValue(groupIds, current.assetGroupNodeIds)) return;
  await persistRecoverable({ ...current, assets, assetGroupNodeIds: groupIds }, directory);
  const bindings = new Map(assets.map(asset => [asset.id, asset]));
  assetDrafts.value = assetDrafts.value.map(draft => {
    const asset = bindings.get(draft.id);
    return asset ? { ...draft, canvasNodeId: asset.canvasNodeId, canvasImageNodeId: asset.canvasImageNodeId } : draft;
  });
}

async function syncSeriesOverviews(directory: string, current: SeriesProject) {
  const seriesPath = activeSeriesPath.value;
  await ensureSeriesCanvasFile(directory, overviewCanvasPath("script"));
  await ensureSeriesCanvasFile(directory, overviewCanvasPath("assets"));
  if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || project.value !== current) {
    throw new Error("工作区或剧集项目已切换，请重新同步");
  }
  await syncScriptOverview(directory, current);
  if (!project.value || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath) {
    throw new Error("工作区或剧集项目已切换，请重新同步");
  }
  await syncAssetOverview(directory, project.value);
}

async function prepareEpisodeCanvas(directory: string, projectId: string, episode: SeriesProject["episodes"][number]) {
  await ensureEpisodeCanvas(directory, episode, async path => {
    if (project.value?.id !== projectId) throw new Error("剧集项目已切换，请重新同步");
    await persistRecoverable(setEpisodeCanvas(project.value, episode.id, path), directory);
  }, true);
}

async function prepareOverviewCanvases(directory: string, projectId: string) {
  if (project.value?.id !== projectId) throw new Error("剧集项目已切换，请重新同步");
  await syncSeriesOverviews(directory, project.value);
  if (!project.value.overviewCanvases) await persistRecoverable({ ...project.value, overviewCanvases: true }, directory);
}

async function prepareSeriesCanvases(directory: string, current: SeriesProject) {
  if (!current.episodes.some(episode => episode.confirmed)) return;
  for (const episode of current.episodes) await prepareEpisodeCanvas(directory, current.id, episode);
  await prepareOverviewCanvases(directory, current.id);
}

async function prepareConfirmedCanvases(activateEpisodeId?: string) {
  const directory = workspace.project?.directory, current = project.value, path = activeSeriesPath.value;
  if (!directory || !current || busy.value) return;
  busy.value = true; progress.value = "正在准备剧集画布…";
  try {
    await prepareSeriesCanvases(directory, current);
    const canvasPath = selectedEpisode.value?.canvasPath;
    if (activateEpisodeId && selectedId.value === activateEpisodeId && canvasPath
      && workspace.project?.directory === directory && activeSeriesPath.value === path && props.active && getCanvas?.()) {
      await activateEpisodeCanvas(directory, canvasPath);
    }
  }
  catch (cause) { error.value = `剧本已确认，画布准备失败，可用「一键同步画布」重试：${cause instanceof Error ? cause.message : "未知错误"}`; }
  finally { busy.value = false; progress.value = ""; }
}

let overviewTimer: ReturnType<typeof setTimeout> | undefined;
const overviewContent = computed(() => project.value?.overviewCanvases ? JSON.stringify([
  project.value.id, project.value.episodes.map(episode => [episode.id, episode.number, episode.title, episode.scenesConfirmed, episode.summary, episode.scenes]),
  project.value.assets?.map(asset => [asset.id, asset.kind, asset.name, asset.prompt, asset.selectedImageId, asset.images.find(image => image.id === asset.selectedImageId)?.path]),
]) : "");
let overviewDirty = false;
watch(overviewContent, () => { if (locallyChangedEpisodes.size) { overviewDirty = true; scheduleOverviewSync(); } });
watch([busy, seriesCreateDialogOpen, navigationOpen, loading, autoRunning, () => props.active], scheduleOverviewSync);
function scheduleOverviewSync() {
  if (overviewTimer || !overviewDirty || !props.active || !overviewContent.value || busy.value || seriesCreateDialogOpen.value || navigationOpen.value || loading.value || autoRunning.value) return;
  overviewTimer = setTimeout(async () => {
    overviewTimer = undefined;
    const current = project.value, directory = workspace.project?.directory;
    if (!current?.overviewCanvases || !directory || !props.active || busy.value || seriesCreateDialogOpen.value || navigationOpen.value || loading.value || autoRunning.value) return;
    const before = overviewContent.value;
    busy.value = true;
    try {
      await syncSeriesOverviews(directory, current);
      overviewDirty = before !== overviewContent.value;
    } catch (cause) {
      overviewDirty = false;
      error.value = `总画布同步失败，可用「一键同步画布」重试：${cause instanceof Error ? cause.message : "未知错误"}`;
    } finally { busy.value = false; }
  }, 900);
}
onScopeDispose(() => clearTimeout(overviewTimer));

let allCanvasRetryTimer: ReturnType<typeof setTimeout> | undefined;
let allCanvasRetryAttempts = 0;
onScopeDispose(() => clearTimeout(allCanvasRetryTimer));
async function syncAllEpisodeCanvases(retrying = false) {
  if (!retrying) { clearTimeout(allCanvasRetryTimer); allCanvasRetryTimer = undefined; allCanvasRetryAttempts = 0; }
  const directory = workspace.project?.directory, projectAtStart = project.value, seriesPath = activeSeriesPath.value;
  const current = selectedEpisode.value;
  if (!directory || !projectAtStart || busy.value) return;
  if (shotEditsDirty() || sceneEditsDirty() || (current && (episodeTitle.value !== current.title || episodeScript.value !== current.script)) || !sameStoredValue(assetDrafts.value, projectAtStart.assets ?? [])) { error.value = "请先保存剧本、分场、分镜和资产修改"; return; }
  clearTimeout(draftSyncTimer); draftSyncTimer = undefined; draftSyncAttempts = 0;
  busy.value = true; error.value = "";
  const failures: string[] = [];
  function assertCurrentProject() {
    if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || project.value?.id !== projectAtStart?.id) {
      throw new Error("工作区或剧集项目已切换，请重新同步");
    }
  }
  async function attempt(label: string, sync: () => Promise<void>) {
    assertCurrentProject();
    try { await sync(); return true; }
    catch (cause) {
      assertCurrentProject();
      const message = cause instanceof Error ? cause.message : "画布同步失败";
      if (/项目已在其他位置修改/.test(message)) throw cause;
      failures.push(`${label}：${message}`);
      return false;
    }
  }
  try {
    const failedPreparation = new Set<string>();
    if (projectAtStart.episodes.some(episode => episode.confirmed)) {
      for (const episode of projectAtStart.episodes) {
        const prepared = await attempt(`第 ${episode.number} 集画布`, () => prepareEpisodeCanvas(directory, projectAtStart.id, episode));
        if (!prepared) failedPreparation.add(episode.id);
      }
      if (await attempt("总剧本和总资产", () => prepareOverviewCanvases(directory, projectAtStart.id))) overviewDirty = false;
    } else {
      overviewDirty = false;
    }
    for (const item of projectAtStart.episodes) {
      const episode = project.value?.episodes.find(entry => entry.id === item.id);
      if (failedPreparation.has(item.id) || !episode?.scenesConfirmed || episode.nativeScenesSynced || !episode.scenes?.length) continue;
      const { canvasPath } = episode;
      await attempt(`第 ${episode.number} 集分场`, async () => {
        if (!canvasPath) throw new Error("画布尚未准备好");
        const target = await getSeriesCanvasAt(directory, canvasPath);
        await syncEpisodeText(directory, episode.id, target.canvas, false);
        await target.flush();
      });
    }
    const active = project.value?.episodes.find(episode => episode.id === current?.id);
    if (active?.canvasPath && !failedPreparation.has(active.id)) {
      const { canvasPath } = active;
      await attempt(`第 ${active.number} 集分镜与资产`, async () => {
        progress.value = `正在同步第 ${active.number} 集画布…`;
        const target = await getSeriesCanvasAt(directory, canvasPath);
        if (active.shots?.length) await syncEpisodeShots(directory, active.id, target.canvas);
        await syncEpisodeAssets(directory, active.id, target.canvas, true, true, undefined, true);
        await target.flush();
        refreshShots(active.id);
      });
    }

    assertCurrentProject();
    if (!failures.length) {
      allCanvasRetryAttempts = 0;
      ElMessage.success("已同步总剧本、总资产和各集画布");
    }
  } catch (cause) { failures.push(cause instanceof Error ? cause.message : "画布同步失败"); }
  finally {
    busy.value = false; progress.value = "";
    error.value = failures.join("；");
    if (/关联暂未保存/.test(error.value) && !/工作区或剧集项目已切换|项目已在其他位置修改|待恢复节点与已有画布关联不一致/.test(error.value) && ++allCanvasRetryAttempts < 15) {
      const retry = () => {
        allCanvasRetryTimer = undefined;
        if (workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath) return;
        if (busy.value || loading.value || autoRunning.value || navigationOpen.value || shotEditsDirty() || sceneEditsDirty()) { allCanvasRetryTimer = setTimeout(retry, 2000); return; }
        void syncAllEpisodeCanvases(true);
      };
      allCanvasRetryTimer = setTimeout(retry, 2000);
    }
  }
}

async function syncEpisodeAssets(directory: string, episodeId: string, canvas: CanvasContext, connect: boolean, availableOnly = false, prepareShotId?: string, preserveLinks = false) {
  let episode = project.value?.episodes.find(item => item.id === episodeId);
  if (!episode?.canvasPath || canvas.id !== episode.canvasPath) throw new Error("当前画布与本集不一致，请重新选择分集");
  const boards = (episode.shots ?? []).filter(shot => !prepareShotId || shot.id === prepareShotId);
  const refs = boards.flatMap(shot => shotReferences(shot, project.value?.assets ?? []).images);
  if (!prepareShotId && connect && !boards.some(shot => shot.assetRefs?.length) && !availableOnly) throw new Error("请先在视频生成中为分镜关联资产并确认分镜");
  const selected = availableOnly && !preserveLinks ? episodeAssets(project.value!, episodeId).filter(asset => asset.selectedImageId).map(asset => ({ assetId: asset.id, derivative: undefined as string | undefined })) : [];
  const keys = [...new Map([...selected, ...refs].map(ref => [JSON.stringify([ref.assetId, ref.derivative ?? null]), { assetId: ref.assetId, derivative: ref.derivative }])).values()];
  for (const [index, { assetId, derivative }] of keys.entries()) {
    if (workspace.project?.directory !== directory || project.value?.episodes.find(item => item.id === episodeId)?.canvasPath !== canvas.id) throw new Error("分集画布或工作区已切换，请重新同步");
    episode = project.value?.episodes.find(item => item.id === episodeId);
    const asset = project.value?.assets?.find(item => item.id === assetId);
    const selectedImageId = derivative ? asset?.derivativeImages?.find(item => item.name === derivative)?.selectedImageId : asset?.selectedImageId;
    const image = asset && referenceImage(asset, { derivative, imageId: selectedImageId });
    if (!episode || !asset || !image) {
      continue;
    }
    let bindings = episode.canvasAssets ?? [];
    let binding = bindings.find(item => item.assetId === assetId && item.derivative === derivative);
    if (binding) reconcilePendingCanvasNode(directory, episodeId, canvas.id, "image", JSON.stringify([assetId, derivative ?? null]), binding.nodeId);
    const legacy = (episode.shots ?? []).flatMap(shot => shot.canvas?.assetNodes ?? []).filter(item => item.assetId === assetId && item.derivative === derivative);
    const ids = [...new Set(legacy.map(item => item.nodeId))];
    if (!binding) {
      let pendingKey: string | undefined;
      if (ids.length) binding = legacy.find(item => item.nodeId === ids[0])!;
      else if (connect) {
        const pending = await recoverableCanvasNode(directory, episodeId, canvas, "image", JSON.stringify([assetId, derivative ?? null]), { type: "remote-imageNode", position: { x: -340, y: index * 300 }, label: derivative ? `${asset.name} · ${derivative}` : asset.name });
        pendingKey = pending.key;
        binding = { assetId, ...(derivative ? { derivative } : {}), imageId: image.id, nodeId: pending.nodeId, ready: false };
      } else continue;
      bindings = [...bindings, binding];
      try {
        if (!project.value) throw new Error("工作区已关闭");
        await persistRecoverable(setEpisodeCanvasAssets(project.value, episodeId, bindings), directory);
        if (pendingKey) clearPendingCanvasNode(pendingKey);
      } catch (cause) { throw new Error(`图片节点 ${binding.nodeId} 的关联暂未保存：${cause instanceof Error ? cause.message : "保存失败"}`); }
    }
    const duplicates = ids.filter(id => id !== binding!.nodeId);
    if (duplicates.length) {
      try {
        await canvas.call({ name: "mergeSeriesAssetNodes", args: { canonicalId: binding.nodeId, duplicateIds: duplicates } });
        for (const original of episode.shots ?? []) {
          const shot = project.value?.episodes.find(item => item.id === episodeId)?.shots?.find(item => item.id === original.id);
          if (!shot?.canvas?.assetNodes?.some(item => item.assetId === assetId && item.derivative === derivative && item.nodeId !== binding!.nodeId)) continue;
          const assetNodes = [...shot.canvas.assetNodes.filter(item => item.assetId !== assetId || item.derivative !== derivative), binding];
          if (!project.value) throw new Error("工作区已关闭");
          await persist(setShotCanvas(project.value, episodeId, shot.id, { ...shot.canvas, assetNodes }), directory);
        }
      } catch (cause) { throw new Error(`资产“${asset.name}”旧节点合并未完成，已有节点已保留：${cause instanceof Error ? cause.message : "请检查画布后重试"}`); }
    }
    if (binding.ready) {
      const previous = referenceImage(asset, { derivative, imageId: binding.imageId });
      const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [binding.nodeId], path: ["outputs", "image", "value", "url"], textLimit: 4000 } });
      const parsed = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result);
      if (!previous || parsed.nodes[0]!.truncated.length || (parsed.nodes[0]!.value !== previous.path && parsed.nodes[0]!.value !== image.path)) throw new Error(`资产“${asset.name}”的画布图片已被修改，请先检查画布`);
    }
    if (!binding.ready || binding.imageId !== image.id) {
      await canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:setImage", args: { path: image.path, mimeType: image.mimeType } } });
      bindings = bindings.map(item => item.assetId === assetId && item.derivative === derivative ? { ...item, imageId: image.id, ready: true } : item);
      if (!project.value) throw new Error("工作区已关闭");
      await persist(setEpisodeCanvasAssets(project.value, episodeId, bindings), directory);
      binding = bindings.find(item => item.assetId === assetId && item.derivative === derivative)!;
    }
  }
  const voiceAssets = [...new Map(boards.flatMap(shot => shotVoiceAssets(shot, project.value?.assets ?? [])).map(asset => [asset.id, asset])).values()];
  for (const [index, asset] of voiceAssets.entries()) {
    if (!asset.voice) continue;
    let bindings = project.value?.episodes.find(item => item.id === episodeId)?.canvasVoices ?? [];
    let binding = bindings.find(item => item.assetId === asset.id);
    if (binding) reconcilePendingCanvasNode(directory, episodeId, canvas.id, "voice", asset.id, binding.nodeId);
    if (!binding) {
      if (!connect && !(episode?.shots ?? []).some(shot => shot.canvas?.canvasId === canvas.id && shotVoiceAssets(shot, project.value?.assets ?? []).some(item => item.id === asset.id))) continue;
      const pending = await recoverableCanvasNode(directory, episodeId, canvas, "voice", asset.id, { type: "remote-audioNode", position: { x: -340, y: (keys.length + index) * 300 }, label: `${asset.name} · 音色` });
      binding = { assetId: asset.id, nodeId: pending.nodeId, path: asset.voice.path, mimeType: asset.voice.mimeType, ready: false };
      bindings = [...bindings, binding];
      if (!project.value) throw new Error("工作区已关闭");
      try { await persistRecoverable(setEpisodeCanvasVoices(project.value, episodeId, bindings), directory); clearPendingCanvasNode(pending.key); }
      catch (cause) { throw new Error(`音色节点 ${pending.nodeId} 的关联暂未保存：${cause instanceof Error ? cause.message : "保存失败"}`); }
    }
    if (binding.ready) {
      const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [binding.nodeId], path: ["outputs", "audio", "value", "url"], textLimit: 4000 } });
      const parsed = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result);
      if (parsed.nodes[0]!.truncated.length || (parsed.nodes[0]!.value !== binding.path && parsed.nodes[0]!.value !== asset.voice.path)) throw new Error(`资产“${asset.name}”的画布音色已被修改，请先检查画布`);
    }
    if (!binding.ready || binding.path !== asset.voice.path || binding.mimeType !== asset.voice.mimeType) {
      await canvas.call({ name: "nodeTools", args: { nodeId: binding.nodeId, name: "node:setAudio", args: asset.voice } });
      bindings = bindings.map(item => item.assetId === asset.id ? { ...item, ...asset.voice!, ready: true } : item);
      if (!project.value) throw new Error("工作区已关闭");
      await persist(setEpisodeCanvasVoices(project.value, episodeId, bindings), directory);
    }
  }
  // 单板优化只准备当前板的参考节点；连线由提示词同步一起提交。
  if (prepareShotId) return;
  if (!connect) {
    const latest = project.value?.episodes.find(item => item.id === episodeId);
    for (const shot of latest?.shots ?? []) {
      if (!shot.canvas || shot.canvas.canvasId !== canvas.id) continue;
      const desired = new Set(shotVoiceAssets(shot, project.value?.assets ?? []).map(asset => asset.id));
      for (const voice of latest?.canvasVoices ?? []) {
        if (voice.ready && desired.has(voice.assetId)) await canvas.call({ name: "connectNodes", args: { connections: [{ source: voice.nodeId, sourceHandle: "audio", target: shot.canvas.nodeId, targetHandle: "in" }] } });
      }
    }
  }
  const removedVoices = (project.value?.episodes.find(item => item.id === episodeId)?.canvasVoices ?? []).filter(binding => !project.value?.assets?.find(asset => asset.id === binding.assetId)?.voice);
  for (const binding of availableOnly ? [] : removedVoices) {
    const result = await canvas.call({ name: "getCanvasNodes", args: { canvasId: canvas.id, nodeIds: [binding.nodeId], path: ["outputs", "audio", "value", "url"], textLimit: 4000 } });
    const parsed = z.object({ nodes: z.array(z.object({ value: z.string(), truncated: z.array(z.unknown()) }).passthrough()).length(1) }).passthrough().parse(result);
    if (parsed.nodes[0]!.truncated.length || parsed.nodes[0]!.value !== binding.path) throw new Error("画布音色已被修改，请先检查画布");
    await canvas.call({ name: "deleteNodes", args: { nodeIds: [binding.nodeId] } });
    if (!project.value) throw new Error("工作区已关闭");
    const remaining = project.value.episodes.find(item => item.id === episodeId)?.canvasVoices?.filter(item => item.nodeId !== binding.nodeId) ?? [];
    await persist(setEpisodeCanvasVoices(project.value, episodeId, remaining), directory);
  }
  if (connect) for (const original of episode?.shots ?? []) {
    const latest = project.value?.episodes.find(item => item.id === episodeId);
    const shot = latest?.shots?.find(item => item.id === original.id);
    if (!shot?.canvas || shot.canvas.canvasId !== canvas.id) { if (availableOnly) continue; throw new Error("分镜节点尚未同步，请重试"); }
    const assetNodes = await syncShotReferences(canvas, latest!, shot, project.value?.assets ?? [], preserveLinks);
    if (!project.value) throw new Error("工作区已关闭");
    if (!sameStoredValue(shot.canvas.assetNodes, assetNodes)) {
      await persist(setShotCanvas(project.value, episodeId, shot.id, { ...shot.canvas, assetNodes }), directory);
    }
  }
}

async function syncShotReferences(canvas: CanvasContext, latest: SeriesProject["episodes"][number], shot: SeriesShot, assets: SeriesAsset[], preserveLinks = false) {
  if (!shot.canvas) throw new Error("分镜节点尚未同步，请重试");
  const nodeId = shot.canvas.nodeId;
  const refs = shotReferences(shot, assets);
  const allBindings = latest.canvasAssets ?? [];
  const desired = refs.images.map(image => {
    const binding = allBindings.find(item => item.assetId === image.assetId && item.derivative === image.derivative && item.imageId === image.imageId && item.ready);
    if (!binding) throw new Error("参考图片尚未同步，请先同步资产后重试");
    return binding;
  });
  const voiceNodes = refs.voices.map(voice => {
    const binding = latest.canvasVoices?.find(item => item.assetId === voice.assetId && item.ready && item.path === voice.path);
    if (!binding) throw new Error("参考音色尚未同步，请先同步资产后重试");
    return binding;
  });
  const managed = new Set(allBindings.map(item => item.nodeId));
  const wanted = new Set(desired.map(item => item.nodeId));
  const edges: { id: string; source: string; target: string; sourceHandle: string | null; targetHandle: string | null }[] = [];
  let cursor: string | undefined;
  do {
    const result = await canvas.call({ name: "getCanvasEdges", args: { canvasId: canvas.id, nodeIds: [nodeId], direction: "incoming", limit: 200, ...(cursor ? { cursor } : {}) } });
    const page = z.object({ edges: z.array(z.object({ id: z.string(), source: z.string(), target: z.string(), sourceHandle: z.string().nullable(), targetHandle: z.string().nullable() }).passthrough()), hasMore: z.boolean(), nextCursor: z.string().nullable() }).passthrough().parse(result);
    edges.push(...page.edges);
    if (page.hasMore && !page.nextCursor) throw new Error("画布连线查询不完整");
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  if (!preserveLinks) {
    const stale = edges.filter(edge => managed.has(edge.source) && !wanted.has(edge.source) && edge.target === nodeId && edge.sourceHandle === "image" && edge.targetHandle === "in");
    for (const edge of stale) await canvas.call({ name: "deleteEdges", args: { edgeIds: [edge.id] } });
    const voices = latest.canvasVoices ?? [];
    const wantedVoices = new Set(voiceNodes.map(item => item.assetId));
    for (const edge of edges.filter(edge => voices.some(voice => voice.nodeId === edge.source && !wantedVoices.has(voice.assetId)) && edge.target === nodeId && edge.sourceHandle === "audio" && edge.targetHandle === "in")) {
      await canvas.call({ name: "deleteEdges", args: { edgeIds: [edge.id] } });
    }
  }
  const ordered = [...desired.map(item => ({ source: item.nodeId, sourceHandle: "image" })), ...voiceNodes.map(item => ({ source: item.nodeId, sourceHandle: "audio" }))];
  const missing = ordered.filter(link => !edges.some(edge => edge.source === link.source && edge.sourceHandle === link.sourceHandle && edge.target === nodeId && edge.targetHandle === "in"));
  if (missing.length) await canvas.call({ name: "connectNodes", args: { connections: missing.map(link => ({ ...link, target: nodeId, targetHandle: "in" })) } });
  if (ordered.length && !preserveLinks) await canvas.call({ name: "orderSeriesReferences", args: { nodeId, ordered } });

  return desired;
}

async function syncAssetsToCanvas() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value;
  if (!directory || !episode?.canvasPath || busy.value) return;
  if (!episode.shotsConfirmed || shotEditsDirty()) { error.value = "请先保存并确认当前分镜"; return; }
  busy.value = true; error.value = ""; progress.value = "正在同步本集资产图片…";
  try {
    const target = await getSeriesCanvasAt(directory, episode.canvasPath);
    await syncEpisodeShots(directory, episode.id, target.canvas);
    await syncEpisodeAssets(directory, episode.id, target.canvas, true);
    await target.flush();
    refreshShots(episode.id);
    ElMessage.success("本集分镜关联的资产图片已同步到画布");
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "资产同步失败"; }
  finally { busy.value = false; progress.value = ""; }
}

async function pullCanvasPrompts(shotId?: string) {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, seriesPath = activeSeriesPath.value;
  if (!directory || !episode || busy.value) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  const targets = (episode.shots ?? []).filter(shot => shot.canvas && (!shotId || shot.id === shotId));
  if (!targets.length) { error.value = "本集还没有画布分镜节点"; return; }
  busy.value = true; pullingBoardPrompts.value = true; error.value = ""; progress.value = "正在提取画布提示词…";
  try {
    const canvases = new Map<string, CanvasContext>(), prompts = new Map<string, string>();
    for (const shot of targets) {
      const link = shot.canvas!;
      let canvas = canvases.get(link.canvasId);
      if (!canvas) {
        canvas = (await getSeriesCanvasAt(directory, link.canvasId)).canvas;
        canvases.set(link.canvasId, canvas);
      }
      try {
        const prompt = await readCanvasPrompt(canvas, link.nodeId);
        if (prompt.trim()) prompts.set(shot.id, prompt);
      } catch (cause) {
        if (shotId !== undefined || !(cause instanceof CanvasNodeNotFoundError)) throw cause;
      }
    }
    if (!prompts.size) throw new Error("画布视频节点没有可提取的提示词");
    if (!project.value || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) throw new Error("工作区或分集已切换，请重试");
    const episodes = project.value.episodes.map(item => item.id !== episode.id ? item : { ...item, shots: item.shots?.map(shot => {
      const prompt = prompts.get(shot.id);
      if (!prompt || !shot.canvas) return shot;
      return { ...shot, ...savedPrompt(shot, prompt), promptSyncPending: undefined, canvas: { ...shot.canvas, lastPrompt: prompt } };
    }) });
    await persistRecoverable({ ...project.value, episodes }, directory);
    refreshShots(episode.id); ElMessage.success(`已提取 ${prompts.size} 板画布提示词`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "提取画布提示词失败"; }
  finally { busy.value = false; pullingBoardPrompts.value = false; progress.value = ""; }
}
async function resetSelectedPrompts() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, seriesPath = activeSeriesPath.value;
  if (!directory || !episode || busy.value || !selectedShotIds.value.length) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  const selected = new Set(selectedShotIds.value);
  const approved = await ElMessageBox.confirm(`将所选 ${selected.size} 个板的视频提示词恢复为结构化模板？AI 优化与手动编辑的内容会被清空。`, "重新生成提示词", { type: "warning", confirmButtonText: "继续", cancelButtonText: "取消" }).then(() => true, () => false);
  if (!approved || busy.value) return;
  busy.value = true; error.value = "";
  try {
    if (!project.value || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) throw new Error("分集已切换，请重试");
    const assets = project.value.assets ?? [];
    const episodes = project.value.episodes.map(item => item.id !== episode.id ? item : { ...item, shots: item.shots?.map(shot => {
      if (!selected.has(shot.id)) return shot;
      const reset = { ...shot, videoPrompt: undefined, videoPromptRefs: undefined, videoPromptBasis: undefined };
      const template = boardPromptForCanvasSync(reset, shotReferences(reset, assets));
      return { ...reset, promptSyncPending: shot.canvas && shot.canvas.lastPrompt !== template ? "reset" as const : undefined };
    }) });
    await persistRecoverable({ ...project.value, episodes }, directory, false);
    for (const id of selected) {
      promptRetryBlocked.delete(`${episode.id}:${id}`);
      promptRetryAttempts.delete(`${episode.id}:${id}`);
      promptRetryAfter.delete(`${episode.id}:${id}`);
    }
    refreshShots(episode.id); ElMessage.success(`已重新生成 ${selected.size} 板提示词`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "重新生成提示词失败"; refreshShots(episode.id); }
  finally { busy.value = false; }
}
async function deleteSelectedShots() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, seriesPath = activeSeriesPath.value;
  if (!directory || !episode || busy.value || !selectedShotIds.value.length) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  const selected = new Set(selectedShotIds.value), targets = (episode.shots ?? []).filter(shot => selected.has(shot.id));
  if (!targets.length) return;
  const approved = await ElMessageBox.confirm(`删除所选 ${targets.length} 个分镜板？关联的画布视频生成节点将一并移除，已生成的视频文件保留。`, "批量删除", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" }).then(() => true, () => false);
  if (!approved || busy.value) return;
  busy.value = true; error.value = "";
  try {
    const current = project.value;
    if (!current || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath || selectedId.value !== episode.id) throw new Error("分集已切换，请重试");
    const latest = current.episodes.find(item => item.id === episode.id);
    if (!latest?.shots) throw new Error("分镜不存在");
    const removed = latest.shots.filter(shot => selected.has(shot.id));
    if (!removed.length) return;
    const shots = latest.shots.filter(shot => !selected.has(shot.id));
    const next = { ...current, episodes: current.episodes.map(item => item.id === latest.id ? { ...item, shots } : item) };
    const pending = new Map((current.pendingVideoNodeRemovals ?? []).map(link => [videoNodeKey(link), link]));
    for (const shot of removed) {
      if (shot.canvas) {
        const { canvasId, nodeId } = shot.canvas;
        pending.set(videoNodeKey(shot.canvas), { canvasId, nodeId });
      }
    }
    const removals = [...pending.values()];
    await persistRecoverable({ ...next, pendingVideoNodeRemovals: removals.length ? removals : undefined }, directory, false);
    refreshShots(episode.id); ElMessage.success(`已删除 ${removed.length} 个分镜板`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "批量删除失败"; refreshShots(episode.id); }
  finally { busy.value = false; }
}
type PendingVideoNode = NonNullable<SeriesProject["pendingVideoNodeRemovals"]>[number];
function videoNodeKey(link: PendingVideoNode) {
  return JSON.stringify([link.canvasId.replaceAll("\\", "/").toLowerCase(), link.nodeId]);
}
let removalTimer: ReturnType<typeof setTimeout> | undefined;
let removalDelay = 300;
let removalDisposed = false;
let removalRunning = false;
function scheduleVideoNodeRemovals() {
  if (removalDisposed || removalRunning || removalTimer || busy.value || loading.value || autoRunning.value || !navigator.onLine || !project.value?.pendingVideoNodeRemovals?.length) return;
  removalTimer = setTimeout(async () => {
    removalTimer = undefined;
    const directory = workspace.project?.directory, seriesPath = activeSeriesPath.value, current = project.value;
    if (removalDisposed || !directory || !current?.pendingVideoNodeRemovals?.length || busy.value || loading.value || autoRunning.value) { scheduleVideoNodeRemovals(); return; }
    function checkProject() {
      if (removalDisposed || project.value?.id !== current?.id || workspace.project?.directory !== directory || activeSeriesPath.value !== seriesPath) throw new Error("剧集项目已切换");
    }
    removalRunning = true;
    try {
      const referenced = new Set(current.episodes.flatMap(item => item.shots?.flatMap(shot => shot.canvas ? [videoNodeKey(shot.canvas)] : []) ?? []));
      const completed = new Set<string>();
      const grouped = new Map<string, PendingVideoNode[]>();
      for (const link of current.pendingVideoNodeRemovals) {
        if (referenced.has(videoNodeKey(link))) { completed.add(videoNodeKey(link)); continue; }
        const links = grouped.get(link.canvasId) ?? [];
        links.push(link); grouped.set(link.canvasId, links);
      }
      for (const [canvasId, links] of grouped) {
        checkProject();
        try {
          const target = await getSeriesCanvasAt(directory, canvasId);
          checkProject();
          const keys = new Set(links.map(videoNodeKey));
          const removed = await target.removeVideoNodes(links.map(link => link.nodeId), () => {
            checkProject();
            if (busy.value || loading.value || autoRunning.value || project.value?.episodes.some(item =>
              item.shots?.some(shot => shot.canvas && keys.has(videoNodeKey(shot.canvas))))) throw new Error("分镜关联已变化");
          });
          for (const nodeId of removed) completed.add(videoNodeKey({ canvasId, nodeId }));
        } catch { /* The saved entries are retried after reconnect or reload. */ }
      }
      checkProject();
      if (completed.size && !busy.value && !loading.value && !autoRunning.value && !navigationOpen.value) {
        const latest = project.value!;
        const remaining = latest.pendingVideoNodeRemovals?.filter(link => !completed.has(videoNodeKey(link)));
        busy.value = true;
        try { await persistRecoverable({ ...latest, pendingVideoNodeRemovals: remaining?.length ? remaining : undefined }, directory, false); }
        finally { busy.value = false; }
      }
      removalDelay = project.value?.pendingVideoNodeRemovals?.length ? Math.min(removalDelay * 2, 30000) : 300;
    } catch { removalDelay = Math.min(removalDelay * 2, 30000); }
    finally { removalRunning = false; scheduleVideoNodeRemovals(); }
  }, removalDelay);
}
function resumeVideoNodeRemovals() {
  clearTimeout(removalTimer); removalTimer = undefined; removalDelay = 300; scheduleVideoNodeRemovals();
}
watch([busy, loading, autoRunning, () => project.value?.pendingVideoNodeRemovals], scheduleVideoNodeRemovals);
watch(activeSeriesPath, resumeVideoNodeRemovals);
window.addEventListener("online", resumeVideoNodeRemovals);
onScopeDispose(() => {
  removalDisposed = true; clearTimeout(removalTimer);
  window.removeEventListener("online", resumeVideoNodeRemovals);
});
const downloadingEpisodeVideos = ref(false);
const episodeVideos = computed(() => legacySourceProduction.value ? sourceVideoBoards.value.flatMap(({ preview, index }) => preview ? [{ video: preview, index }] : []) : (selectedEpisode.value?.shots ?? []).flatMap((shot, index) => {
  const video = shot.videos?.find(item => item.id === shot.selectedVideoId);
  return video ? [{ video, index }] : [];
}));
const episodeVideoCount = computed(() => episodeVideos.value.length);
const canCompleteEpisode = computed(() => {
  const episode = selectedEpisode.value;
  return legacySourceProduction.value
    ? !episode?.completed && !!sourceVideoControls.value?.canExport
    : !!episode?.shots?.some(shotReadyForEpisodeCompletion);
});
async function downloadEpisodeVideos() {
  const directory = workspace.project?.directory, episode = selectedEpisode.value;
  if (!directory || !episode || busy.value) return;
  const videos = episodeVideos.value;
  if (!videos.length) { error.value = "当前集还没有可下载的视频"; return; }
  busy.value = true; downloadingEpisodeVideos.value = true; error.value = ""; progress.value = "正在打包本集视频…";
  try {
    const files = useWorkspaceFiles(directory), entries: Record<string, Uint8Array> = {};
    for (const { video, index } of videos) {
      const extension = /\.([^.\/\\]+)$/.exec(video.path)?.[1]?.toLowerCase() ?? "mp4";
      entries[`第${episode.number}集-板${index + 1}.${extension}`] = new Uint8Array(await files.read(video.path));
    }
    const archive = await new Promise<Uint8Array>((resolve, reject) => zip(entries, { level: 0 }, (cause, result) => cause ? reject(cause) : resolve(result)));
    if (await saveFile(new Blob([new Uint8Array(archive)], { type: "application/zip" }), `第${episode.number}集视频.zip`)) ElMessage.success(`已下载 ${videos.length} 个视频`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "下载本集视频失败"; }
  finally { downloadingEpisodeVideos.value = false; busy.value = false; progress.value = ""; }
}
const autoProductionBlockedReason = computed(() => {
  if (project.value?.sourceVideoMode) return "原片剧集在视频生成页按镜头制作";
  if (!selectedEpisode.value || !scriptModeLocked.value) return "请先确认分集";
  const missing = orderedEpisodes.value.find(episode => !episode.script.trim());
  return missing ? `第 ${missing.number} 集剧本未就绪` : "";
});

function openAutoProductionDialog() {
  const current = project.value;
  if (!current || busy.value || autoRunning.value || autoProductionBlockedReason.value) return;
  const saved = current.autoRunConfig;
  autoVisualStyle.value = saved?.visualStyle ?? visualStyleDraft.value;
  autoGenerateVideos.value = saved?.generateVideos ?? false;
  autoVideoConcurrency.value = saved?.videoConcurrency ?? 2;
  autoModelKey.value = modelChoices.value.find(item => item.value === saved?.textModel)?.value
    ?? model.value?.value ?? modelChoices.value[0]?.value ?? "";
  const mediaKey = (models: NodeMediaModel[], savedKey: string | undefined, currentKey: string) =>
    [savedKey, currentKey].find(key => models.some(item => getNodeModelKey(item) === key)) ?? "";
  const imageKey = mediaKey(imageModels.value, saved?.imageModel, imageSettings.value.model);
  autoImageSettings.value = { ...imageSettings.value, model: imageKey, other: { ...imageSettings.value.other } };
  const imageRatio = saved?.imageRatio ?? imageSettings.value.ratio;
  autoImageSettings.value.ratio = autoImageRatios.value.includes(imageRatio) ? imageRatio : autoImageRatios.value[0] ?? "";
  const fallbackKey = mediaKey(imageModels.value, saved?.fallbackImageModel, fallbackImageSettings.value.model);
  autoFallbackImageSettings.value = { ...fallbackImageSettings.value,
    model: fallbackKey === imageKey || saved?.fallbackImageModel === "" ? "" : fallbackKey, other: { ...fallbackImageSettings.value.other } };
  autoVideoSettings.value = { ...videoSettings.value, model: mediaKey(videoModelOptions.value, saved?.videoModel, videoSettings.value.model),
    other: { ...videoSettings.value.other }, resolution: saved?.videoResolution ?? videoSettings.value.resolution,
    ratio: saved?.videoRatio ?? videoSettings.value.ratio };
  normalizeVideoSettings(autoVideoSettings.value, autoVideoRatios.value, autoVideoResolutions.value);
  autoDialog.value = true;
}

async function startAutoProduction() {
  await flushSceneSave();
  const nextStyle = autoVisualStyle.value.trim(), previousStyle = project.value?.visualStyle?.trim();
  if (nextStyle && previousStyle && nextStyle !== previousStyle && project.value?.assets?.length) {
    const ok = await ElMessageBox.confirm(`项目已有资产按「${previousStyle}」设定。改为「${nextStyle}」后，之后提取的资产和生成的分镜使用新风格，已有资产设定和图片不会自动更新，前后画风可能不一致。是否继续？`, "更换视频风格", {
      type: "warning", confirmButtonText: "继续", cancelButtonText: "取消",
    }).then(() => true, () => false);
    if (!ok) return;
  }
  const directory = workspace.project?.directory, current = project.value, initial = selectedEpisode.value;
  if (!directory || !current || !initial) { ElMessage.warning("请先打开包含分集的剧集项目"); return; }
  if (busy.value || autoRunning.value) { ElMessage.warning("当前有任务正在处理"); return; }
  if (autoProductionBlockedReason.value) { ElMessage.warning(autoProductionBlockedReason.value); return; }
  const visualStyle = autoVisualStyle.value.trim();
  if (!visualStyle) { ElMessage.error("请先选择视频风格"); return; }
  if (visualStyle.length > 4000) { ElMessage.error("请选择不超过 4000 字的视频风格"); return; }
  const textChoice = autoTextModel.value;
  if (!textChoice) { ElMessage.error("请先选择文本大模型"); return; }
  if (!autoImageModel.value) { ElMessage.error("请先选择生图大模型"); return; }
  const selectedVideoModel = autoVideoModel.value;
  if (!selectedVideoModel) { ElMessage.error("请先选择视频大模型"); return; }
  if (episodeTitle.value !== initial.title || episodeScript.value !== initial.script || sceneEditsDirty() || shotEditsDirty() || JSON.stringify(assetDrafts.value) !== JSON.stringify(current.assets ?? [])) { ElMessage.warning("请先保存当前分集和资产的修改"); return; }
  const choice = autoGenerateVideos.value ? selectedVideoModel : undefined;
  const notice = choice ? ratioNotice(choice, autoVideoSettings.value.ratio) : "";
  if (notice) ElMessage.warning(notice);
  const episodes = orderedEpisodes.value.filter(item => item.number >= initial.number);
  const config = { visualStyle, textModel: autoModelKey.value, imageModel: autoImageSettings.value.model, fallbackImageModel: autoFallbackImageSettings.value.model, imageRatio: autoImageSettings.value.ratio, videoModel: autoVideoSettings.value.model, videoResolution: autoVideoSettings.value.resolution, videoRatio: autoVideoSettings.value.ratio, generateVideos: !!choice, videoConcurrency: autoVideoConcurrency.value ?? 2 };
  const seriesPath = activeSeriesPath.value;
  const isCurrent = () => activeSeriesPath.value === seriesPath && workspace.project?.directory === directory && project.value?.id === current.id;
  const serialize = serializeSeriesOperations();
  // Preparation stages save the full project. Video state writes share their order while provider jobs run in parallel.
  const write = videoWriter(directory, seriesPath, serialize);
  const queued = new Set<string>();
  type QueuedVideo = ReturnType<typeof prepareVideoRequest> & { episodeId: string; shotId: string; label: string };
  const waiting: QueuedVideo[] = [];
  const running = new Set<Promise<void>>();
  const slots = choice ? selectComfyServers(choice, videoModels.value, globalMediaConfigs(), maxVideoConcurrency).map(server => ({ server, busy: false, unavailable: false })) : [];
  const cancellation = new VideoBatchCancellation(id => ai.cancelMedia(directory, id));
  const videoErrors: string[] = [];
  let failure = "", finished = 0;
  const controller = new AbortController();
  const signal = controller.signal;
  const stopped = () => signal.aborted || !!failure || !isCurrent();
  const showQueueProgress = () => { if (choice) autoVideoProgress.value = `视频已处理 ${finished} · 生成中 ${running.size} · 排队 ${waiting.length}`; };

  function dispatchVideos() {
    if (stopped()) return;
    for (const slot of slots) {
      if (!waiting.length || running.size >= (autoVideoConcurrency.value ?? config.videoConcurrency)) break;
      if (slot.busy || slot.unavailable) continue;
      const entry = waiting.shift()!;
      const identity = getNodeModelIdentity(slot.server);
      slot.busy = true;
      const job = runShotVideo({ ...entry, request: { ...entry.request, ...identity }, task: newVideoTask({ ...entry.task, ...identity }) }, cancellation, write, stopped)
        .then(message => { if (message) videoErrors.push(`${entry.label}：${message}`); })
        .catch(cause => {
          videoErrors.push(`${entry.label}：${cause instanceof Error ? cause.message : "视频生成未完成"}`);
          slot.unavailable = slot.server.providerId === "chenyuComfy" || slot.server.providerId.startsWith("comfyServer");
        })
        .finally(() => { slot.busy = false; running.delete(job); finished++; dispatchVideos(); showQueueProgress(); });
      running.add(job);
    }
    showQueueProgress();
  }

  function queueVideo(episodeId: string, shotId: string) {
    const key = `${episodeId}:${shotId}`;
    if (!choice || queued.has(key) || stopped()) return;
    const episode = project.value?.episodes.find(item => item.id === episodeId);
    const index = episode?.shots?.findIndex(shot => shot.id === shotId) ?? -1;
    const shot = episode?.shots?.[index];
    if (!episode || !shot || !isBatchVideoCandidate(shot)) return;
    const label = `第 ${episode.number} 集 · 板 ${index + 1}`;
    queued.add(key);
    if (promptOutdated(shot, project.value?.assets ?? [])) { videoErrors.push(`${label}：视频提示词未随分镜更新，已跳过，请重新优化或重置提示词`); return; }
    try { waiting.push({ episodeId, shotId, label, ...prepareVideoRequest(directory!, shot, choice, autoVideoSettings.value) }); }
    catch (cause) { videoErrors.push(`${label}：${cause instanceof Error ? cause.message : "视频参数无效"}`); }
    dispatchVideos();
  }

  const step = (number: number, label: string, action: () => Promise<void>) => serialize(async () => {
    if (stopped()) throw new Error(autoStop.value ? "已停止自动做剧" : "剧集项目已切换");
    autoProgress.value = `第 ${number} 集 · ${label}`;
    await action();
    signal.throwIfAborted();
    if (error.value) throw new Error(`第 ${number} 集 · ${label}：${error.value}`);
  });
  autoDialog.value = false;
  autoController = controller;
  autoRunning.value = true;
  autoStop.value = false;
  error.value = "";
  if (choice) videoBatch = cancellation;
  let pendingConcurrencySave: Promise<void> | undefined;
  let concurrencySaveError = "";
  const stopWatching = watch(autoVideoConcurrency, value => {
    if (!choice || typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > maxVideoConcurrency) return;
    pendingConcurrencySave = write(latest => latest.autoRunConfig
      ? { ...latest, autoRunConfig: { ...latest.autoRunConfig, videoConcurrency: value } }
      : latest).then(() => { concurrencySaveError = ""; }, cause => {
        concurrencySaveError = cause instanceof Error ? cause.message : "保存自动做剧并发数失败";
      });
    dispatchVideos();
  }, { flush: "sync" });
  try {
    await step(initial.number, "保存自动做剧设置", () => runChange("正在保存自动做剧设置…", async latest => ({ ...latest, autoRunConfig: config })));
    for (const item of episodes) {
      await step(item.number, "切换分集", async () => { await selectEpisode(item.id); if (selectedId.value !== item.id) throw new Error("分集切换未完成"); });
      const latestEpisode = () => project.value?.episodes.find(value => value.id === item.id);
      if (!latestEpisode()?.scenes?.length) await step(item.number, "生成分场", () => generateScenes(signal, textChoice));
      if (!latestEpisode()?.scenesConfirmed) await step(item.number, "确认分场并提取资产", () => saveScenes(true, visualStyle, signal, textChoice));
      else if (!(project.value?.assets ?? []).some(asset => asset.episodeIds?.includes(item.id))) await step(item.number, "提取资产", () => extractAssets(false, signal, textChoice, visualStyle));
      const pendingAssets = (project.value?.assets ?? []).filter(asset => asset.episodeIds?.includes(item.id) && asset.imageTask?.state === "pending");
      for (const asset of pendingAssets) await step(item.number, `核查资产 ${asset.name}`, () => reconcileAssetTask(asset.id, directory, true));
      if (project.value?.assets?.some(asset => assetNeedsImage(asset, undefined, item.id))) {
        await step(item.number, "生成资产图", async () => {
          seriesStage.value = "assets";
          const result = await generateAssetBatch(item.id, false, signal);
          if (!result?.retryableAssetIds.length || !autoFallbackImageModel.value || stopped()) return;
          error.value = "";
          autoProgress.value = `第 ${item.number} 集 · 使用备用模型生成资产图`;
          await generateAssetBatch(item.id, true, signal, result.retryableAssetIds);
          error.value = [...new Set([...result.retainedFailures, error.value].filter(Boolean))].join("；");
        });
      }
      await step(item.number, "采用资产图", async () => {
        if (!project.value) throw new Error("工作区已关闭");
        let next = project.value;
        for (const asset of next.assets ?? []) if (asset.episodeIds?.includes(item.id) && !asset.selectedImageId && asset.images.length) next = selectAssetImage(next, asset.id, asset.images[asset.images.length - 1]!.id);
        if (next !== project.value) { await persist(next, directory); assetDrafts.value = structuredClone(next.assets ?? []); refreshShots(item.id); }
      });
      if (!latestEpisode()?.shots?.length) await step(item.number, "生成分镜板", () => generateScriptStoryboard(signal, textChoice, { model: selectedVideoModel, resolution: config.videoResolution, ratio: config.videoRatio }));
      if (!latestEpisode()?.shotsConfirmed) await step(item.number, "确认分镜", () => saveShots(true));
      // 衍生图失败不中止：引用它的板会在提交视频时被拦截并列入汇总。
      await step(item.number, "生成衍生图", async () => {
        const result = await generateDerivativeBatch(item.id, false, signal);
        let failures = result.failures;
        if (result.retryableKeys.length && autoFallbackImageModel.value && !stopped()) {
          autoProgress.value = `第 ${item.number} 集 · 使用备用模型生成衍生图`;
          const retry = await generateDerivativeBatch(item.id, true, signal, result.retryableKeys);
          failures = [...failures.filter(failure => !failure.key || !result.retryableKeys.includes(failure.key)), ...retry.failures];
        }
        videoErrors.push(...failures.map(failure => `第 ${item.number} 集 · 衍生图：${failure.message}`));
      });
      for (const [index, shot] of (latestEpisode()?.shots ?? []).entries()) {
        if (shot.reviewIssues?.length) { videoErrors.push(`第 ${item.number} 集 · 板 ${index + 1}：保存前核对发现问题，已跳过，请复核后手动生成`); continue; }
        if (shot.videoPrompt?.trim() && !promptOutdated(shot, project.value?.assets ?? [])) continue;
        if (isH3Model(selectedVideoModel)) await step(item.number, "优化视频提示词", () => optimizeVideoPrompts(shot.id, true, signal, textChoice));
        queueVideo(item.id, shot.id);
      }
      if (!latestEpisode()?.shotsConfirmed) await step(item.number, "确认分镜", () => saveShots(true));
      // 画布同步只是辅助，出错（如画布被手动修改）记入汇总，不中止自动做剧。
      const canvasStep = (label: string, action: () => Promise<void>) => step(item.number, label, async () => {
        await action();
        if (error.value) { videoErrors.push(`第 ${item.number} 集 · ${label}：${error.value}`); error.value = ""; }
      });
      await canvasStep("同步画布", syncShotsToCanvas);
      if (latestEpisode()?.shots?.some(shot => shot.assetRefs?.length)) await canvasStep("同步资产", syncAssetsToCanvas);
      if (!choice) continue;
      for (const [index, shot] of (latestEpisode()?.shots ?? []).entries()) {
        if (shot.reviewIssues?.length) continue;
        if (shot.videoTask?.state === "pending" && !queued.has(`${item.id}:${shot.id}`)) await step(item.number, "核查视频任务", async () => {
          try { await reconcileShotTask(item.id, shot.id, directory, true); }
          catch (cause) { videoErrors.push(`第 ${item.number} 集 · 板 ${index + 1}：${cause instanceof Error ? cause.message : "视频任务待核查"}`); }
        });
        queueVideo(item.id, shot.id);
      }
    }
  } catch (cause) { failure = cause instanceof Error ? cause.message : "自动做剧失败"; }
  finally {
    busy.value = true;
    const hadRunningVideos = running.size > 0;
    if (hadRunningVideos) autoProgress.value = "等待已提交的视频任务完成…";
    try {
      while (running.size) await Promise.race(running);
      if (waiting.length) videoErrors.push(`${waiting.length} 板未提交，可稍后重试`);
      while (pendingConcurrencySave) {
        const saving = pendingConcurrencySave;
        await saving;
        if (saving === pendingConcurrencySave) break;
      }
      if (concurrencySaveError) videoErrors.push(concurrencySaveError);
    } catch (cause) { videoErrors.push(cause instanceof Error ? cause.message : "自动做剧设置保存失败"); }
    finally {
      stopWatching();
      if (videoBatch === cancellation) videoBatch = undefined;
      busy.value = false;
      autoController = undefined;
      autoRunning.value = false;
      autoProgress.value = "";
      autoVideoProgress.value = "";
    }
    error.value = [signal.aborted ? "" : failure, ...videoErrors].filter(Boolean).join("；");
    if (signal.aborted) ElMessage.info(hadRunningVideos ? "已停止自动做剧，已提交的视频任务已处理结束" : "已停止自动做剧");
    else if (!error.value) ElMessage.success("自动做剧全部完成");
  }
}

function openAllVideosDialog() {
  const saved = project.value?.allVideosConfig;
  const choice = (saved && videoModelOptions.value.find(model => getNodeModelKey(model) === getNodeModelKey(saved)))
    ?? videoModelOptions.value[0];
  allVideoSettings.value = { model: choice ? getNodeModelKey(choice) : "", other: {}, mode: "",
    resolution: saved?.resolution || "", ratio: saved?.ratio || "" };
  allVideoConcurrency.value = saved?.concurrency ?? 2;
  normalizeAllVideoSettings();
  allVideosDialog.value = true;
}
async function startAllVideos() {
  const choice = allVideoModel.value;
  if (!choice || busy.value) return;
  normalizeAllVideoSettings();
  const draft = allVideoSettings.value;
  const settings = { ...draft, other: { ...draft.other } };
  const concurrency = allVideoConcurrency.value ?? 2;
  allVideosDialog.value = false;
  await generateSelectedVideos({ choice, settings, concurrency });
}
function toggleShotSelection(id: string, selected: boolean) {
  selectedShotIds.value = selected ? [...new Set([...selectedShotIds.value, id])] : selectedShotIds.value.filter(item => item !== id);
}
function isBatchVideoCandidate(shot: SeriesShot) {
  const state = shot.videoTask?.state;
  if (shot.videoStatus === "succeeded" || state === "succeeded" || state === "pending") return false;
  // Older boards can have an adopted video without a success status.
  return state === "failed" || !currentShotVideo(shot);
}
function planVideoBatch(directory: string, episodes: SeriesProject["episodes"], choice: NodeMediaModel, selection?: ReadonlySet<string>, settings = videoSettings.value) {
  const ready: (ReturnType<typeof prepareVideoRequest> & { episodeId: string; label: string; shotId: string })[] = [];
  const skipped: string[] = [];
  for (const episode of episodes) {
    const candidates = (episode.shots ?? []).flatMap((shot, index) =>
      (!selection || selection.has(shot.id)) && isBatchVideoCandidate(shot) ? [{ shot, index }] : []);
    for (const { shot, index } of candidates) {
      const label = `第 ${episode.number} 集 · 板 ${index + 1}`;
      if (promptOutdated(shot, project.value?.assets ?? [])) { skipped.push(`${label}：视频提示词未随分镜更新，请重新优化或重置提示词后再生成`); continue; }
      try {
        ready.push({ episodeId: episode.id, label, shotId: shot.id, ...prepareVideoRequest(directory, shot, choice, settings) });
      } catch (cause) {
        skipped.push(`${label}：${cause instanceof Error ? cause.message : "视频参数无效"}`);
      }
    }
  }
  return { ready, skipped };
}
async function generateSelectedVideos(allEpisodes?: { choice: NodeMediaModel; settings: VideoSettings; concurrency: number }) {
  await flushSceneSave();
  const directory = workspace.project?.directory, current = project.value, episode = selectedEpisode.value, choice = allEpisodes?.choice ?? videoModel.value;
  if (!directory || !current || !episode || !choice || busy.value) return;
  if (shotEditsDirty() || sceneEditsDirty()) { error.value = "请先保存当前分集未保存的修改"; return; }
  const episodes = allEpisodes ? [...current.episodes].sort((a, b) => a.number - b.number) : [episode];
  const seriesPath = activeSeriesPath.value;
  if (allEpisodes) {
    const { settings, concurrency } = allEpisodes;
    const allVideosConfig = { ...getNodeModelIdentity(choice), resolution: settings.resolution || undefined, ratio: settings.ratio || undefined, concurrency };
    if (!sameStoredValue(current.allVideosConfig, allVideosConfig)) {
      await runChange("正在保存全剧视频设置…", async latest => ({ ...latest, allVideosConfig }));
      if (error.value || activeSeriesPath.value !== seriesPath || workspace.project?.directory !== directory) return;
    }
  }
  const { ready: requests, skipped } = planVideoBatch(directory, episodes, choice, allEpisodes ? undefined : new Set(selectedShotIds.value), allEpisodes?.settings);
  const notice = requests.length ? ratioNotice(choice, (allEpisodes?.settings ?? videoSettings.value).ratio) : "";
  if (notice) ElMessage.warning(notice);
  if (!requests.length) {
    const hasPendingTasks = allEpisodes && episodes.some(item => item.shots?.some(shot => shot.videoTask?.state === "pending"));
    if (allEpisodes && !skipped.length && !hasPendingTasks) {
      error.value = "";
      ElMessage.info("所有分集没有待生成的视频");
    } else {
      error.value = skipped.join("；") || (allEpisodes ? "所有分集没有可提交的视频任务" : "请选择可生成的分镜板");
    }
    return;
  }
  busy.value = true; batchRunning.value = true; allVideosRunning.value = !!allEpisodes; batchStop.value = false; batchCancelling.value = false; error.value = "";
  const cancellation = videoBatch = new VideoBatchCancellation(id => ai.cancelMedia(directory, id));
  let completed = 0;
  const errors = [...skipped];
  const serialize = serializeSeriesOperations();
  const write = videoWriter(directory, seriesPath, serialize);
  const episodeRemaining = new Map<string, number>();
  if (allEpisodes) for (const item of requests) {
    episodeRemaining.set(item.episodeId, (episodeRemaining.get(item.episodeId) ?? 0) + 1);
  }
  const stopped = () => batchStop.value;
  async function finishQueuedEpisode(episodeId: string) {
    const remaining = (episodeRemaining.get(episodeId) ?? 1) - 1;
    episodeRemaining.set(episodeId, remaining);
    if (remaining || stopped()) return;
    await serialize(async () => {
      const latest = project.value;
      if (stopped() || !latest || latest.id !== current!.id || activeSeriesPath.value !== seriesPath || workspace.project?.directory !== directory) return;
      const finished = latest.episodes.find(item => item.id === episodeId);
      if (!finished || selectedId.value === episodeId) return;
      await persistRecoverable({ ...latest, currentEpisodeId: episodeId }, directory!, false);
      if (stopped()) return;
      await displayEpisode(directory!, finished, undefined);
      restoreCanvasOnEntry = true;
    });
  }
  const selectedConcurrency = allEpisodes ? allVideoConcurrency : batchConcurrency;
  if (allEpisodes) selectedConcurrency.value = allEpisodes.concurrency;
  let pendingConcurrencySave: Promise<void> | undefined;
  let concurrencySaveError = "";
  function saveAllVideoConcurrency(value: number) {
    return write(latest => latest.allVideosConfig
      ? { ...latest, allVideosConfig: { ...latest.allVideosConfig, concurrency: value } }
      : latest).then(() => { concurrencySaveError = ""; }, cause => {
        concurrencySaveError = cause instanceof Error ? cause.message : "保存全剧并发数失败";
      });
  }
  const concurrency = {
    current: () => Math.max(1, selectedConcurrency.value || 1),
    onChange: (notify: () => void) => watch(selectedConcurrency, value => {
      if (allEpisodes && typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxVideoConcurrency) {
        pendingConcurrencySave = saveAllVideoConcurrency(value);
      }
      notify();
    }, { flush: "sync" }),
  };
  async function worker(item: typeof requests[number], server: NodeMediaModel) {
    const identity = getNodeModelIdentity(server);
    try {
      const failure = await runShotVideo({ ...item, request: { ...item.request, ...identity }, task: newVideoTask({ ...item.task, ...identity }) }, cancellation, write, allEpisodes ? stopped : undefined);
      if (failure) errors.push(`${item.label}（${server.providerLabel}）：${failure}`);
    } catch (cause) {
      errors.push(`${item.label}（${server.providerLabel}）：${cause instanceof Error ? cause.message : "生成未完成"}`);
      if (allEpisodes && (server.providerId === "chenyuComfy" || server.providerId.startsWith("comfyServer"))) throw cause;
    } finally {
      completed++;
      if (!allEpisodes || !stopped()) progress.value = `已处理 ${completed}/${requests.length} 板`;
      if (allEpisodes) {
        try { await finishQueuedEpisode(item.episodeId); }
        catch (cause) { errors.push(`${item.label}：${cause instanceof Error ? cause.message : "切换分集失败"}`); }
      }
    }
  }
  try {
    progress.value = `正在生成 0/${requests.length} 板`;
    const servers = selectComfyServers(choice, videoModels.value, settings.value.mediaProviderConfigs, maxVideoConcurrency);
    const result = await routeComfyBatch(requests, servers, concurrency, worker, stopped);
    if (allEpisodes) {
      allVideosRunning.value = false;
      await pendingConcurrencySave;
      if (concurrencySaveError) errors.push(concurrencySaveError);
      if (stopped()) ElMessage.info(result.unstarted.length
        ? `已停止全剧视频排队，${result.unstarted.length} 板未提交`
        : "已停止全剧视频排队，已提交的任务已处理结束");
    }
    if (!(allEpisodes && stopped()) && result.unstarted.length) errors.push(`${result.unstarted.length} 板未启动，可稍后重试`);
    if (errors.length) error.value = errors.join("；");
    else if (allEpisodes && !stopped()) ElMessage.success("全部剧集视频生成完成");
    else if (!allEpisodes && stopped()) error.value = "已请求取消生成；请检查已启动任务的最终状态。";
  } finally {
    if (cancellation.stopped) {
      try { await cancellation.cancel(); }
      catch (cause) { error.value = cause instanceof Error ? cause.message : "取消任务失败，请检查任务状态"; }
    }
    if (videoBatch === cancellation) videoBatch = undefined;
    allVideosRunning.value = false;
    batchRunning.value = false;
    batchCancelling.value = false;
    busy.value = false;
    progress.value = "";
  }
}
async function reconcileShotTask(episodeId: string, shotId: string, directory: string, resume: boolean) {
  const current = project.value, task = current?.episodes.find(item => item.id === episodeId)?.shots?.find(item => item.id === shotId)?.videoTask;
  if (!current || !task || task.state !== "pending") throw new Error("没有待核查的视频任务");
  const { data } = await axios.post<{ code: number; data: { taskId: string; state?: string; resumable?: boolean; result?: { code: number; message?: string; data?: { path: string; mimeType: string; mediaType: string }[] | null } }[] }>("/api/ai/media/tasks/status", { directory, taskIds: [task.taskId], resume }, { headers: { "x-toonflow-workspace": "1" } });
  const status = data.data?.find(item => item.taskId === task.taskId);
  if (data.code !== 200 || !status) throw new Error("无法确认任务状态，请稍后重试");
  if (status.state === "succeeded" && status.result?.data) await persist(completeVideoTask(current, episodeId, shotId, task.taskId, status.result.data), directory);
  else if (status.state === "failed" || status.state === "cancelled") await persist(setVideoTask(current, episodeId, shotId, { ...task, state: status.state, message: status.result?.message }), directory);
  else throw new Error(status.state === "interrupted" && !status.resumable ? `${status.result?.message ?? "任务无法自动恢复"}；请核对供应商任务，再决定是否放弃。` : "任务仍在处理，请稍后再次检查。");
  refreshShots(episodeId);
}
async function checkShotTask(shotId: string) {
  const directory = workspace.project?.directory, episodeId = selectedId.value;
  if (!directory || !episodeId || busy.value) return;
  busy.value = true; error.value = ""; progress.value = "正在检查视频任务…";
  try { await reconcileShotTask(episodeId, shotId, directory, true); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "检查任务失败"; }
  finally { busy.value = false; progress.value = ""; }
}
async function cancelShotTask(shotId: string) {
  const directory = workspace.project?.directory, episode = selectedEpisode.value, task = episode?.shots?.find(item => item.id === shotId)?.videoTask;
  if (!directory || !episode || !task || task.state !== "pending" || busy.value) return;
  const approved = await ElMessageBox.confirm("将请求取消当前任务。供应商可能已经接单或收费；已成功的结果会优先保留。是否继续？", "放弃视频任务", { type: "warning" }).then(() => true, () => false);
  if (!approved) return;
  busy.value = true; error.value = ""; progress.value = "正在取消视频任务…";
  try { await ai.cancelMedia(directory, task.taskId); await reconcileShotTask(episode.id, shotId, directory, false); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "取消任务失败，请再次检查"; }
  finally { busy.value = false; progress.value = ""; }
}
async function chooseShotVideo(shotId: string, videoId: string) {
  const episode = selectedEpisode.value;
  if (!episode) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  await runChange("正在保存选片…", async current => selectShotVideo(current, episode.id, shotId, videoId));
  if (!error.value) refreshShots(episode.id);
}
async function uploadShotVideo(shotId: string, event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = "";
  const directory = workspace.project?.directory, current = project.value, episode = selectedEpisode.value;
  if (!file || !directory || !current || !episode || busy.value) return;
  if (!/^video\/(mp4|webm|quicktime)$/i.test(file.type) || !file.size || file.size > 100 * 1024 * 1024) { error.value = "请选择不超过 100 MiB 的 MP4、WebM 或 MOV 视频"; return; }
  if (!episode.shotsConfirmed || shotEditsDirty()) { error.value = "请先保存并确认当前分镜"; return; }
  busy.value = true; error.value = ""; progress.value = "正在导入视频候选…";
  let path = "";
  try {
    path = await uploadWorkspaceFile(useWorkspaceFiles(directory), seriesVideoDirectory, file);
    await persist(addShotVideo(current, episode.id, shotId, path, file.type), directory);
    refreshShots(episode.id);
  } catch (cause) { error.value = `${cause instanceof Error ? cause.message : "视频导入失败"}${path ? `；视频文件保留在 ${path}，但尚未关联到分镜` : ""}`; }
  finally { busy.value = false; progress.value = ""; }
}
function isCurrentExport(clipIds: string[]) {
  try { return !!project.value && JSON.stringify(episodeExportInputs(project.value, selectedId.value).map(item => item.videoId)) === JSON.stringify(clipIds); }
  catch { return false; }
}
async function exportEpisode() {
  const directory = workspace.project?.directory, current = project.value, episode = selectedEpisode.value;
  if (!directory || !current || !episode || busy.value) return;
  if (shotEditsDirty()) { error.value = "请先保存当前分镜修改"; return; }
  let clips: ReturnType<typeof episodeExportInputs>;
  try {
    clips = episodeExportInputs(current, episode.id);
    // ACT: 控制一次 FFmpeg 进程的输入数量与资源占用；更长的单集需要分段合成。
    if (clips.length > 128) throw new Error("单次导出最多 128 段，请先分段合成");
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "无法准备成片"; return; }
  const controller = exportController = new AbortController();
  const id = crypto.randomUUID(), folder = seriesVideoDirectory;
  const task: EpisodeExportTask = { id, state: "pending", path: `${folder}/episode${id}.mp4`, clipIds: clips.map(clip => clip.videoId), ratio: exportRatio.value, createdAt: new Date().toISOString() };
  busy.value = true; exporting.value = true; error.value = ""; progress.value = "正在准备导出…";
  let registered = false, generated = false;
  try {
    await ensureSeriesFolders(directory, folder);
    await persist(setEpisodeExportTask(current, episode.id, task), directory);
    registered = true;
    const ffmpeg = await openFfmpeg(controller.signal);
    const probe = (path: string) => new Promise<FfprobeData>((resolve, reject) => ffmpeg(path).ffprobe((cause, result) => cause ? reject(cause) : resolve(result)));
    const media: { duration: number; videoIndex: number; audioIndex?: number }[] = [];
    for (const [index, clip] of clips.entries()) {
      controller.signal.throwIfAborted(); progress.value = `正在检查第 ${index + 1}/${clips.length} 段…`;
      const info = await probe(clip.path);
      const video = info.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
      const audio = info.streams.find(stream => stream.codec_type === "audio");
      const videoDuration = Number(video?.duration), formatDuration = Number(info.format.duration);
      const duration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : formatDuration;
      if (!video || !Number.isInteger(video.index) || !Number.isFinite(duration) || duration <= 0 || audio && !Number.isInteger(audio.index)) throw new Error(`第 ${index + 1} 段没有有效视频或时长`);
      media.push({ duration, videoIndex: video.index, ...(audio ? { audioIndex: audio.index } : {}) });
    }
    const duration = media.reduce((total, item) => total + item.duration, 0), width = task.ratio === "9:16" ? 1080 : 1920, height = task.ratio === "9:16" ? 1920 : 1080;
    const command = ffmpeg();
    clips.forEach(clip => command.input(clip.path));
    const filters = media.flatMap((item, index) => [
      `[${index}:${item.videoIndex}]trim=duration=${item.duration},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${index}]`,
      item.audioIndex !== undefined ? `[${index}:${item.audioIndex}]atrim=duration=${item.duration},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${item.duration}[a${index}]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${item.duration},asetpts=PTS-STARTPTS[a${index}]`,
    ]);
    filters.push(`${media.map((_, index) => `[v${index}][a${index}]`).join("")}concat=n=${media.length}:v=1:a=1[video][audio]`);
    command.complexFilter(filters).output(task.path).videoCodec("libx264").audioCodec("aac").audioBitrate(192).outputOptions("-map", "[video]", "-map", "[audio]", "-preset", "fast", "-crf", "20", "-movflags", "+faststart", "-threads", "4", "-filter_complex_threads", "2").duration(duration).format("mp4");
    progress.value = "正在合成成片…";
    await new Promise<void>((resolve, reject) => {
      command.on("progress", value => { const seconds = value.timemark.split(":").reduce((sum, part) => sum * 60 + Number(part), 0); if (Number.isFinite(seconds)) progress.value = `正在合成成片 ${Math.min(99, Math.round(seconds / duration * 100))}%`; });
      command.on("error", reject).on("end", () => resolve()).run();
    });
    generated = true; controller.signal.throwIfAborted();
    const output = await probe(task.path), actualDuration = Number(output.format.duration);
    if (!Number.isFinite(actualDuration) || Math.abs(actualDuration - duration) > 0.2 || !output.streams.some(stream => stream.codec_type === "video") || !output.streams.some(stream => stream.codec_type === "audio")) throw new Error("成片时长或音视频轨道不符合预期");
    if (!project.value) throw new Error("工作区已关闭，请检查输出文件");
    await persist(completeEpisodeExport(project.value, episode.id, id, actualDuration), directory);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "导出失败";
    if (registered && !controller.signal.aborted && project.value && workspace.project?.directory === directory) {
      const latest = project.value.episodes.find(item => item.id === episode.id)?.exportTask;
      if (latest?.id === id && latest.state === "pending") {
        try { await persist(setEpisodeExportTask(project.value, episode.id, { ...latest, state: "failed", message }), directory); } catch { /* 仍保留待核查记录与输出文件 */ }
      }
    }
    error.value = `${message}${generated || registered ? `；请检查输出 ${task.path}` : ""}`;
  } finally { if (exportController === controller) exportController = undefined; exporting.value = false; busy.value = false; progress.value = ""; }
}
function cancelExport() { progress.value = "正在取消并等待合成停止…"; exportController?.abort(); }
async function dismissExportTask() {
  const episode = selectedEpisode.value, task = episode?.exportTask;
  if (!episode || !task || task.state !== "pending" || busy.value) return;
  const approved = await ElMessageBox.confirm(`请先检查 ${task.path}。标记中断不会删除文件，也不会自动重试。继续吗？`, "确认导出状态", { type: "warning" }).then(() => true, () => false);
  if (!approved) return;
  await runChange("正在更新导出记录…", async current => setEpisodeExportTask(current, episode.id, { ...task, state: "failed", message: "用户核查后标记中断" }));
}
function moveShot(index: number, direction: -1 | 1) {
  const target = index + direction;
  if (target < 0 || target >= shots.value.length) return;
  [shots.value[index], shots.value[target]] = [shots.value[target]!, shots.value[index]!];
}
async function saveShots(confirm: boolean) {
  const id = selectedId.value;
  await runChange("正在保存分镜…", async current => {
    const updated = updateEpisode(current, id, { shots: shots.value });
    return confirm ? updateEpisode(updated, id, { shotsConfirmed: true }) : updated;
  });
  if (!error.value) refreshShots(id);
}
async function addScript() {
  const directory = workspace.project?.directory, current = project.value, previous = snapshot.value;
  if (!directory || !current || !previous || busy.value) return;
  let autoSelectId = "";
  busy.value = true; error.value = "";
  try {
    const updated = importScript(current, sourceName.value, sourceText.value, perEpisode.value ? episodeNumber.value : undefined);
    const revision = await seriesStorage(directory, activeSeriesPath.value).save(updated, previous);
    if (workspace.project?.directory === directory) {
      project.value = updated; snapshot.value = { ...previous, revision }; sourceName.value = ""; sourceText.value = "";
      if (perEpisode.value) {
        const added = updated.episodes.find(episode => episode.number === episodeNumber.value);
        episodeNumber.value++;
        if (added && !selectedId.value) autoSelectId = added.id;
      }
    }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "保存剧本失败"; }
  finally { busy.value = false; }
  if (autoSelectId) await selectEpisode(autoSelectId);
}
</script>

<style scoped>
.sceneProgress { position: fixed; z-index: 2000; right: 20px; bottom: 20px; width: min(380px, calc(100vw - 40px)); max-height: min(400px, 55vh); display: flex; flex-direction: column; overflow: hidden; border: 1px solid #4b4b4e; border-radius: 10px; background: #131416; color: #e4e7ed; box-shadow: 0 8px 30px #0008; }
.sceneProgress header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; background: #242528; border-bottom: 1px solid #404145; font-weight: 600; }
.sceneProgressTitle { display: flex; align-items: center; gap: 8px; }
.sceneProgressTitle i { width: 8px; height: 8px; border-radius: 50%; background: #67c23a; }
.sceneProgressTitle i.running { background: #409eff; }
.sceneProgress header button { border: 0; padding: 0 2px; background: transparent; color: #a8abb2; font-size: 20px; line-height: 1; cursor: pointer; }
.sceneProgressBody { padding: 12px 14px; overflow: auto; line-height: 1.55; }
.sceneProgressBody pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.sceneProgressBody p { margin: 10px 0 0; color: #a8abb2; }
.storyboardCanvasStatus { flex: none; padding: 10px 14px; border-top: 1px solid #404145; color: #d4dae2; overflow-wrap: anywhere; }

.seriesPanel { position: absolute; inset: 0 var(--agentWidth, 0px) 0 0; overflow: auto; padding: 72px 24px 24px; background: var(--el-bg-color); }
.draft.episodeDraft { max-width: none; }
.videoHeading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 14px; margin-bottom: 18px; }
.videoHeading h3 { margin: 0 0 4px; }
.videoHeading span, .videoBatch > span, .videoEmpty { color: var(--el-text-color-secondary); font-size: 13px; }
.videoHeadingActions, .videoEditorActions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.videoHeadingActions .el-button + .el-button, .videoEditorActions .el-button + .el-button, .videoShotActions .el-button + .el-button { margin-left: 0; }
.videoSettings { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 0; }
.videoSettings > label { display: inline-flex; align-items: center; gap: 5px; }
.videoSettings > label { color: var(--el-text-color-secondary); font-size: 13px; white-space: nowrap; }
.videoSettings .el-select { width: 92px; }
.videoSettings > .optimizationModelSelect .el-select { width: 142px; }
.videoSettings > .videoModelSelect .el-select { width: min(180px, 50vw); }
.videoSettings > .ratioSelect .el-select { width: 74px; }
.videoSettings > label > .el-input-number { width: 66px; }
.videoModelHint { margin: 8px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
.videoBatch { margin: 8px 0 20px; gap: 10px; }
.episodeVideoFooter { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.shotReviewActions { margin: 0 0 12px; color: var(--el-text-color-secondary); font-size: 13px; }
.episodeExportFields { display: grid; gap: 12px; }
.episodeExportFields > p { margin: 0; }
.episodeExportFields > label { display: grid; gap: 6px; }
.videoShotList { display: grid; gap: 10px; margin-bottom: 18px; }
.videoShot { min-width: 0; border: 1px solid var(--el-border-color); border-radius: 8px; background: transparent; overflow: hidden; }
.videoShot.selected { border-color: var(--el-color-primary); }
.videoShotRow { display: grid; grid-template-columns: auto minmax(180px, 1fr) auto; align-items: center; gap: 12px; min-height: 60px; padding: 12px 14px; }
.videoShotRow.hasVideo { grid-template-columns: auto minmax(180px, 1fr) auto minmax(150px, 200px); min-height: 110px; }
.videoShotStatus { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.videoShotFailure { max-width: 180px; color: var(--el-color-danger); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.videoShotSummary { min-width: 0; }
.videoShotSummary strong { font-size: 15px; }
.videoShotSummary p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 8px 0 0; color: var(--el-text-color-secondary); font-size: 13px; }
.videoShotActions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.boardVisual { display: grid; gap: 8px; padding: 0 14px 12px; }
.boardCast { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.boardCastItem { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.boardCastItem strong { display: block; font-weight: normal; }
.boardCastItem small { display: block; color: var(--el-text-color-secondary); }
.boardCastItem.blocked, .boardCastItem.blocked small { color: var(--el-color-danger); }
.boardCastImage { margin: 0; }
.boardCastImage :deep(img), .boardCastPlaceholder { width: 34px; height: 34px; object-fit: cover; border-radius: 50%; border: 1px solid var(--el-border-color); }
.boardCastImage.scene :deep(img), .boardCastPlaceholder.scene { width: 48px; border-radius: 6px; }
.boardCastImage.prop :deep(img), .boardCastPlaceholder.prop { border-radius: 6px; }
.boardCastPlaceholder { display: inline-block; background: repeating-linear-gradient(45deg, var(--el-fill-color-light), var(--el-fill-color-light) 4px, var(--el-fill-color-darker) 4px, var(--el-fill-color-darker) 8px); }
.boardCastItem.blocked .boardCastPlaceholder { border-color: var(--el-color-danger); }
.boardTimeline { display: flex; gap: 4px; overflow-x: auto; }
.boardShot { min-width: 120px; padding: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-lighter); font-size: 12px; }
.boardShot.longShot { border-color: var(--el-color-warning-light-5); background: var(--el-color-warning-light-9); }
.boardShot p { margin: 4px 0 0; line-height: 1.5; }
.boardShotHeader { display: flex; justify-content: space-between; }
.boardShotHeader strong { color: var(--el-color-primary); }
.boardShotHeader span { color: var(--el-text-color-secondary); }
.boardShotTags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.boardShotTags span { padding: 0 5px; border-radius: 3px; font-size: 11px; }
.boardShotTags .shotSize { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.boardShotTags .shotMove { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
.boardShotLine { padding-top: 4px; border-top: 1px dashed var(--el-border-color); color: var(--el-text-color-secondary); }
.boardScale { display: flex; gap: 4px; color: var(--el-text-color-placeholder); font-size: 10px; }
.boardScale span { min-width: 120px; }
.boardScale span:last-child { min-width: 0; flex: none; }
.boardUnplaced, .boardHints { margin: 0; font-size: 12px; }
.boardUnplaced { color: var(--el-text-color-secondary); }
.boardHints { color: var(--el-color-warning); }
.storyboardImages { display: grid; gap: 10px; }
.storyboardImagesNotice { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
.storyboardImagesPanels { display: flex; gap: 8px; overflow-x: auto; }
.storyboardImagesPanel { min-width: 150px; font-size: 12px; }
.storyboardImagesPanel p { margin: 4px 0 0; line-height: 1.5; }
.storyboardImagesFrame { display: flex; align-items: center; justify-content: center; height: 260px; margin-bottom: 6px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-lighter); color: var(--el-text-color-placeholder); }
.storyboardImagesZoom { height: 100%; padding: 4px; border: 0; background: transparent; cursor: zoom-in; }
.storyboardImagesPicture { margin: 0; height: 100%; }
.storyboardImagesPicture :deep(img) { max-width: 100%; max-height: 250px; }
.storyboardImagesPanelActions { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
.storyboardZoomPicture { display: flex; max-width: none; margin: 0; }
.rewriteBoard { display: grid; gap: 10px; }
.rewriteBoard label { display: grid; gap: 6px; }
.rewriteCompare { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.rewriteSide { display: grid; gap: 8px; align-content: start; min-width: 0; }
.rewriteSide h4 { margin: 0; }
.rewriteSide pre { max-height: 260px; overflow: auto; white-space: pre-wrap; font-size: 12px; }
.rewriteShots { display: grid; gap: 6px; }
@media (max-width: 700px) { .rewriteCompare { grid-template-columns: 1fr; } }
.storyboardZoomPicture :deep(img) { max-width: 100%; max-height: 75vh; margin: 0 auto; }
.videoStatus { padding: 4px 8px; border-radius: 4px; color: var(--el-color-primary); background: var(--el-color-primary-light-9); font-size: 12px; white-space: nowrap; }
.videoStatus.success { color: var(--el-color-success); background: var(--el-color-success-light-9); }
.videoStatus.warning { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
.videoStatus.danger { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.videoShotPreview { min-width: 0; color: var(--el-text-color-secondary); font-size: 12px; text-align: center; }
.videoShotPreview :deep(.videoPreview) { display: flex; width: 100%; padding: 0; }
.videoShotPreview :deep(video) { width: 100%; max-height: 126px; aspect-ratio: 16 / 9; object-fit: contain; border-radius: 5px; }
.videoShotPreview :deep(a) { text-align: right; }
.videoShotEditor { display: grid; gap: 12px; padding: 18px; border-top: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-blank); }
.videoShotEditorHeader { display: flex; align-items: center; justify-content: space-between; }
.videoShotEditor > label { display: grid; gap: 6px; color: var(--el-text-color-regular); font-size: 13px; }
.videoShotEditor p { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; }
.videoCandidates { display: flex; flex-wrap: wrap; gap: 8px; }
.videoPromptDrawer :deep(.el-drawer__body) > p { margin: 0 0 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.promptDrawerActions { margin-top: 12px; }
.videoBatch :deep(.el-button span), .videoSettings :deep(.el-button span), .videoShotActions :deep(.el-button span), .promptDrawerActions :deep(.el-button span) { display: inline-flex; align-items: center; gap: 4px; }
@media (max-width: 1100px) { .videoShotRow.hasVideo { grid-template-columns: auto minmax(0, 1fr) minmax(130px, 180px); } .videoShotActions { grid-column: 2; grid-row: 2; } .videoShotPreview { grid-column: 3; grid-row: 1 / 3; } }
@media (max-width: 700px) { .videoShotRow, .videoShotRow.hasVideo { grid-template-columns: auto minmax(0, 1fr); } .videoShotPreview { grid-column: 2; grid-row: auto; width: min(220px, 100%); } .videoShotActions { grid-column: 2; grid-row: auto; } }
.outlineWorkspace { width: 100%; }
.outlineToolbar, .outlineFooter { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.outlineToolbar { margin: 8px 0 20px; }
.outlineModel { width: 220px; max-width: 100%; }
.outlineHint { margin-left: auto; color: var(--el-text-color-secondary); font-size: 13px; }
.sceneLayout { display: grid; grid-template-columns: minmax(200px, 23%) minmax(0, 1fr); gap: 22px; align-items: start; }
.sceneListColumn h4 { margin: 0 0 12px; }
.sceneListColumn h4 span { margin-left: 8px; color: var(--el-text-color-secondary); font-size: 12px; font-weight: normal; }
.sceneList { display: flex; flex-direction: column; gap: 8px; max-height: 62vh; overflow-y: auto; }
.sceneList button { display: grid; gap: 6px; width: 100%; text-align: left; padding: 14px; border: 1px solid var(--el-border-color); border-radius: 6px; color: var(--el-text-color-primary); background: transparent; cursor: pointer; }
.sceneList button span { color: var(--el-text-color-secondary); font-size: 12px; }
.sceneList button.active { border-color: var(--el-color-primary); background: var(--el-fill-color-light); }
.sceneEditor { display: grid; gap: 16px; min-width: 0; }
.sceneEditor label { display: grid; gap: 6px; min-width: 0; color: var(--el-text-color-regular); }
.sceneFields { display: grid; grid-template-columns: 1fr 1fr auto; gap: 12px; align-items: end; }
.sceneFields .el-select { width: 100%; }

.outlineFooter { margin-top: 18px; padding: 14px 0; border-top: 1px solid var(--el-border-color); color: var(--el-text-color-secondary); font-size: 13px; }
.outlineFooter > div { display: flex; flex-wrap: wrap; gap: 8px; }
.outlineFooter .el-button + .el-button { margin-left: 0; }
.outlineEmpty { color: var(--el-text-color-secondary); padding: 24px 0; }
.outlineEditorEmpty { display: grid; place-items: center; min-height: 240px; color: var(--el-text-color-secondary); }
@media (max-width: 760px) { .sceneLayout, .sceneFields { grid-template-columns: 1fr; } .sceneList { max-height: 220px; } .outlineHint { margin-left: 0; } }
.assetWorkspace { width: 100%; padding: 16px 0; }
.assetToolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.assetCounts, .assetEpisode, .assetFooter { color: var(--el-text-color-secondary); font-size: 13px; }
.assetModels { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-left: auto; }
.assetModels > label { display: flex; align-items: center; gap: 8px; }
.assetModels .el-select { width: 130px; }
.assetModels > .el-select:first-child { width: 210px; }
.assetModels .el-input-number { width: 78px; }
.assetDetailModels { margin-left: 0; }
.assetModels .el-button + .el-button, .assetCardActions .el-button + .el-button { margin-left: 0; }
.assetVersions summary { cursor: pointer; color: var(--el-color-primary); }
.assetEmpty { color: var(--el-text-color-secondary); padding: 24px 0; }
.assetGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(270px, 100%), 1fr)); gap: 16px; }
.assetCard { min-width: 0; border: 1px solid var(--el-border-color); border-radius: 8px; overflow: hidden; background: var(--el-bg-color); }
.assetCover { position: relative; display: flex; align-items: center; justify-content: center; height: 200px; background: var(--el-fill-color-light); overflow: hidden; }
.assetCover :deep(.assetImage) { display: block; width: 100%; height: 100%; max-width: none; margin: 0; }
.assetCover :deep(.assetImage img) { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; }
.assetPlaceholder { padding: 12px; color: var(--el-text-color-secondary); text-align: center; }
.assetCoverProgress {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgb(15 18 22 / 68%);
  color: #f2f7ff;
  font-weight: 500;
  pointer-events: none;
}
.assetCoverProgress .el-icon { color: var(--el-color-primary-light-3); font-size: 20px; }
.assetBadge { position: absolute; top: 8px; right: 8px; padding: 4px 8px; border-radius: 4px; color: var(--el-color-success); background: var(--el-bg-color-overlay); font-size: 12px; }
.assetCardBody { display: grid; gap: 10px; padding: 12px; }
.assetCoverTrigger { position: absolute; inset: 0; width: 100%; padding: 0; border: 0; background: transparent; cursor: pointer; }
.assetCoverTrigger:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -3px; }
.assetCardFooter, .assetCardActions { display: flex; align-items: center; gap: 4px; }
.assetCardFooter { justify-content: space-between; gap: 8px; }
.assetCardActions { flex-shrink: 0; }
.assetCardActions .el-button, .assetIconUpload { width: 30px; height: 30px; padding: 0; }
.assetIconUpload { position: relative; display: inline-grid; place-items: center; color: var(--el-text-color-regular); border-radius: var(--el-border-radius-base); }
.assetIconUpload:hover, .assetIconUpload:focus-within { background: var(--el-fill-color); }
.assetIconUpload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.assetIconUpload.disabled { opacity: 0.45; }
.assetDetail { display: grid; gap: 12px; }
.assetDetail > label { display: grid; gap: 5px; color: var(--el-text-color-regular); font-size: 13px; }
.assetAdditionalDetails { padding-top: 10px; }
.assetActions, .assetFooter { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.assetActions .el-button + .el-button { margin-left: 0; }
.assetUpload { color: var(--el-color-primary); cursor: pointer; font-size: 13px; }
.assetUpload input { display: block; max-width: 180px; font-size: 12px; }
.derivativeItem { display: grid; gap: 8px; padding: 10px 0; border-top: 1px solid var(--el-border-color); }
.assetVersionList { display: flex; flex-wrap: wrap; gap: 6px; }
.assetFooter { justify-content: space-between; padding: 20px 0; }
@media (max-width: 760px) { .assetModels { margin-left: 0; } }
.batchToolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 16px 0; }
.seriesHeader { display: flex; align-items: center; gap: 20px; margin-bottom: 16px; }
.seriesSteps { display: flex; gap: 4px; border-bottom: 1px solid var(--el-border-color); margin-bottom: 20px; }
.seriesSteps button { flex: 1; padding: 14px 8px; color: var(--el-text-color-secondary); background: transparent; border: 0; border-bottom: 3px solid transparent; cursor: pointer; }
.seriesSteps button.active { color: var(--el-color-primary); border-bottom-color: var(--el-color-primary); background: var(--el-fill-color-light); }
.seriesEmpty {
  display: grid;
  place-items: center;
  min-height: calc(100dvh - 104px);
}
.draft { max-width: 800px; padding: 16px 0; }
.draftItem { display: grid; gap: 8px; padding: 12px 0; }
.episodeLink { color: var(--el-color-primary); border: 0; background: none; cursor: pointer; }
.sourceText { max-width: 800px; max-height: 320px; white-space: pre-wrap; overflow: auto; }

/* 剧集工作台：延续参考界面的深色工作区和蓝色操作层级。 */
.seriesPanel {
  --el-color-primary: #409eff;
  --el-color-primary-light-3: #79bbff;
  --el-color-primary-light-5: #a0cfff;
  --el-color-primary-light-7: #315274;
  --el-color-primary-light-8: #223b54;
  --el-color-primary-light-9: #182a3a;
  --el-bg-color: #111315;
  --el-bg-color-page: #111315;
  --el-bg-color-overlay: #1b1d20;
  --el-fill-color-blank: #141619;
  --el-fill-color: #24272b;
  --el-fill-color-light: #1b2731;
  --el-fill-color-lighter: #212428;
  --el-text-color-primary: #e3e8ef;
  --el-text-color-regular: #c8d0da;
  --el-text-color-secondary: #929ca8;
  --el-border-color: #393e44;
  --el-border-color-light: #33383e;
  --el-border-color-lighter: #2a2e33;
  color: var(--el-text-color-primary);
  padding: 72px 32px 32px;
  background: #111315;
}
.seriesTitle { display: flex; align-items: end; justify-content: space-between; gap: 16px; margin: 0 0 22px; }
.seriesTitle h2 { margin: 3px 0 0; font-size: 23px; letter-spacing: .04em; }
.seriesTitle span { color: #6d8092; font-size: 10px; letter-spacing: .19em; font-weight: 700; }
.seriesTitle p { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; }
.seriesHeader { display: flex; align-items: center; gap: 22px; min-height: 62px; margin: 0 -32px; padding: 0 32px 18px; border-bottom: 1px solid #2a2e33; }
.seriesHeader > .projectSelect { width: min(280px, 30vw); min-width: 150px; }
.projectIdentity { display: grid; gap: 5px; min-width: 180px; }
.projectIdentity span, .episodeSelector { color: var(--el-text-color-secondary); font-size: 12px; }
.projectIdentity strong { max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; }
.headerDivider { width: 1px; height: 34px; background: #393e44; }
.episodeSelector { display: flex; align-items: center; gap: 10px; }
.episodeSelector .el-select { width: 220px; }
.syncButton { margin-left: auto; }
.seriesSteps { gap: 0; margin: 0 -32px 26px; padding: 14px 24px 0; border-bottom: 1px solid #30343a; }
.seriesSteps button { position: relative; display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 68px; margin: 0 4px; padding: 12px; border: 0; border-radius: 8px 8px 0 0; text-align: left; }
.seriesSteps button::after { position: absolute; right: 8%; bottom: 0; left: 8%; height: 3px; border-radius: 3px 3px 0 0; background: transparent; content: ""; }
.seriesSteps button:hover { background: #1a2026; }
.seriesSteps button.active { background: #192833; color: #409eff; }
.seriesSteps button.active::after { background: #409eff; }
.stepNumber { display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid #58616b; border-radius: 50%; font-size: 14px; }
.seriesSteps button.completed { color: #64c43b; }
.seriesSteps button.completed .stepNumber { color: #fff; border-color: #64c43b; background: #64c43b; }
.active .stepNumber { border-color: #409eff; color: #fff; background: #409eff; }
.stepText { display: grid; gap: 3px; }
.stepText strong { font-size: 15px; }
.stepText small { font-size: 12px; font-weight: 400; }
.scriptWorkspace { max-width: 1050px; }
.scriptWorkspace > p { color: var(--el-text-color-secondary); }
.scriptWorkspace > .el-input, .scriptWorkspace > .el-textarea { display: block; width: 100%; margin: 12px 0; }
.episodeDraft { padding-top: 4px; }
.outlineToolbar { padding: 4px 0; }
.sceneList button { min-height: 92px; border-radius: 7px; background: #151719; }
.sceneList button.active { background: #192833; }
.sceneEditor { padding: 2px 0; }
.assetWorkspace { padding-top: 0; }
.assetToolbar { gap: 14px; padding: 6px 0 18px; }
.assetModels { gap: 10px; }
.assetCounts { white-space: nowrap; }
.assetGrid { grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); gap: 18px; align-items: start; }
.assetCard { border-color: #373c42; border-radius: 9px; background: #151719; }
.assetCard:hover { border-color: #5b748d; }
.assetCover { height: auto; aspect-ratio: 16 / 9; background: #202428; }
.assetCover :deep(.assetImage img) { object-fit: cover; }
.assetBadge { top: 10px; right: 10px; padding: 5px 8px; border: 1px solid #376b2c; color: #76d355; background: #14200f; }
.assetCardBody { gap: 10px; padding: 14px; }
.assetBadge.assetReuse { left: 10px; right: auto; color: var(--el-text-color-primary); border-color: var(--el-border-color); background: var(--el-bg-color-overlay); }
.assetBadge.assetDerivativePending { left: 10px; right: auto; top: auto; bottom: 10px; color: var(--el-color-warning); border-color: var(--el-color-warning-dark-2); background: var(--el-bg-color-overlay); }
.assetActions { padding-top: 4px; }
.assetUpload input { max-width: 160px; }
.assetFooter { justify-content: flex-start; gap: 12px; margin-top: 18px; padding: 20px 0; border-top: 1px solid #30343a; }
.assetFooter > span { flex: 0 1 auto; }
.videoHeading { margin-bottom: 8px; }
.videoShot { border-color: #373c42; background: #151719; }
.videoShot.selected { background: #151b20; }
.videoShotRow { min-height: 120px; padding: 18px; }
.videoShotEditor { background: #191c20; }
.seriesPanel :deep(.el-input__wrapper), .seriesPanel :deep(.el-select__wrapper), .seriesPanel :deep(.el-textarea__inner) { background: #141619; }
.seriesPanel :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 760px) {
  .seriesPanel { padding-right: 16px; padding-left: 16px; }
  .seriesHeader { margin-right: -16px; margin-left: -16px; padding-right: 16px; padding-left: 16px; flex-wrap: wrap; gap: 12px; }
  .projectIdentity { min-width: 0; }
  .headerDivider { display: none; }
  .syncButton { margin-left: 0; }
  .seriesSteps { margin-right: -16px; margin-left: -16px; padding-right: 8px; padding-left: 8px; }
  .seriesSteps button { gap: 6px; padding: 9px 3px; }
  .stepNumber { width: 25px; height: 25px; flex-shrink: 0; }
  .stepText strong { font-size: 12px; }
  .stepText small { font-size: 10px; }
  .seriesTitle p { display: none; }
}


.allVideosFields { display: grid; gap: 14px; }
.allVideosFields p { margin: 0; color: var(--el-text-color-secondary); }
.allVideosFields label { display: grid; grid-template-columns: 76px minmax(0, 1fr); align-items: center; gap: 10px; }

.scriptWorkspace { max-width: none; }
.scriptModeBar, .episodeSectionHeader, .episodeCardHead { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; }
.scriptModeBar span, .scriptHint, .scriptUpload p, .scriptMeta { color: var(--el-text-color-secondary); }
.scriptSection, .episodeSection { margin-top: 24px; }
.scriptSection h3, .episodeSection h3 { margin: 0 0 16px; }
.scriptMeta { display: flex; align-items: center; gap: 18px; margin-bottom: 10px; }
.scriptUpload { padding: 24px; border: 1px dashed var(--el-border-color); border-radius: 8px; }
.scriptFileInput { display: none; }
.scriptConfirm { margin-top: 22px; }
.episodeSectionHeader { justify-content: space-between; }
.episodeCard { display: grid; gap: 10px; margin-top: 12px; padding: 14px; border: 1px solid var(--el-border-color); border-radius: 8px; }
.episodeCardHead .el-input { flex: 1; min-width: 180px; }
</style>
