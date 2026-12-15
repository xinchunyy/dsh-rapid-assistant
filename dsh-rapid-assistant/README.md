# RAPID 智能助手（DeepSeek Harness 插件）

把本地 `rapid-agent` 的 ABB 机器人 RAPID 编程、部署、联调能力接入 DeepSeek Harness。

## 安装

1. 先启动 rapid-agent 服务（默认 `http://127.0.0.1:8760`）：
   ```powershell
   cd <你的 rapid-agent 目录>
   .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8760
   ```
2. 在本机 DSH 的插件管理里安装本目录（`install_bundle`，目标为这个目录的绝对路径）。
3. 重启 DeepSeek Harness（客户端 UI 与工具清单在启动时加载）。
4. 新开一个会话，选择代理预设「RAPID 智能助手」。

## 提供的工具

- `rapid_context`：读取当前会话对应的 rapid-agent 会话状态（任务、计划、分任务、验收、待部署草稿、待联调测试、待回答提问、当前控制器与部署模式）。
- `rapid_tool`：调用 rapid-agent 的 RAPID 工具（如 `list_controllers`、`select_controller`、`controller_status`、`list_modules`、`list_tasks`、`read_module_source`、`propose_module`、`propose_test`、`update_plan`、`define_acceptance`、`finish_task` 等）。虚拟模式下 `propose_module` / `propose_test` 会自动继续部署/启动联调。
- `rapid_deploy`：部署一个待确认草稿。虚拟模式直接部署；真机模式必须带 `confirm=true`（助手应先向你展示草稿并得到明确同意）。
- `rapid_test`：启动一张联调测试卡。虚拟模式自动启动；真机模式同样需要 `confirm=true`。
- `rapid_mode`：查询或切换部署模式。`virtual` = 虚拟控制器（自动部署 + 自动联调）；`real` = 真机（部署/联调必须人工确认）。

## 部署模式

- **virtual（虚拟控制器）**：`propose_module` / `propose_test` 登记后由插件自动调用部署/联调，不需要你点确认。
- **real（真机）**：`propose_module` / `propose_test` 只登记草稿；助手必须先把草稿和风险展示给你，得到你明确同意后才调用 `rapid_deploy(confirm=true)` / `rapid_test(confirm=true)`，否则不会上机。

模式保存在 rapid-agent 的设置里（`data/settings.json` 的 `deploy_mode`），在 DSH 里说「切到真机模式」即可调用 `rapid_mode` 切换，也可以在 rapid-agent 页面右上角的「部署模式」下拉框切换。

## 模拟真机模式

如果当前连接的是虚拟控制器，把模式切到 `real` 就是「真机流程模拟」（状态里 `simulated_real=true`）：控制器仍是虚拟的，但部署和联调都按真机规则走——助手只登记草稿/测试卡并等你明确同意，`confirm=true` 后才执行。这可以完整演练「真机模式」而不碰实体机器人；演练完切回 `virtual` 即恢复自动部署/自动联调。

每个 DSH 会话对应一个 rapid-agent 会话（按 session id 映射）。DSH 会话不会被 rapid-agent 的自动监测续跑，由 DSH 助手负责推进。

## 自动续行

插件监听会话状态：当一轮回复结束（`idle`）且 rapid-agent 的提示表明任务还没走完（有未完成计划、验收未通过或有待部署/待联调）时，会自动往该会话注入一条 `【RAPID 自动续行】` 消息让助手继续，直到任务完成或需要用户确认。

- 虚拟模式：自动续行、自动部署、自动联调。
- 真机模式：遇到待确认部署 / 待开始联调 / 待回答提问时停下，等你确认。
- 安全阀：同一状态连续 3 次没有进展、或单个会话自动续行累计 60 次后自动暂停；你手动发一条消息后计数重置。

## 独立工作台（UI）

界面已拆分为独立界面插件 `dsh-rapid-assistant-ui`（DSH 客户端模块只扫描顶层 Loader 条目，预设内的嵌套插件不会被客户端加载）。两个包都要安装并启用。该插件注册三个插槽：

- 会话顶栏状态标签（`conversation.session.header.actions`）：RAPID 预设的会话在「标准模式」标签旁显示「RAPID · 运行中 / 待部署 N / 待联调 N / 联调中 / 已完成 / 就绪 / 未连接」等状态，每 2.5 秒轮询 `/api/dsh/peek`（不会创建 rapid-agent 会话），点击可打开 RAPID 工作台。其他预设的会话不显示，也不发起请求。
- 侧栏入口（`sidebar.panellist`）：左侧栏「RAPID 助手」。
- RAPID 工作台（`main`）：
  - 「工作台」页：按 DSH 会话列出 RAPID 任务状态；查看总任务目标、验收进度、计划与分任务、待确认部署、待开始/运行中的联调、最近部署/联调记录、待回答问题；切换虚拟/真机部署模式；点击「立即部署」「确认部署」「开始联调」时调用 rapid-agent 的 `/api/dsh/deploy`、`/api/dsh/test`、`/api/dsh/mode`（带 `confirm=true`）；「打开对应会话」跳回 DSH 会话。
  - 「经验与技能」页：列出 rapid-agent 知识库的全部技能，默认选中经验技能 `abb-lessons`，展示技能元信息、来源文档与全文（前 2 万字）以及查看/修改方式。
- 桌面端页面运行在 `dsh-app://` 协议下，直接请求 `http://127.0.0.1:8760` 会被拦截；`dsh-rapid-assistant-ui` 的 Host 侧注册同源代理 `/rapid-api/*`（需要认证），客户端统一通过 `/rapid-api` 访问 rapid-agent。
