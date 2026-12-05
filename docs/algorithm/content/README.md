# 岗位与面试内容库

更新：2026-12-02。岗位库由 **8 个一级大类、92 个岗位模板、736 道主问题** 组成，另在 `sources.json` 登记 **924 条公开来源**作为方向佐证。来源只做到**检索线索级**（919 条 `search_index`、5 条 `page_read`）：链接与标题来自真实检索结果，正文未逐条比对，因此不代表题目原文出自该来源。另有五个历史内容层的空壳文件（`runtime_enabled=false`、记录数为 0）保留在原路径以兼容既有读取接口，不再编译为知识文档。

- 分类注册表版本：`role-taxonomy-v3`，8 个一级类与 8 个岗位族同名同 ID。
- 岗位模板版本：全部 `version=1`、`status=published`、`role_family_id` 等于自身 ID、`category_id` 等于 `primary_class_id`。
- 题目：全部 `origin=platform_authored`、`status=active`，题干与追问、观察要点均为平台原创编写；`source_refs` 指向 `sources.json` 里的检索线索级来源，731 题至少 1 条，5 题检索不到对应公开来源而留空。

## 内容标准（每个模板一致）

| 维度 | 规则 |
| --- | --- |
| 主题 | 8 个互不重复的 `topic`，每个主题恰好被 1 道题使用 |
| 难度 | 3 道基础、4 道进阶、1 道挑战；运行时按基础→进阶→挑战排序 |
| 题型 | 技术 3–4、业务情景 1–2、行为 1、项目 1、HR 1；唯一的挑战题即项目题 |
| 面试类型 | 每题标注适用面试类型，检索时额外并入 `mixed` |
| 追问与观察 | `follow_ups` 2–3 条，`observation_points` 3–4 条 |
| ID | 题目 ID 为 `{模板 ID}-q{序号}`；全局 736 个 ID 与 736 条题干均唯一 |
| 来源 | 每个模板 JD 至少 2 条来源且含 1 条招聘页；题目至少 1 条，5 道检索不到对应公开来源的题留空并登记在校验白名单 |
| 冗余 | 跨模板题干做近似重复检测（字符 Jaccard ≥ 0.72 视为重复），v3 汇编阶段为 0 命中 |
| 隐私 | 正文不得包含手机号、邮箱、身份证等个人联络信息 |

全库题型分布：behavioral 92、business_scenario 112、hr 92、project 92、technical 348；难度分布：进阶 368、基础 276、挑战 92。

## 文件与职责

- `jobs.json`：92 个岗位模板，含职责、基础要求、加分项、6–10 个主题及 8 道主问题（观察意图、追问、观察要点、能力标签）。
- `categories.json`：8 个一级大类注册表；`review/role-taxonomy-v3.json`：一级类与岗位族定义及复核周期。
- `sources.json`：924 条公开来源（招聘页 234、公开面经 479、官方文档 211），`usage` 一律 `reference_only`；同一 URL 全库只登记一次，来源 ID 为 `{模板 ID}-s{序号}`。
- 空壳留档：`professional-foundations.json`、`public-interview-supplements.json`、`latest-role-supplements.json`、`teacher-agent-questions.json`、`frontend-report-reference.json`。字段结构保留，记录数为 0，`runtime_enabled=false`。
- `review/role-taxonomy-v3.json`：唯一的分类定义文件，运行时与校验都读取它。

开发模式通过 `npm run dev` 预览内容变化；生产模式内容随构建打包，改 JSON 后需 `npm run build` 并重启服务，不能把改动 JSON 说成实时发布。

## 校验

```bash
npm run content:check        # 结构、数量、难度/题型编排、ID 规范、来源引用与枚举、隐私扫描、到期复核
npm run knowledge:all -- coverage   # 岗位族覆盖
npm run knowledge:all -- build      # 编译 829 个知识文档（92 岗位画像 + 736 问题 + 1 面试方法）
```

检查只验证结构与事实边界，不能替代专业内容审核。到期复核项会列入维护清单，不自动伪装成最近更新。

## 维护流程

新增或调整岗位：登记范围 → `status=draft` 编写原创 JD 与题目 → 自检 `content:check` → 人工复核后置 `reviewed` → 发布为 `published`；撤回改 `retired`，不删除历史记录。
已发布正文不原地改写：先留档并递增 `version`，审核通过后更新当前模板；评审记录保存编辑者、审核者与修改原因。
复核周期：默认 90 天（`review_due_at = reviewed_at + 90 天`）。本轮为 AI 辅助整理，`review_method` 记录的是内容自检方式，不代表领域专家已校准。

## 分类与模板清单

| 一级大类 | ID | 模板数 |
| --- | --- | --- |
| 后端与基础系统 | `backend-systems` | 13 |
| 人工智能与大模型 | `ai-models` | 18 |
| 业务算法与大数据 | `business-algorithm-data` | 14 |
| 前端、移动端与图形 | `frontend-client` | 12 |
| 云计算、运维与安全 | `infra-security` | 10 |
| 质量保障与测试 | `quality-testing` | 8 |
| 嵌入式、硬件与机器人 | `embedded-hardware-robotics` | 9 |
| 技术管理与交付支撑 | `tech-delivery` | 8 |

### 后端与基础系统（13）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| AI 应用开发工程师（Agent/RAG） | `ai-app-backend` | 实习/校招 | 8 |
| AI 全栈工程师（Product Engineer） | `ai-fullstack` | 实习/校招 | 8 |
| API 与业务中台开发 | `api-platform-backend` | 实习/校招 | 8 |
| 音视频/流媒体开发 | `av-streaming` | 实习/校招 | 8 |
| 后端开发工程师（通用） | `backend-general` | 实习/校招 | 8 |
| 云原生与微服务开发 | `cloud-native-backend` | 实习/校招 | 8 |
| 数据库内核开发 | `database-kernel` | 实习/校招 | 8 |
| 高并发/分布式系统开发 | `distributed-backend` | 实习/校招 | 8 |
| 分布式存储开发 | `distributed-storage` | 实习/校招 | 8 |
| 全栈开发工程师 | `fullstack-engineer` | 实习/校招 | 8 |
| 中间件开发 | `middleware` | 实习/校招 | 8 |
| 操作系统/内核开发 | `os-kernel` | 实习/校招 | 8 |
| 区块链/Web3 开发 | `web3-backend` | 实习/校招 | 8 |

### 人工智能与大模型（18）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| Agent 智能体算法工程师 | `agent-algorithm` | 实习/校招 | 8 |
| AI 编译器工程师 | `ai-compiler` | 实习/校招 | 8 |
| 大模型/Agent 评测（AI Eval） | `ai-evaluation` | 实习/校招 | 8 |
| AI 研究员（Research Scientist） | `ai-researcher` | 实习/校招 | 8 |
| AI 安全与对齐评测 | `ai-safety-evaluation` | 实习/校招 | 8 |
| AI 训练师/数据专家 | `ai-trainer-data-specialist` | 实习/校招 | 8 |
| AIGC 生成算法 | `aigc-algorithm` | 实习/校招 | 8 |
| 计算机视觉（CV/图像算法） | `cv-algorithm` | 实习/校招 | 8 |
| 具身智能/世界模型算法 | `embodied-world-model` | 实习/校招 | 8 |
| GPU/异构算子开发（CUDA/Triton） | `gpu-operator` | 实习/校招 | 8 |
| 大模型推理加速工程师 | `llm-inference-acceleration` | 实习/校招 | 8 |
| 大模型训练框架工程师 | `llm-training-framework` | 实习/校招 | 8 |
| 多模态算法工程师 | `multimodal-algorithm` | 实习/校招 | 8 |
| 自然语言处理（NLP） | `nlp-algorithm` | 实习/校招 | 8 |
| 后训练/对齐算法（Post-train / RL） | `post-training-alignment` | 实习/校招 | 8 |
| 预训练算法工程师 | `pretraining-algorithm` | 实习/校招 | 8 |
| 语音与音频算法 | `speech-audio-algorithm` | 实习/校招 | 8 |
| 合成数据与管线工程师 | `synthetic-data-pipeline` | 实习/校招 | 8 |

### 业务算法与大数据（14）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| 计算广告算法工程师 | `advertising-algorithm` | 实习/校招 | 8 |
| 商业智能（BI）工程师 | `bi-engineering` | 实习/校招 | 8 |
| 大数据开发工程师 | `big-data-engineering` | 实习/校招 | 8 |
| 数据分析师 | `data-analysis` | 实习/校招 | 8 |
| 数据架构师 | `data-architect` | 实习/校招 | 8 |
| 数据治理工程师 | `data-governance` | 实习/校招 | 8 |
| 数据挖掘工程师 | `data-mining` | 实习/校招 | 8 |
| 数据仓库/ETL 工程师 | `data-warehouse-etl` | 实习/校招 | 8 |
| 风控与反作弊算法 | `fraud-risk-algorithm` | 实习/校招 | 8 |
| 增长策略分析师 | `growth-strategy-analyst` | 实习/校招 | 8 |
| 运筹优化/智能定价算法 | `optimization-pricing-algorithm` | 实习/校招 | 8 |
| 实时计算开发工程师 | `realtime-compute` | 实习/校招 | 8 |
| 推荐算法工程师 | `recommendation-algorithm` | 实习/校招 | 8 |
| 搜索算法工程师 | `search-algorithm` | 实习/校招 | 8 |

### 前端、移动端与图形（12）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| Android 开发工程师 | `android-client` | 实习/校招 | 8 |
| 跨端开发工程师（Flutter/RN/小程序） | `cross-platform-client` | 实习/校招 | 8 |
| 前端架构师 | `frontend-architect` | 实习/校招 | 8 |
| 游戏客户端开发 | `game-client` | 实习/校招 | 8 |
| 游戏引擎开发（UE/Unity/自研） | `game-engine` | 实习/校招 | 8 |
| 鸿蒙（HarmonyOS）开发工程师 | `harmonyos-client` | 实习/校招 | 8 |
| iOS 开发工程师 | `ios-client` | 实习/校招 | 8 |
| Node.js 全栈/中间层开发 | `node-fullstack` | 实习/校招 | 8 |
| 计算机图形学/渲染工程师 | `rendering-engine` | 实习/校招 | 8 |
| 技术美术（TA） | `technical-artist` | 实习/校招 | 8 |
| Web 前端开发工程师 | `web-frontend` | 实习/校招 | 8 |
| XR/空间计算开发 | `xr-spatial-computing` | 实习/校招 | 8 |

### 云计算、运维与安全（10）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| AI 算力集群运维（AI SRE） | `ai-sre` | 实习/校招 | 8 |
| 应用安全/代码审计 | `application-security-audit` | 实习/校招 | 8 |
| 云平台/K8s 运维工程师 | `cloud-platform-operations` | 实习/校招 | 8 |
| 数据安全与隐私合规工程师 | `data-security-compliance` | 实习/校招 | 8 |
| DBA 数据库管理员 | `database-administrator` | 实习/校招 | 8 |
| DevOps / 研发效能开发 | `devops-platform-engineering` | 实习/校招 | 8 |
| 网络安全工程师 | `network-security-engineer` | 实习/校招 | 8 |
| 渗透测试/红蓝对抗工程师 | `penetration-testing` | 实习/校招 | 8 |
| 安全架构师 | `security-architect` | 实习/校招 | 8 |
| SRE 站点可靠性工程师 | `site-reliability-engineer` | 实习/校招 | 8 |

### 质量保障与测试（8）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| 大模型与智能体质量保障（AI QA） | `ai-qa` | 实习/校招 | 8 |
| 自动化测试工程师 | `automated-testing` | 实习/校招 | 8 |
| 客户端/兼容性测试 | `client-compatibility-testing` | 实习/校招 | 8 |
| 游戏测试工程师 | `game-testing` | 实习/校招 | 8 |
| 硬件与嵌入式测试 | `hardware-embedded-testing` | 实习/校招 | 8 |
| 性能与压测工程师 | `performance-testing` | 实习/校招 | 8 |
| 测试开发工程师（SDET） | `sdet` | 实习/校招 | 8 |
| 软件测试工程师 | `software-testing` | 实习/校招 | 8 |

### 嵌入式、硬件与机器人（9）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| 自动驾驶规控算法（PnC） | `autonomous-driving-pnc` | 实习/校招 | 8 |
| 驱动/BSP 开发工程师 | `driver-bsp` | 实习/校招 | 8 |
| 嵌入式软件工程师 | `embedded-software` | 实习/校招 | 8 |
| FPGA/芯片软件开发 | `fpga-chip-software` | 实习/校招 | 8 |
| 物联网（IoT）开发 | `iot-development` | 实习/校招 | 8 |
| 机器人运动控制工程师 | `robot-motion-control` | 实习/校招 | 8 |
| RTOS 实时系统开发 | `rtos-engineering` | 实习/校招 | 8 |
| SLAM 与高精定位工程师 | `slam-localization` | 实习/校招 | 8 |
| 智能座舱系统开发 | `smart-cockpit-system` | 实习/校招 | 8 |

### 技术管理与交付支撑（8）

| 模板 | ID | 阶段 | 主题数 |
| --- | --- | --- | --- |
| 技术总监 / VP / CTO | `engineering-executive` | 实习/校招 | 8 |
| 研发经理 / Tech Lead | `engineering-manager` | 实习/校招 | 8 |
| 售前技术支持工程师 | `pre-sales-engineer` | 实习/校招 | 8 |
| 敏捷教练 / Scrum Master | `scrum-master` | 实习/校招 | 8 |
| 解决方案架构师（SA） | `solutions-architect` | 实习/校招 | 8 |
| 系统架构师 | `system-architect` | 实习/校招 | 8 |
| 技术客户成功（TAM） | `technical-account-manager` | 实习/校招 | 8 |
| 技术项目经理（TPM） | `technical-project-manager` | 实习/校招 | 8 |

## 事实边界

- 来源记录只到检索线索级：URL 与标题来自真实检索结果，正文未逐条核对，不能当作题目出处或真题证据引用；死链与内容农场聚合页在入库前已按本地规则剔除。
- 岗位画像与题目由平台根据通用岗位认知原创整理，不是企业真题，也不构成认证题库。
- 观察要点与追问方向用于准备与内容审阅，不是标准答案，也不用于对用户回答自动评分。
- 实习与校招的职责与要求面向在校学生，不套用社招年限、特定学历或大厂系统规模作为通用门槛。
- 接入 Agent 前应补充领域专家复核与回归样例，尤其是非代码方向；不直接套用代码评分标准。

