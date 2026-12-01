# 视频截图分析接口

本接口服务于用户本人的模拟面试复盘，采用低频 JPEG 截图，保存采样时间、题目关联、模型标识和结构化观察。图片仅在 API 进程内存及模型请求中短暂使用，数据库、任务载荷和日志均不保存原图。模型供应商接收图片，其处理条款需在用户授权说明中明确。

## 处理过程

1. 用户主动开启画面分析，前端确认授权后，在正在回答的视频面试中每15秒最多抽取一张截图。
2. 前端将图片压缩成 JPEG，推荐宽640像素。请求最多200KB、宽高各不超过1280像素。
3. 服务端核对 Cookie 身份、同源 Origin、面试归属、当前题目、截图时间和幂等键。
4. 数据库短事务登记 pending，只保存图片输入的摘要；同一场面试最多一个有效分析请求、每题最多3张、整场最多30张，采样间隔至少10秒。繁忙时前端跳过本次采样。
5. 事务之外调用图片模型，最多等待 VISION_TIMEOUT_MS，省略时沿用 LLM_TIMEOUT_MS。服务端校验枚举值，画面不可用时将朝向和构图设为 uncertain。
6. 复查面试归属、删除及暂停状态，通过 execution_token 发布结果，丢弃已失效执行的迟到结果。分析中断可用原图和同一幂等键重传，总共最多两次调用。
7. 面试进行中只返回处理状态，面后开放逐帧观察和按采样数统计的建议。建议与回答评分独立，时间点不代表连续录像的持续时长。

这是有超时上限的单帧请求接口，首个请求在模型处理完成后返回200；重复请求遇到仍在执行的同一采样时返回202。前端使用异步 fetch 即可在面试过程中逐帧调用。没有后台持久图片队列，进程退出后需要客户端重传图片；租约过期会在查询中显示 analysis_interrupted。查询接口自身不启动模型。

## 配置与启动

配置 VISION_MODEL 为供应商确认支持图片输入及 JSON 输出的模型名称。可用 VISION_BASE_URL、VISION_API_KEY、VISION_TIMEOUT_MS 单独指定视觉接口地址、密钥和超时，让面试推进与视觉分析使用不同供应商。地址和超时省略时沿用 LLM_BASE_URL、LLM_TIMEOUT_MS；只有地址相同时才允许沿用 LLM_API_KEY。不同地址须显式提供 VISION_API_KEY。

未配置模型或对应密钥时提交返回501，查询的 available 为 false。适配器调用 OpenAI 兼容 Chat Completions，使用 image_url 的 JPEG data URL 和 response_format=json_object。具体模型需要支持这些参数及非推理模式。配置模型名称本身不代表供应商已通过真实图片效果验收。

在仓库根目录运行 npm run db:migrate 应用0014和0015迁移，然后启动 API。接口通过既有 Next.js /api/v1 同源代理访问。示例配置见[环境变量样例](../../.env.example)。

## 提交截图

POST `/api/v1/interviews/{id}/video-analysis/frames`

需要登录 Cookie、Origin 和 Idempotency-Key。请求体如下，image_base64 填入不带 data URL 前缀的真实 JPEG 编码。

```json
{
  "sample_id": "d49750c9-4b43-42b2-909b-2ae552c3deae",
  "turn_id": "10b290a7-4b18-41ca-854c-46f91db22cd4",
  "captured_at": "2026-12-01T10:00:15.000Z",
  "consent": true,
  "image_base64": "<JPEG base64>"
}
```

sample_id 在首次采样时创建。明确重试时复用相同 sample_id、图片、时间、题目和 Idempotency-Key；改变内容返回409。时间必须属于当前题目，采样后60秒内提交。只接收正在作答的 realtime_video 面试。

进行中响应示例如下。

```json
{
  "sample_id": "d49750c9-4b43-42b2-909b-2ae552c3deae",
  "turn_id": "10b290a7-4b18-41ca-854c-46f91db22cd4",
  "captured_at": "2026-12-01T10:00:15.000Z",
  "status": "succeeded",
  "observation": null,
  "error_code": null
}
```

status 为 pending、succeeded 或 failed。HTTP 200 的 failed 表示请求已处理、模型分析失败，客户端应检查 status。模型超时为 provider_timeout，其他输出或供应商错误为 vision_analysis_failed，错误内容不包含供应商原始响应。

400表示非法图片、缺少授权或无效时间，404表示资源不可读，409表示状态、幂等、采样间隔或预算冲突，413表示请求过大，501表示缺少分析能力。基础错误沿用[数据与接口合同](data_and_interfaces.md)。

## 查询逐帧结果与报告

GET `/api/v1/interviews/{id}/video-analysis`

返回 interview_id、available、finalized、samples、coverage、findings。面试完成或失败后 finalized 为 true，samples 的 observation 才开放。历史无采样会话返回空列表。

coverage 包含 total、succeeded、failed、pending、usable，统计单位均为截图张数。进行中 usable 固定为0，避免提前泄露观察结果。

单帧观察示例如下。

```json
{
  "quality": "usable",
  "head_direction": "down",
  "framing": "centered"
}
```

| 字段 | 允许值 |
| --- | --- |
| quality | usable、dark、blurry、no_face、multiple_faces、obstructed |
| head_direction | toward_camera、down、side、uncertain |
| framing | centered、off_center、too_close、too_far、uncertain |

findings 的每项包含 code、sample_ids 和 suggestion，可通过 sample_ids 找到题目和采样时间。当前汇总暗光、模糊、未入镜、头部朝下及偏离中心的观察，用户可同时查看其余逐帧枚举结果。报告页面可呈现“第2题，02:15的采样画面中头部朝下”，所有建议都引用实际采样。截图已经释放，因此本接口不提供截图回放。

## 接入范围与验证

本次已接入浏览器授权开关、低频采样器、摄像头 JPEG 压缩与同源上传。报告通过 delivery_feedback 展示有采样依据的改进建议，逐帧数据仍可通过 video-analysis 查询。摄像头默认仅本机预览，必须主动勾选画面分析；屏幕共享始终不参与截图上传。

单元测试验证输入和模型输出约束。数据库路由测试覆盖归属、同源接口、重复请求、并发、失败重试、进行中隐藏观察、面后汇总及删除竞态。供应商真实效果需要配置 VISION_MODEL 后使用获授权的图片另外验收。

报告页面的语音/视频分区、负责人分工、状态处理和完整合成响应见[报告对接说明](../../code/backend/src/modules/reports/README.md#语音视频报告对接)。

## 浏览器采样与验收

入口位于视频房间右侧「面试提示」中的「同意开启摄像头画面分析」。默认不勾选，不将授权写入本地存储；刷新或重新进入房间需要重新选择。说明包含采样频率、模型接收图片、本站仅保存分析结果与取消后的行为。先通过既有 GET 查询 available 和历史采样预算，服务未配置时不截取或上传图片。

采样器复用正在播放的摄像头 video 元素，不创建第二个摄像头采集，不读取屏幕共享。最长边缩到640像素，以0.7质量压成 JPEG，超过200KB或画面未就绪就跳过。首张在能力检查后至少15秒采集；全局单请求进行，无图片队列、不累积后台漏掉的帧、不自动重试原图。遇到网络超时先读取服务端状态再继续，避免重复发送同一采样。

仅在进行中的 realtime_video 当前 waiting 题目、页面可见、摄像头轨道可用、面试官未播报时采样。暂停、结束确认、关闭摄像头、切后台时停止新采样；撤销授权或卸载页面会取消本地请求。已经发到服务商的图片请求可能继续完成，取消不等于撤回已发送数据。题目切换时保留已发请求，新帧必须关联当前题目；编码过程中题目改变则丢弃旧帧。每题最多3张、整场最多30张，预算在重新授权时与后端校准。

客户端只显示采样/分析状态，面试中不展示姿态判断。失败不会影响语音收发、文本提交和下一题生成。后端完成结果后，面试结束的报告自动通过 pending 刷新补齐建议，调用者仍可按 sample_id、turn_id 与 captured_at 对接。

自动验证覆盖采样间隔、并发、预算、暂停/隐藏/摄像头关闭、编码中切题、撤销授权、未配置模型和失败处理；浏览器验证用合成摄像头流和拦截的模型响应，不替代真实人物画面与模型效果验收。
