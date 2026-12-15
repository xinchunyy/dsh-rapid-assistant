# dsh-rapid-assistant-ui

RAPID 智能助手（`dsh-rapid-assistant`）的界面插件：

- 左侧栏「RAPID 助手」→ 独立工作台：按 DSH 会话列出 RAPID 任务状态；查看总任务目标、验收进度、计划与分任务、待确认部署/联调、最近部署/联调；切换虚拟/真机部署模式；真机模式手动确认部署或联调；「打开对应会话」跳回 DSH 会话。
- 工作台顶部「经验与技能」标签页：列出 rapid-agent 知识库全部技能，默认选中经验技能 `abb-lessons`，展示技能元信息、来源文档与全文（前 2 万字）；并说明查看/修改方式（接口 `GET /api/skills`、`GET /api/skills/{id}/text`，磁盘 `rapid-agent\data\docs\abb-lessons\RAPID 实战避坑经验.md`）。
- 会话顶部「标准模式」预设标签旁显示精简状态标签（RAPID · 运行中/待部署 N/已完成/未连接 等），点击打开 RAPID 工作台；不再占用输入框下方空间。

- 预设 `RAPID 智能助手` 的具体工具与自动化由 `dsh-rapid-assistant` 提供；本包只负责界面。
- 需要本机 rapid-agent 服务运行在 `http://127.0.0.1:8760`。
- 桌面端页面运行在 `dsh-app://` 自定义协议下，直接 fetch `http://127.0.0.1:8760` 会被拦截；本包 Host 侧注册了同源代理 `GET/ALL /rapid-api/*` → `http://127.0.0.1:8760/*`（`webServer.register`，需要认证），客户端统一用相对路径 `/rapid-api`。
- DSH 客户端模块只扫描顶层 Loader 条目，因此本包单独注册 `rapid-assistant-ui` 行；修改 client.js / package.json 后需要重启 DSH 生效。
