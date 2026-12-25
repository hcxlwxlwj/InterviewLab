# 报告与单题重练

`interview-policy-v3` 准备快照启用 `question-evidence-v3`，分析提示版本为 `text-review-v17`，响应协议版本为 `text-review-v3`。本模块复用原有任务、鉴权、版本和 JSONB 存储，无新增数据库迁移，不清空已有报告。旧 `question-six-v1` 和 HR 的 `question-observed-v2` 快照保持原读取兼容，不自动改分，不与新版本混合比较。

## 本地评价和题库依据

复盘使用本场冻结的岗位题库。只有主问题的 knowledge_question_id 命中时才给出该题版本和观察点。页面与导出再次核对回答 ID、版本及题目 ID。观察点用于自查，不能根据关键词命中次数推断掌握程度。没有简历、存在有证据的评分和缺口、没有后续作答且题库精确匹配时，练习任务可以组合原重练目标与自查要点，最多两条。存在追问时避免使用可能已经补充过的缺口。

新版独立文字技术题可使用 [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html) 的第 4.2 和 15 节。规则覆盖 HTTP、HTTPS 默认端口及 22 个英文状态名称对应的数字。只处理完整匹配的问句和单一数字回答，准确命中给专业基础 100 分，明确错误给 0 分。只有明确说不会且题干完整命中冻结题库或上述事实规则时，才在本地给该技术题专业基础 0 分。依据由服务端写入 local_basis，评分证据仍为候选人原文。语音、复合问题、解释型回答和追问沿用语义评价。全部为本地评分时，直接复用已校验的评价生成总结和建议。

新增标准应保存来源、章节、适用条件、答案集合及边界反例。开放题需要经领域审核的考点和等价表达，实际发布前应在人工标注集上验证误判率。当前规则不依赖向量库或实时抓取。接入新知识版本前应保留已完成报告的冻结版本。

## 评分与计算

每道主问题及其追问构成一个评分单元。逐回合分析保留亮点、缺口和原文；每个回合综合同题此前回答，最后一个已作答回合的分析作为本题得分依据。最后回合失败时不回退到前一回合冒充完整评分。后续问候不能作为新证据，也不抹掉同题此前的真实回答。

六维为专业基础、项目理解、逻辑思维、表达沟通、岗位匹配、综合素质，固定权重 25/25/25/15/5/5。专业、业务、综合面保持整场六维规划覆盖目标，每道题只评价实际考察且有回答证据的维度。逐题六维观察状态保留审计记录，单题只对其实际内容计分；整场展示规则单独汇总。缺少证据的维度不参与新报告的总分计算。

模型在同一次逐题调用中先按实际问句确定 `question_scope`，再判断每个回答的资格、关联性、充分程度和是否已到表达上限。封闭事实题正确简答可以充分，不要求回答未问到的原理、推导或边界，也不因此额外评逻辑或沟通。到岗、地点、薪资及流程题只记录条件，不产生能力评分或优缺点。判断依据是业务语义，不依赖字数或关键词；`O(1)` 可以是有效回答，知识题明确表示不知道可以只形成对应知识不足的观察，不能推断全维能力、态度或人格。

评分模型不接收简历。候选人证据目录仅包含本题组实际回答的连续原文，题目、面试官话、简历及专业参考不进入目录。服务端恢复证据对应的 turn/revision，验证原文、回答资格、题意允许的维度及观察状态；逐题数字（含0）必须有可评价的候选人证据。问候、澄清、流程沟通和拒答不计分。仅单维度文字主问题明确离题时可按规则给该维度 0 分，语音转写不适用此例外。

新执行同时记录 `knowledge_evidence`，区分实际知识展示、仅自述熟练度、未出现知识内容和含义不清。专业数字只接受实际知识展示或知识题明确不会；项目陈述中的具体机制、方法和推理也属于知识展示，未经外部核验不等于空泛自述。标准自我介绍只观察介绍本身的表达沟通，其他五维在全介绍题组的响应 schema 中固定为 null；不传六维深度锚点、完整岗位要求及专业参考，不把未要求的技术、完整项目复盘或量化结果当介绍缺口。后续明确考察项目、动机等的问题用实际阶段与问句单独评价。开放解释、经历、决策和反思可同时体现实际推理组织及沟通，不要求问句直接点名这两种能力；闭合事实简答不因此扩维。语音输入明确标为转写，缺少音频质量证据时不能断言杂音、口音、流利度或紧张，更不能据此评价专业性、态度与素质。等待、网络和催促等元对话不作为能力优缺点或扣分依据；只分析清楚可辨的回答内容，保留原文供复核。

单题按实际评分维度的权重归一化，整场每维对实际考察它的主问题等权平均。新整场标准 `whole-interview-observed-v2` 将各维均分乘以对应权重后求和，再除以实际计分维度的权重之和。明确的 0 分参与计算，无可评维度时不生成分数。追问不增加权重，保留精度至最终展示再四舍五入。旧 `whole-interview-six-v1` 沿用缺维补零的历史算法。

只有一个已评分主题且其他主题没有实质分析结果时，总结直接复用该题最终累计评分、已有优缺点与原重练目标，不创建额外总结模型任务。范围说明明确只完成一个主题，行动计划留空；没有优缺点时，总体印象只能逐字复用已有维度评价，不能凭同一引用另造结论。一个维度仅有一道题贡献时保留该题原评价，不改写为平均分描述。多主题正常调用模型综合；有界重试后仍遇到临时供应商故障或无效总结时，直接整理通过校验的逐题优缺点、原证据和程序汇总分数，并明确注明未生成新的跨题评价，不再要求用户手动点击重试。没有有效逐题结果、回答版本不符、取消、鉴权或配置错误仍明确失败，不补默认分。单题重练仍不生成整场总结，纯问候无能力总结。只有标点的已保存回复也保留原文锚点供非作答判断，不因分句结果为空而阻塞报告。

早期分析按完整回答启动：每题只提交一次；文字提交、语音持续静音确认或手动提交后，将该题完整回答排入独立分析队列，与下一问生成并行。原始ASR分句、短暂停顿后的继续讲话都先在未提交草稿中合并，不逐片段提交或评分，正式提交后不再追加。相同幂等请求和输入只对应一份分析；结束时保留本场已完成的逐题结果，补齐未完成项并生成整场汇总。历史多revision记录仍按原版本核对，不改写或套用其他面试的结果。面试Agent不等待评分继续提问。 语音开场不足 15 个有效字符时，自动提交前至少等待 6 秒，手动提交不受影响。

整场总结读取本场问答摘录、已校验的逐题发现和岗位要求。一个维度有多个独立题组贡献时，程序选取该维有引用的最高和最低表现各一组，同分时取前后两个题组。模型依据这两组原话解释表现的一致性或差异，维度得分仍按全部有效题组等权计算。面试官可在面试中读取已完成的维度观察与追问线索。

逐题分析优先选用冻结题目 ID 对应的观察点，未匹配时才按同主题提供模型背景。独立主问题的纯中文标点回应和自我介绍阶段的常见纯问候由程序识别，仍走结构和证据校验。追问、简短技术回答和混合文本不走该快捷路径。

评分返回后，程序可剔除不受回答资格、题目范围或知识证据支持的维度。首次仍有有效数字评分时直接校验剩余结果；全部数字均无依据时保留原校验和重试。无效引用编号、回答版本和题组归属继续严格校验。终态异常通过 analysis_failures 提供公开原因分类，已作答主问题通过 review_guides 附带按冻结题目 ID 获取的最多四个复习要点，不能用作用户回答证据。界面不再补暂估分。

通过校验但没有维度分的回答，若能核对当前版本原文、题目范围和回答状态，可给一个主要维度部分分并再次校验。明确不会的适用知识题为 0 分，未展示所问内容为 15 分，部分相关为 25 分，相关但细节不足为 35 分，有亮点证据时为 45 分。单纯自述熟练度不支持专业评分。规则依据写入 local_basis，服务故障不触发部分评分。

复核时若模型把回答判为离题，却同时给出能力分，服务端采用该回答的离题判断，剔除依赖它的分数及当前回合优缺点。若模型认为只提到熟练度，却给出专业分，只移除缺少知识展示依据的分数。其他题组、有效维度、证据编号和原文继续逐项校验。

## 重练与建议

单题重练沿用冻结快照、原主问题及追问要求，只生成本题评分和建议，不入队整场总结、不改原报告及原回答。重练仅按本题实际维度计分，不要求本题覆盖整场六维；报告头部与重练历史采用本题加权分。报告 GET 附带本人历次完成重练的评分记录，包括首次分数、评分版本和时间；不同版本不参与差值或折线比较。删除重练后相应记录消失。旧 `latest`、`rubric` 请求范围及页面升级入口已删除。

`reports.advice.v1` 为独立建议任务，稳定评分集合形成后与总结同时入队，不等待总结完成；全部是非作答回应时不编造练习建议。两任务共享同一已校验评价摘要，各自保持幂等、报告版本和输入摘要发布校验，先完成建议也不会丢失后续总结。建议任务可读取本场冻结简历，将已有项目/技能用于安排具体练习和验收方式；评分与总结调用不接收简历。建议响应只允许 next_steps，不允许返回分数。建议有界重试后仍遇到临时故障或无效输出时，直接复用已有缺口对应的真实重练目标，标明来源，不增加新任务事实或改分；没有缺口则不凑建议。取消、鉴权、配置故障继续明确失败，不回滚评分；GET 反映 pending/ready/failed。旧模板和辅助指标仅供历史数据读取，不再生成。

## HTTP 与共享合同

沿用同源 Cookie 身份、资源归属、Origin 和 Idempotency-Key。

- GET `/api/v1/interviews/:id/report`：只读，无自动重生成。
- POST 同路径：`{version, scope?: "missing" | "summary" | "advice"}`，分别重试缺失分析、整场总结或练习建议。`advice` 仅递增报告版本并重排建议任务，复用成功评分与总结；沿用幂等键，不重复排队尚在执行或已成功的建议。重练不生成整场总结。
- 新可选字段：evaluation.response_assessment/response_assessments/feedback_observations；其中各 response_assessments 保存对应问题的 question_scope 及回答版本。report.feedback_observations 用于内部六维审计；数值继续使用 feedback_assessments/question_scores/question_scoring_version，重练使用 practice_history，建议使用 advice_task_id/advice_status/next_steps。
- 保留历史报告字段，缺少新评分的历史记录不补造分数、不混合比较。新记录存于原 JSONB，无表结构迁移。

新任务处理器注册于 reports.handlers，运行组合自动注入 worker。API 与 worker 必须使用同一代码版本并重启。

结束面试后，前端进入全屏分析过渡，按逐题分析、总结、建议的真实任务状态展示进度；所有已安排阶段完成即进入报告，从整场提交成功起最多等待 30 秒。到时展示问答和当前已校验结果，继续轮询逐题、总结和建议的独立状态；失败区域可重试。总结任务单次模型调用默认最多 45 秒，页面跳转后仍继续执行。零回答、无需整场总结的重练及尚未生成的历史报告有明确终态，不用空栏目表示分析进度。

## 验证

`npm run check`、`npm run build:backend`、前端构建；数据库回归只使用独立 `interviewlab_test*` 数据库。重点验证问候不评分、事实简答不越界扣分、明确不会仅对应知识不足、零分/非零原文证据、行政条件不评分、整场六维真实聚合、单题重练例外、同题追问合并、固定权重与精度、迟到版本、建议失败隔离、身份和删除。

## 模型延迟修复

逐题仍只调用一次模型，同时生成回答资格、题意范围和简短优缺点。六个评分位置仅输出 `null` 或 `[分数,短理由,证据编号]`；空维不生成理由，服务端根据实际题意范围与评分恢复六维观察状态。回答解释与题意期望各限一句，非作答的优缺点、参考与练习目标不重复生成文字。ID、revision、维度键和完整引用由服务端恢复并校验。此紧凑合同同时支持 `json_object` 与 `json_schema`，不依赖切换输出模式。原文只传一次，动态题可使用提问时冻结、来源校验通过的专业参考；参考独立于回答证据，不能视为所有题的必答清单。报告调用设置 `thinking=disabled`，1400 tokens 是输出硬上限，提示要求仅输出必要短句；不提高全局超时，取消与有限重试继续生效，不增加第二轮资格判定或无限修复。

## 语音、视频报告对接

以下为报告负责人可直接使用的对接说明。当前已接入回答内容与声音统计；视频截图分析已接入浏览器授权采样，报告展示基于实际采样的改进建议。所有示例均为合成数据，供开发和展示使用。

### 输入和已有接口

| 分析部分 | 原始输入 | 当前状态 | 报告读取入口 |
| --- | --- | --- | --- |
| 回答内容 | 文字回答或经确认的语音转写，带 turn_id/revision | 已实现，语音和视频面试都参与 | GET /api/v1/interviews/{id}/report |
| 视频画面 | 授权后的 JPEG 截图、turn_id、captured_at | 已实现授权后摄像头低频采样；反馈卡片已接入 | GET /api/v1/interviews/{id}/video-analysis |
| 声音表现 | 现有 PCM 数据流的能量、样本数和已确认转写字符数 | 已实现，语音和视频共用采集链；报告页面和导出已接入 | GET /api/v1/interviews/{id}/voice-analysis；内容报告的 voice_analysis |

接口输出都是 JSON，但各分析任务需要对应的数据输入。视频模型通过 POST /api/v1/interviews/{id}/video-analysis/frames 接收 image_base64；报告页面直接读取保存好的观察结果。真实输入及限制见[视频截图分析接口](../../../../../docs/software/video-analysis.md)。

语音转写可以支持回答结构、内容重复和文字层面的表达建议。语速要结合有效说话时长及计数口径，停顿要结合 VAD 或词级时间戳，音量要结合实际音频统计。缺少这些输入时展示“声音表现尚未采集”，指标为 null。面试官 TTS 的 playback.played_ms 表示播报时长，不能用来计算用户语速。

### 页面组合和职责

采集负责人负责麦克风/摄像头授权、转写、截图、上传和题目关联。分析负责人负责模型调用、状态和结果存储。报告负责人消费结果，在同一份报告中展示“回答内容”“语音表达”“视频画面”三个区域。

语音面试展示回答内容和语音表达。视频面试同时展示这三个区域。视频页发生切回文字时，按每个回合的 input_mode 和实际采集结果说明覆盖范围。

报告先按 interview_id 查询 Interview，再并行读取内容报告和画面报告。当前 InterviewReport.analysis_metadata.input_mode 是历史文本分析协议字段，不能用来判断用户选择了语音还是视频；交互方式取 Interview.configuration.interaction_mode，单回合输入取 Interview.turns[].input_mode。

前端沿用 lib/api/http.ts，下面是报告组件内的调用示意。

```typescript
import type { InterviewReport, VideoAnalysisReport } from '@interviewlab/core';
import { apiRequest } from '../../lib/api/http';

const results = await Promise.allSettled([
  apiRequest<InterviewReport>(`/interviews/${id}/report`, { signal }),
  apiRequest<VideoAnalysisReport>(`/interviews/${id}/video-analysis`, { signal }),
]);
```

两个结果分别处理 loading、错误和重试，视觉失败时已成功的回答报告仍可展示。授权和会话错误沿用现有公共客户端处理。报告负责人无需接收模型 API Key，也无需把截图再提交给内容评分模型。

### 状态与关联规则

- 内容报告使用 status、analysis_progress、summary_status、advice_status 判断各阶段进度。
- 视频报告的 finalized 只说明面试已结束。coverage.pending 大于0时展示“视频分析补充中”，定时刷新；pending 为0后终止刷新。页面离开或账号变化时取消请求。
- samples 为空时，展示“本场未采集画面”。available=false 表示当前模型配置不可用，历史已成功结果仍可以读取。failed 大于0时说明未分析的采样数，保留已有结果。
- 进行中的视频 observation 为 null、findings 为空，属于服务端有意隐藏面后反馈。查询失败与未采集使用不同提示。
- 内容证据按 turn_id 加 revision 关联。截图按 samples[].turn_id 对应题目，findings[].sample_ids 对应采样。相对时间由 captured_at 减 Interview.started_at 得到。
- 视觉比例的分母是相应的采样张数。例句使用“2张采样图中有1张较暗”，不能按低频截图换算整场持续分钟数。图片不保存，报告只能呈现观察和时间点。
- 内容评分沿用原评分合同，声音和画面以观察与练习建议单独呈现。尚未采集、无法判断、任务失败都不填充默认分数。

### 声音表现已实现合同

语音和视频面试共用现有麦克风 PCM 链。服务端在原有 RMS 循环中统计，不增加模型调用，不保存音频；每5秒异步保存累计快照，提交回答和断开连接时补写。写入与下一题生成独立进行，不等待统计落库。快照存于 interview_events 的 voice_observation，capture_id 加递增 sequence 去重，重放旧快照不会重复累计。无新表、无需声音专属迁移。

浏览器通过现有 WebSocket 的 capture_state 通知静音和播放状态。面试官播报、静音、主动思考时的静默及超过1秒的传输断档不计入片段内停顿；思考时实际继续说话仍统计。能量阈值 RMS>0.018 判为发声，属于估算，背景噪声可能影响结果。断档计入采集不完整。

GET /api/v1/interviews/{id}/voice-analysis 使用当前登录身份校验归属，无公共统计上传入口。进行中返回 status=collecting、metrics=null、turns=[]，避免边面试边反馈。结束后按已接受的 voice 回答聚合；补充回答的多段统计合并，转写字符数不匹配或快照未最终确认时标记 partial。旧面试没有统计时返回 not_collected，不补造数字。内容报告的可选 voice_analysis 使用同一 DTO；页面已展示整场和逐题指标，导出包含整场指标。

metrics 包含 captured_duration_ms、speaking_duration_ms、answer_duration_ms、pause_duration_ms、pause_count、observed_text_chars、speech_rate_chars_per_minute、mean_volume_dbfs、clipping_ratio。语速以 Unicode 字母/数字字符数除以有效片段时长（包括片段内部短停顿），标点和空白不计；片段开头等待和末尾静默不计入分母。停顿次数与总长仅统计发声之间至少800ms的静音。音量是发声期间加权 RMS 的 dBFS，受设备、自动增益和降噪影响，不能作为物理分贝或跨设备优劣评分。

coverage 说明 voice_answer_turns、observed_turns、partial_turns；turns 按 turn_id 和当前 answer_revision 关联。pending 只为结束后10秒内尚未落库的末尾快照留刷新窗口，不阻塞已完成的文字报告。部分采集仅展示已观察的数值，不外推整场，也不据此推断性格、情绪或能力分数。

### 合成分析实例

问题为“你如何定位并改善页面加载慢的问题？”，语音转写为“我先统计接口耗时，发现同一数据被重复请求，于是合并请求。目前还没有记录优化前后的页面加载时间。”

报告页面可以按下面的形式展示。

| 区域 | 示例内容 | 依据 |
| --- | --- | --- |
| 回答内容 | 亮点是说明了排查、发现和处理过程；建议补充优化前后的加载时间对比 | 上述回答原文及对应 revision |
| 语音表达 | 转写文字的叙述顺序清楚；声音表现尚未采集，语速、停顿、音量暂缺 | 内容建议依据转写，声音指标为空 |
| 视频画面 | 2张采样图中，1张画面可用且头部朝下，1张较暗；建议结合时间点回看镜头位置并调整光线 | 下列结构化采样示例 |

下面是符合现有 VideoAnalysisReport 的完整合成响应。它独立于原 InterviewReport，通过 interview_id 在页面组合。

```json
{
  "interview_id": "435a5835-b3ca-4b4d-9b59-9c2291178440",
  "available": true,
  "finalized": true,
  "samples": [
    {
      "sample_id": "d49750c9-4b43-42b2-909b-2ae552c3deae",
      "turn_id": "10b290a7-4b18-41ca-854c-46f91db22cd4",
      "captured_at": "2026-12-01T10:01:45.000Z",
      "status": "succeeded",
      "observation": {
        "quality": "usable",
        "head_direction": "down",
        "framing": "centered"
      },
      "error_code": null
    },
    {
      "sample_id": "45b39976-c27a-43bb-956f-9b0c41f71290",
      "turn_id": "10b290a7-4b18-41ca-854c-46f91db22cd4",
      "captured_at": "2026-12-01T10:02:15.000Z",
      "status": "succeeded",
      "observation": {
        "quality": "dark",
        "head_direction": "uncertain",
        "framing": "uncertain"
      },
      "error_code": null
    }
  ],
  "coverage": {
    "total": 2,
    "succeeded": 2,
    "failed": 0,
    "pending": 0,
    "usable": 1
  },
  "findings": [
    {
      "code": "dark",
      "sample_ids": ["45b39976-c27a-43bb-956f-9b0c41f71290"],
      "suggestion": "调整光源，减少背光后再练习。"
    },
    {
      "code": "head_down",
      "sample_ids": ["d49750c9-4b43-42b2-909b-2ae552c3deae"],
      "suggestion": "这些采样画面中头部朝下，可结合对应题目回顾镜头位置和阅读习惯。"
    }
  ]
}
```

验收时至少覆盖语音、视频、未开启摄像头、部分截图失败、末尾仍在分析、缺少声音指标，以及切回文字等情况。两名负责人共同核对时间点、题目关联和空状态后再做真实麦克风/画面测试。

## 表达与视频反馈接口（已实现）

报告负责人可直接接入 `GET /api/v1/interviews/{id}/delivery-feedback`，或读取已有 `GET /api/v1/interviews/{id}/report` 的可选字段 `delivery_feedback`。两处使用相同 DTO，前者不要求先申请内容报告；已有逐题内容分析时也会复用其中与当前回答 revision 对应的改进目标。身份、归属和删除检查沿用现有登录 Cookie；不接受 owner_id，不需要报告同学持有模型密钥。前端已有 `interviewsApi.deliveryFeedback(id, signal)`。

### 返回合同

共享类型在 [delivery-feedback.ts](../../../../core_engine/src/delivery-feedback.ts)，完整合成响应见 [JSON 实例](../../../../../docs/software/examples/delivery-feedback.json)。接口已注册至 OpenAPI，可运行 `npm run openapi:generate` 生成。当前版本为 `delivery-feedback-v1`。

| 字段 | 用法 |
| --- | --- |
| status | collecting：面试中隐藏反馈；ready：读取完成；partial：部分媒体不完整或待补齐；no_evidence：没有可用作答/采样，不等于表现差 |
| finalized / pending | finalized 表示面试结束；pending 为 true 时继续刷新该模块，不能阻塞已完成的内容报告 |
| coverage | transcript_turns、voice_turns、video_samples 分别表示已接受文本回答、实际声音覆盖题数、成功截图数 |
| recommendations | 有实际依据的建议；每条包含 title、category、observation、advice、rewrite、practice、evidence、source_ids；数组为空不代表优秀或没有改进空间 |
| evidence | transcript：turn_id/revision/quote；audio_metric：turn_id/revision/metric/value；video_sample：turn_id/sample_id/captured_at（UTC） |
| rewrite | 有把握且不改变事实时返回 before/after；其余为 null，不编造候选人经历或优化数字 |
| practice_guides | 通用方法，与本场问题判断分开显示，不作为缺点或评分依据 |
| sources / limitations | 参考资料的标题、链接、类型、应用范围，以及采集与推断限制；source_ids 对应 sources.id |

```typescript
import { interviewsApi } from '../../lib/api/interviews';
const feedback = await interviewsApi.deliveryFeedback(interviewId, signal);
// 页面按 expression / voice / video 分组。
// source_ids 查 sources；quote 原样显示；时间戳按本地时区展示。
// pending=true 继续刷新，离开页面时取消请求。
```

### 实现与适用边界

- 无新增模型调用、无新表或迁移。读取已保存转写、PCM 数值、截图观察并使用确定性规则生成建议；不增加面试中的生成等待，也不在 GET 时触发采集。旧记录可读取已有文本建议，没有音频/画面就不生成相应观察。
- 同一回答中至少3处句首“嗯/呃”才触发复核和停顿练习；不检测“额”以避免把“配额”误认成填充词。至少3个“然后”触发连接关系复核，不把所有“然后/就是”都当错误。转写可能省略语气词，规则并非完整语言评估。这些是保守的产品触发条件，不是文献验证的合格线。
- 仅使用完整声音片段给节奏练习，不把停顿次数直接判为不足；不根据平均语速或 dBFS 判定过快、过慢、太小声或不自信。至少1秒发声且近满幅样本比例达到1%时提示设备复核，该阈值是工程启发式，不是声学失真诊断。
- 视频只读取真实已成功分析的截图，暗图不用于头部朝向建议。按样本说明低头、偏暗和构图问题，附采样 ID/时间；头部朝下不能证明读稿、不专注或能力不足。没有实际截图不能生成“抬头看镜头”的个人问题判断。浏览器摄像头默认仅本机预览，用户在房间勾选画面分析后才自动采样上传；共享屏幕不上传。视频观察建议可供报告同学按既有接口对接。
- 现有内容分析只有在 turn_id/revision 和原句引用均匹配时才复用；不重新生成或改变原评分。通用 STAR 练习面向经历类问题，不强套技术定义题。
- 报告总览与逐题复盘新增反馈卡片，默认优先展示表达、声音、视频各一条，其余可展开；导出包含全部建议、练习和来源。面试房间布局不改变。

### 文献及职业指导资料

核查日期：2026-12-01。以下应用均为本产品的设计借鉴，不能宣称已验证面试能力评分或录用预测。

1. Hattie, J., & Timperley, H. (2007). *The Power of Feedback*. Review of Educational Research, 77(1), 81–112. [DOI](https://doi.org/10.3102/003465430298487)。研究综述：借鉴任务、过程和下一步练习的反馈结构，避免仅贴人格标签；不是语速、姿态阈值依据。
2. Schwartzberg, J. (2023). *9 Surprising Ways You Can Benefit From a Pause*. [Toastmasters](https://www.toastmasters.org/magazine/magazine-issues/2023/aug/power-pauses)。表达训练指导：自然停顿、组织思路和减少重复填充音，不要求零语气词。
3. *STAR Method of Interviewing*. [University of Washington Career & Internship Center](https://careers.uw.edu/resources/star-method-of-interviewing/)。职业指导：经历回答说明背景、任务、本人行动和结果，不编造量化成果。
4. *Information for Candidates During Virtual Interviews*. [Princeton Human Resources](https://hr.princeton.edu/information-candidates-during-virtual-interviews)。职业指导：设备预检、光线和镜头交流，不能据静态画面判断情绪或人格。
