# RAPID 智能助手（DeepSeek Harness 插件）

把本地 `rapid-agent` 的 ABB 机器人 RAPID 编程、部署与联调能力接入 DeepSeek Harness（DSH）。

## 目录结构

- `dsh-rapid-assistant/` — Host 插件：提供 `rapid_context`、`rapid_tool`、`rapid_deploy`、`rapid_test`、`rapid_mode` 5 个工具、RAPID 预设提示词与自动续行。
- `dsh-rapid-assistant-ui/` — 界面插件：会话顶栏状态标签、左侧栏「RAPID 助手」独立工作台（会话状态/部署/联调/技能库）、同源 `/rapid-api` 代理。

## 前置依赖

- 可用的 DeepSeek Harness（DSH）桌面端或 Web 版。
- 本地运行的 `rapid-agent` 服务（默认 `http://127.0.0.1:8760`），提供 `/api/dsh/*`、`/api/skills` 等桥接接口。
- 注意：本仓库只包含 DSH 插件（Host 与界面两部分），不包含 `rapid-agent` 后端本身。

## 安装

1. 启动 `rapid-agent` 服务，确认 `http://127.0.0.1:8760/api/health` 可访问。
2. 在 DSH 插件管理中使用 `install_bundle`，分别安装本仓库的两个子目录（使用本机绝对路径）：
   - `dsh-rapid-assistant`
   - `dsh-rapid-assistant-ui`
3. 重启 DeepSeek Harness，使 Host 工具清单与客户端界面模块生效。
4. 新建会话，选择代理预设「RAPID 智能助手」。

## 测试

需要 Node.js 22+（使用内置 `node --test`）。

```bash
cd dsh-rapid-assistant
node --test test/plugin.unit.test.mjs test/live.integration.test.mjs

cd ../dsh-rapid-assistant-ui
node --test test/client.test.mjs test/host.proxy.test.mjs
```

- `dsh-rapid-assistant/test/live.integration.test.mjs` 需要本机 `rapid-agent` 运行在 `http://127.0.0.1:8760`（可用 `RAPID_AGENT_URL` 覆盖）。
- 其余测试不依赖 `rapid-agent`。

## 说明

- 两个子包自带的 `README.md` 分别说明了工具、部署模式、真机确认规则与界面工作台细节。
- 快速验证：`node --check` 两个子包的 `index.js` / `client.js`，并确认 rapid-agent 健康检查返回 `{"ok":true}`。
