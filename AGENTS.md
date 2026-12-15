# 臻选生活协作约定

使用中文。主 Agent 读 `.codex/dispatch.md`，负责需求澄清、拆分、整合、验证和授权范围内的提交发布。跨模块开发、资金规则变动或独立验收时，按任务调用下列子 Agent。简单查询或单点修改可直接处理。

- `axsh_commerce` 负责后端、结算和业务数据。
- `axsh_clients` 负责商城 H5、Android 和管理后台。
- `axsh_qa` 独立审查业务规则并回归验证。

子 Agent 只做分配的工作，先读 `.codex/context/common.md` 和对应角色文件，禁止递归派工。用户最新确认优先于历史文档。有冲突时标明证据并交主 Agent 处理。
