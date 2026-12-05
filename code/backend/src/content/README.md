# 公开内容适配

唯一公开子入口为 `@interviewlab/backend/content`。index.ts 读取已发布的一级大类、岗位模板与原创问题，领域核心接收显式数据。私有简历和回答不通过该入口导出。

旧演示数据及 content/demo 子入口已删除。v3 内容重构后，运行 npm run content:check 验证 8 个一级大类、92 个岗位模板与 736 道原创主问题，检查 924 条检索线索级来源的引用与枚举，并确认专业知识层已停用为空。全岗位向量检索和嵌入位于 modules/knowledge；数据版本、审核及覆盖边界见[内容说明](../../../../docs/algorithm/content/README.md)。
