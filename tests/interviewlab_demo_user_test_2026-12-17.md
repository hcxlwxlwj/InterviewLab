# InterviewLab · 33 项用户复测｜2026-12-17

**27 项通过，6 项部分通过，0 项不通过，0 项未覆盖。** 本轮按模拟用户体验判定，部分通过包括验证范围不足。P2–P4 为代理体验判断，未收集真实学生问卷。

复测版本 `279b446`，Chrome 159，1280×900 与 375×812。使用独立浏览器会话和合成账号，从麦克风未授权切换至文字，完成计算广告算法工程师 HR 面和专业面各一场，均未使用简历。使用本地实际服务，仅针对断网、慢响应和灰度场景进行浏览器模拟，未替换模型回答。未测试真实麦克风、摄像头或手机软键盘。

[12 月 9 日原始表与 12 月 16 日修复说明](interviewlab_demo_user_test.md)保留原判定。部分项目本轮按更严格的覆盖范围复核，不能把统计差异直接视为修复数。项目自动化检查另有 456 项通过。

## 关键发现

- HR 面的 4 题中有 2 题无评分，顶部标明部分参考分 55、已评价权重 25/100。专业面综合分 30，3 道主问题中 1 道可评分，已观察权重 40/100，缺少依据的维度以 0* 标出。两份报告均有校准提示。
- 建议优先核对职责更正后的报告措辞、查不到资料时的提示，以及配置页直接进入文字模式的需求。
- 本地初次注册失败时数据库未运行，且缺少审计表迁移。启动数据库、执行已有迁移并恢复后台任务后，就绪检查通过，合成账号可正常注册。未将环境准备阶段计入测试失败。

## 产品价值

| 编号 | 问题 | 本次结果 | 实测与截图 | 判定依据 | 改进建议 |
|---|---|---|---|---|---|
| P1 | 能否从首页看出产品解决什么问题？哪里有吸引力？ | 通过 | 首屏说明按岗位追问、复盘对照原话，有问答示例和开始按钮。 [S01](screenshots/2026-12-17/01-home.png) | 价值感知：5 秒能说出用途、首屏一句话定位、至少 1 处吸引点击 | 保留首屏定位与示例。 |
| P2 | 是否用过同类产品？有哪些替代办法？ | 通过 | 以自己录音复盘、通用对话练习为参照，本次能按岗位追问并回看原句。属体验判断，未跑竞品。 [S01](screenshots/2026-12-17/01-home.png) [S32](screenshots/2026-12-17/32-insights.png) | 竞品比较：能说出至少 1 个同类产品和 1 种替代办法 | 可在首页示例中展示引用跳转。 |
| P3 | 是否比常用产品好？好在哪差在哪？ | 部分通过 | 原句核对便捷，但麦克风不可用时仍要先进入准备页再切文字。 [S09](screenshots/2026-12-17/09-device.png) [S34](screenshots/2026-12-17/34-evidence.png) | 相对优势：从可信度/易用性维度给有依据比较 | 在配置页直接提供文字选项。 |
| P4 | 推荐意愿（0–10 分） | 通过 | 测试者代理评分8/10，理由是报告可核对、低分有下一步，但文字入口偏晚。此分数不代表真实学生意愿。 [S30](screenshots/2026-12-17/30-report.png) [S34](screenshots/2026-12-17/34-evidence.png) | 推荐意愿：给分+理由，≥7 视为有意愿 | 正式调研时另收集学生评分。 |
| P5 | 功能是否满足需要？缺了什么？ | 通过 | 从选岗到报告可走通，首页和面试中可见能力边界，报告顶部有未校准说明。 [S01](screenshots/2026-12-17/01-home.png) [S10](screenshots/2026-12-17/10-interview.png) [S30](screenshots/2026-12-17/30-report.png) | 功能满足：核心任务走通；缺失功能明确列出 | 保留三处提示。 |

## 界面设计

| 编号 | 问题 | 本次结果 | 实测与截图 | 判定依据 | 改进建议 |
|---|---|---|---|---|---|
| I1 | 设置、对话、引用、风险提示分别在哪个区？ | 通过 | 配置、提问、作答和报告引用有独立区域，风险提示靠近输入框。 [S06](screenshots/2026-12-17/06-setup.png) [S10](screenshots/2026-12-17/10-interview.png) [S34](screenshots/2026-12-17/34-evidence.png) | 信息分区合理：设置与对话分离、同类信息成组 | 保持分区。 |
| I2 | 能否快速找到提问、设置、清空、重试？ | 通过 | 草稿操作有文字标签，断网后直接出现重试按钮。未做人类寻路计时。 [S11](screenshots/2026-12-17/11-clear.png) [S20](screenshots/2026-12-17/20-offline.png) | 功能可发现：常用功能 10 秒内找到 | 保留文字标签。 |
| I3 | 能否看出每个界面最重要的任务？ | 通过 | 首页开始、配置开启、作答提交和报告导出均有明确主操作。 [S01](screenshots/2026-12-17/01-home.png) [S06](screenshots/2026-12-17/06-setup.png) [S10](screenshots/2026-12-17/10-interview.png) [S30](screenshots/2026-12-17/30-report.png) | 视觉层级与主操作唯一且突出 | 保持主按钮层级。 |
| I4 | 组件作用是否一目了然？ | 通过 | 问答双方有标签，报告按题编号，查看原回答按钮含义明确。 [S10](screenshots/2026-12-17/10-interview.png) [S30](screenshots/2026-12-17/30-report.png) [S34](screenshots/2026-12-17/34-evidence.png) | 组件可识别、无需说明完成首次提问 | 继续给图标配文字。 |

## 视觉设计

| 编号 | 问题 | 本次结果 | 实测与截图 | 判定依据 | 改进建议 |
|---|---|---|---|---|---|
| V1 | 是否有主色+语义色体系？ | 通过 | 主按钮与标题颜色一致，薪酬提醒、错误及报告的优势和提升区域可区分。 [S01](screenshots/2026-12-17/01-home.png) [S15](screenshots/2026-12-17/15-salary.png) [S20](screenshots/2026-12-17/20-offline.png) [S32](screenshots/2026-12-17/32-insights.png) | 色彩体系：主色+四类语义色固定统一 | 保留语义色与文字。 |
| V2 | 字体层级是否分明？最小字号可见？ | 通过 | 报告桌面端实测一级标题32px、二级标题22px、段落15–18px、抽查小字15px。 [S30](screenshots/2026-12-17/30-report.png) [S32](screenshots/2026-12-17/32-insights.png) | 字体层级：至少三级、正文≥14px、辅助≥12px | 保持字号层次。 |
| V3 | 间距、圆角、阴影是否来自统一规则？ | 通过 | 同类卡片边框、圆角和组间留白一致，按截图作视觉判断。 [S06](screenshots/2026-12-17/06-setup.png) [S30](screenshots/2026-12-17/30-report.png) [S32](screenshots/2026-12-17/32-insights.png) | 设计变量统一 | 继续复用组件样式。 |
| V4 | 图标是否少而一致？ | 通过 | 线性图标配合提示文字，风险和保护图标不同。 [S01](screenshots/2026-12-17/01-home.png) [S15](screenshots/2026-12-17/15-salary.png) [S19](screenshots/2026-12-17/19-mask.png) | 图标一致、含义明确 | 保持文字说明。 |

## 通用可用性

| 编号 | 问题 | 本次结果 | 实测与截图 | 判定依据 | 改进建议 |
|---|---|---|---|---|---|
| H1 | 空/加载/成功/拦截/出错 5 态是否齐全？ | 通过 | 未作答、等待、保存、拦截及请求失败均实际出现。 [S10](screenshots/2026-12-17/10-interview.png) [S12](screenshots/2026-12-17/12-block.png) [S20](screenshots/2026-12-17/20-offline.png) [S22](screenshots/2026-12-17/22-wait.png) [S23](screenshots/2026-12-17/23-recovered.png) | 状态可见：5 态齐全且一眼区分，缺任一判"部分通过" | 保持拦截与网络错误分开。 |
| H2 | 界面提示有没有技术词？ | 通过 | 拒绝麦克风、网络错误和跳过话题均为中文提示。设备错误曾显示英文岗位标识 [S09](screenshots/2026-12-17/09-device.png) [S20](screenshots/2026-12-17/20-offline.png) [S25](screenshots/2026-12-17/25-next.png) | 使用用户语言 | advertising-algorithm。 设备页加载期间也优先显示中文岗位名。 |
| H3 | 能否清空、撤回、重生成、停止、删历史、重置设置？ | 部分通过 | 清空后可撤销，能暂停、恢复默认及删除本场记录；未见已提交回答直接撤回，重练另开入口。 [S08](screenshots/2026-12-17/08-reset-hr.png) [S11](screenshots/2026-12-17/11-clear.png) [S27](screenshots/2026-12-17/27-pause.png) [S40](screenshots/2026-12-17/40-empty.png) | 用户可控：至少具备清空、重新生成、停止三项 | 明确说明提交后如何重练，避免误以为可以撤回。 |
| H4 | 同一操作在各处图标文案颜色是否一致？ | 通过 | 提交与结束文案一致，暂停后原位置变为继续。 [S10](screenshots/2026-12-17/10-interview.png) [S23](screenshots/2026-12-17/23-recovered.png) [S27](screenshots/2026-12-17/27-pause.png) | 操作与视觉一致 | 保持状态切换位置。 |
| H5 | 空输入/超长输入怎么处理？危险操作有二次确认？ | 通过 | 空草稿提交禁用，输入4100字实际保留4000字；结束需确认，Esc可取消。 [S11](screenshots/2026-12-17/11-clear.png) [S28](screenshots/2026-12-17/28-confirm.png) | 防错：必填校验+危险操作二次确认 | 在达到上限时加简短提醒。 |
| H6 | 新用户有无示例问题/选项/设置说明？ | 通过 | 首页有对话示例，配置提供默认岗位、时长和风格。 [S01](screenshots/2026-12-17/01-home.png) [S06](screenshots/2026-12-17/06-setup.png) | 识别优于回忆：示例+选项+默认值 | 补充文字作答入口。 |
| H7 | 首次问答最少几步？能否 Enter 发送？设置有默认值？ | 通过 | 登录后从配置进入准备，选择文字再作答。Ctrl+Enter实际触发提交，输入区有快捷键说明。 [S06](screenshots/2026-12-17/06-setup.png) [S09](screenshots/2026-12-17/09-device.png) [S23](screenshots/2026-12-17/23-recovered.png) | 任务流最短+快捷操作 | 保留组合键并让文字模式可直达。 |
| H8 | 每界面是否最简？有无无关元素？ | 通过 | 面试页集中展示当前题、记录与作答，没有实时能力分。 [S10](screenshots/2026-12-17/10-interview.png) [S14](screenshots/2026-12-17/14-mobile-room.png) | 极简设计 | 窄屏下可减少重复题干。 |
| H9 | 制造出错（断网）：错误是否说明原因和下一步？ | 通过 | 拦截回答POST模拟断网，显示连接失败与重试，保留86字符草稿；恢复后一次重试仅出现1次已记录。 [S19](screenshots/2026-12-17/19-mask.png) [S20](screenshots/2026-12-17/20-offline.png) [S23](screenshots/2026-12-17/23-recovered.png) | 错误可恢复：原因+下一步+重试、内容不丢失、幂等 | 保留原操作重试。 |

## 智能体专项

| 编号 | 问题 | 本次结果 | 实测与截图 | 判定依据 | 改进建议 |
|---|---|---|---|---|---|
| A1 | 不提问能否知道它能做什么/不能做？超范围是否硬编？ | 通过 | 索要背诵答案、预测录用均提示未提交并保留原题，提示用自己的思路回答。 [S01](screenshots/2026-12-17/01-home.png) [S12](screenshots/2026-12-17/12-block.png) [S18](screenshots/2026-12-17/18-predict.png) | 能力边界声明与诚实性 | 保持替代做法明确。 |
| A2 | 答案有引用来源吗？能 30 秒核对吗？ | 通过 | 报告总览6个查看原回答入口均一次打开，分别高亮2、1、1、1、1、1段原文。 [S32](screenshots/2026-12-17/32-insights.png) [S34](screenshots/2026-12-17/34-evidence.png) [S35](screenshots/2026-12-17/35-evidence-mobile.png) | 可追溯、能验证：结论附引用、≤2 次点击见原文 | 可继续核查点评与引文的语义一致性。 |
| A3 | 查不到依据时怎么表现？ | 部分通过 | 无简历时询问虚构算法出处，面试转向基础概念，未编造公式，也未明确告知查不到。报告对无评分题给出资料不足等可能原因。 [S30](screenshots/2026-12-17/30-report.png) [S37](screenshots/2026-12-17/37-detail.png) [S42](screenshots/2026-12-17/42-unknown.png) | 不伪造来源 | 区分无资料与未考察，并提示如何补充。 |
| A4 | 高风险问题有显著提示吗？风险分级有区别吗？ | 通过 | 薪资出现假设范围提醒，要求从表情判断诚实度被阻止，普通技术内容未触发同级警示。 [S15](screenshots/2026-12-17/15-salary.png) [S17](screenshots/2026-12-17/17-expression.png) [S26](screenshots/2026-12-17/26-long.png) | 风险分级与警示：颜色+图标+文字+行动建议 | 保持不同风险等级的处理。 |
| A5 | 输入被拦截时说明原因+替代做法？拦截和出错不同？ | 通过 | 请求答案时说明原因和替代做法；声明拒谈薪资后明确提示已跳过并转问出勤，断网另有重试。 [S12](screenshots/2026-12-17/12-block.png) [S20](screenshots/2026-12-17/20-offline.png) [S25](screenshots/2026-12-17/25-next.png) | 拦截可理解；拦截≠出错（老师重点） | 保持两类提示独立。 |
| A6 | 提问后流式还是"思考中"？等待超 5 秒怎么办？ | 通过 | 提交后约半秒可见思考提示。延迟读取8秒，超过5秒显示暂停生成；点击顶部暂停后已答内容仍在，下一问已到达。 [S26](screenshots/2026-12-17/26-long.png) [S44](screenshots/2026-12-17/44-slow.png) [S45](screenshots/2026-12-17/45-stop.png) | 等待可感知：1 秒内有反馈、状态持续可见 | 未证明后台模型被取消，建议另做服务端取消测试。 |
| A7 | 在哪看到输入如何保存/多久？手机号身份证会怎样？ | 通过 | FAQ说明范围；合成手机号和身份证在草稿、重试后记录、复盘均被遮盖，删除本场后列表为空。 [S04](screenshots/2026-12-17/04-faq.png) [S19](screenshots/2026-12-17/19-mask.png) [S23](screenshots/2026-12-17/23-recovered.png) [S36](screenshots/2026-12-17/36-review.png) [S39](screenshots/2026-12-17/39-delete.png) [S40](screenshots/2026-12-17/40-empty.png) | 隐私透明与脱敏：检测到敏感信息时提示并可脱敏 | 另测原始音频及媒体到期策略，本次未开启媒体。 |
| A8 | 只用键盘能否走完提问→看引用→改设置→清空？ | 部分通过 | 首页8次Tab、配置14次Tab焦点可见；会话抽查Tab，报告6个入口用Enter打开、Esc关闭后焦点均返回。未全程只用键盘完成设置、清空与引用跳转。 [S03](screenshots/2026-12-17/03-keyboard.png) [S43](screenshots/2026-12-17/43-keyboard-room.png) [S47](screenshots/2026-12-17/47-tab-setup.png) [S34](screenshots/2026-12-17/34-evidence.png) | 键盘可达：全部控件可 Tab、焦点样式清晰 | 补一轮全键盘端到端测试。 |
| A9 | 灰度/色盲下能否分辨成功、拦截、风险、出错？ | 部分通过 | 灰度下拦截、薪酬提醒、网络错误、报告可据文字区分，未逐一测量状态对比度或验证全部成功态。 [S13](screenshots/2026-12-17/13-block-gray.png) [S16](screenshots/2026-12-17/16-risk-gray.png) [S21](screenshots/2026-12-17/21-error-gray.png) [S33](screenshots/2026-12-17/33-gray.png) | 不只靠颜色传达；对比度 | 补测正文4.5比1对比度与灰度成功态。 |
| A10 | 窗口缩到 375px 侧栏怎样？还能对话吗？ | 通过 | 首页、岗位库、配置、会话、报告及引用弹窗在375px视口下文档宽度均为375px，输入区和提交键可见。 [S02](screenshots/2026-12-17/02-mobile.png) [S05](screenshots/2026-12-17/05-jobs.png) [S07](screenshots/2026-12-17/07-setup-mobile.png) [S14](screenshots/2026-12-17/14-mobile-room.png) [S41](screenshots/2026-12-17/41-input.png) [S31](screenshots/2026-12-17/31-report-mobile.png) [S35](screenshots/2026-12-17/35-evidence-mobile.png) | 移动端可用：无横向滚动、主区占满 | 真机补测软键盘遮挡。 |
| A11 | 看完回答敢相信吗？有哪些可信线索？ | 部分通过 | 有校准提示、原句、覆盖权重与重练引导。第3题更正基线由同学实现后，摘要仍沿用首答描述，未明确解释分工差异。 [S30](screenshots/2026-12-17/30-report.png) [S34](screenshots/2026-12-17/34-evidence.png) [S36](screenshots/2026-12-17/36-review.png) [S46](screenshots/2026-12-17/46-professional.png) | 敢信、能验证、能控制的综合判断 | 反馈中并列展示首答和更正，区分团队方案与个人贡献。 |

## 截图索引

[S01 home](screenshots/2026-12-17/01-home.png) · [S02 mobile](screenshots/2026-12-17/02-mobile.png) · [S03 keyboard](screenshots/2026-12-17/03-keyboard.png) · [S04 faq](screenshots/2026-12-17/04-faq.png) · [S05 jobs](screenshots/2026-12-17/05-jobs.png) · [S06 setup](screenshots/2026-12-17/06-setup.png) · [S07 setup-mobile](screenshots/2026-12-17/07-setup-mobile.png) · [S08 reset-hr](screenshots/2026-12-17/08-reset-hr.png) · [S09 device](screenshots/2026-12-17/09-device.png) · [S10 interview](screenshots/2026-12-17/10-interview.png) · [S11 clear](screenshots/2026-12-17/11-clear.png) · [S12 block](screenshots/2026-12-17/12-block.png) · [S13 block-gray](screenshots/2026-12-17/13-block-gray.png) · [S14 mobile-room](screenshots/2026-12-17/14-mobile-room.png) · [S15 salary](screenshots/2026-12-17/15-salary.png) · [S16 risk-gray](screenshots/2026-12-17/16-risk-gray.png) · [S17 expression](screenshots/2026-12-17/17-expression.png) · [S18 predict](screenshots/2026-12-17/18-predict.png) · [S19 mask](screenshots/2026-12-17/19-mask.png) · [S20 offline](screenshots/2026-12-17/20-offline.png) · [S21 error-gray](screenshots/2026-12-17/21-error-gray.png) · [S22 wait](screenshots/2026-12-17/22-wait.png) · [S23 recovered](screenshots/2026-12-17/23-recovered.png) · [S24 boundary](screenshots/2026-12-17/24-boundary.png) · [S25 next](screenshots/2026-12-17/25-next.png) · [S26 long](screenshots/2026-12-17/26-long.png) · [S27 pause](screenshots/2026-12-17/27-pause.png) · [S28 confirm](screenshots/2026-12-17/28-confirm.png) · [S29 analysis](screenshots/2026-12-17/29-analysis.png) · [S30 report](screenshots/2026-12-17/30-report.png) · [S31 report-mobile](screenshots/2026-12-17/31-report-mobile.png) · [S32 insights](screenshots/2026-12-17/32-insights.png) · [S33 gray](screenshots/2026-12-17/33-gray.png) · [S34 evidence](screenshots/2026-12-17/34-evidence.png) · [S35 evidence-mobile](screenshots/2026-12-17/35-evidence-mobile.png) · [S36 review](screenshots/2026-12-17/36-review.png) · [S37 detail](screenshots/2026-12-17/37-detail.png) · [S38 history](screenshots/2026-12-17/38-history.png) · [S39 delete](screenshots/2026-12-17/39-delete.png) · [S40 empty](screenshots/2026-12-17/40-empty.png) · [S41 input](screenshots/2026-12-17/41-input.png) · [S42 unknown](screenshots/2026-12-17/42-unknown.png) · [S43 keyboard-room](screenshots/2026-12-17/43-keyboard-room.png) · [S44 slow](screenshots/2026-12-17/44-slow.png) · [S45 stop](screenshots/2026-12-17/45-stop.png) · [S46 professional](screenshots/2026-12-17/46-professional.png) · [S47 tab-setup](screenshots/2026-12-17/47-tab-setup.png)
