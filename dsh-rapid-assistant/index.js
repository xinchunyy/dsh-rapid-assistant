/**
 * RAPID 智能助手 DSH 插件（Host-only）。
 *
 * 通过本机 HTTP 调用 rapid-agent 的 /api/dsh/* 桥接接口：
 *   - 一个 DSH 会话对应一个 rapid-agent 会话（由 session id 映射）
 *   - rapid_tool 透传 rapid-agent 的 40+ 个 RAPID 工具
 *   - 虚拟模式：propose_module / propose_test 成功后自动部署 / 自动联调
 *   - 真机模式：必须调用方带 confirm=true（助手先向用户确认）才部署/联调
 */

import { randomUUID } from 'node:crypto'
import { adviceFingerprint, buildContinuationText, buildUserMessage, isAutoAction } from './automation.js'

export const name = 'rapid-assistant'
export const inject = ['tools', 'systemPrompt']

const REQUIREMENT_TEXT = `你正在使用 RAPID 智能助手（ABB IRC5 / RobotWare 6.x）。工作规则：
1. 每次开始或进入新阶段先调用 rapid_context，了解任务目标、计划、分任务、验收项、待部署草稿、待联调测试、控制器与部署模式，以及经验技能（历次踩坑复盘，必须逐条对照遵守）。
2. 用 rapid_tool 调用 RAPID 专用工具。常见流程：list_controllers → select_controller → controller_status / list_modules / list_tasks → read_module_source → propose_module →（虚拟模式自动部署）→ propose_test →（虚拟模式自动联调）→ check_acceptance → finish_task。
3. propose_module / propose_test 在虚拟模式（deploy_mode=virtual）下会自动继续部署/联调，结果直接包含在 rapid_tool 的返回里；真实机器人（deploy_mode=real）不会自动执行：收到 manual_confirmation 时，先把草稿/测试卡内容完整展示给用户，等用户明确回复「确认部署」/「确认联调」后才调用 rapid_deploy(confirm=true) / rapid_test(confirm=true)（用户没有明确同意前，绝不能传 confirm=true）。部署模式可用 rapid_mode 工具查询或切换；在虚拟控制器上切到 real 就是真机流程模拟（simulated_real）。真实机器人不要切到 virtual。
4. 本会话不会被 rapid-agent 的后台监测续跑，你是唯一驱动者：同一轮内尽量把工具调用闭环（检查状态 → 执行 → 验证），不要问用户「要不要继续」，也不要让用户去点 rapid-agent 页面上的部署卡。回合结束时如果计划还没走完，插件会自动注入一条「【RAPID 自动续行】」消息让你继续；你不需要为续行做任何准备。真机模式下待部署/待联调/待提问会停下等用户确认，用户确认后再继续。
5. 写 RAPID 代码必须遵守 rapid-agent 的规则：T_ROB1 只能用运动指令；跨任务共享变量用 GLOBAL PERS；模块名不与既有冲突；失败先读错误与事件日志再改，不要重复提交同一份代码。
6. 面向用户的自然语言一律使用简体中文。`

const TOOL_NAMES = [
  'get_task_state', 'set_goal', 'update_plan', 'define_subtasks', 'define_acceptance',
  'check_acceptance', 'ask_user', 'finish_task', 'discover_controllers', 'list_controllers',
  'select_controller', 'controller_status', 'inspect_profinet', 'prepare_profinet_io',
  'inspect_ethernetip', 'read_ask_attachment', 'prepare_ethernetip_io', 'list_modules',
  'list_tasks', 'activate_task', 'unload_module', 'check_alarms', 'read_signals',
  'prepare_internal_io', 'robot_position', 'read_variables', 'read_module_file',
  'import_module', 'read_module_source', 'propose_module', 'propose_test', 'list_harnesses',
  'create_harness', 'search_rapid_docs', 'web_search', 'fetch_url', 'explain_rapid_error',
  'remember', 'recall_memory', 'record_lesson', 'list_capabilities', 'read_active_tool',
  'read_active_wobj', 'read_speed_ratio', 'set_speed_ratio',
]

function baseUrl(config) {
  return String((config && config.baseUrl) || process.env.RAPID_AGENT_URL || 'http://127.0.0.1:8760').replace(/\/+$/, '')
}

async function api(config, method, path, body) {
  const url = baseUrl(config) + path
  let res
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout ? AbortSignal.timeout(180000) : undefined,
    })
  } catch (err) {
    return { ok: false, error: `无法连接 rapid-agent（${url}）：${err && err.message ? err.message : err}` }
  }
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = { ok: false, error: `HTTP ${res.status}：${text.slice(0, 500)}` }
  }
  if (!res.ok && data && data.ok !== false) {
    data = { ok: false, status: res.status, error: data.error || data.detail || `HTTP ${res.status}` }
  }
  return data
}

function sessionOf(exec) {
  const id = exec && exec.agent ? exec.agent.id : undefined
  return id === undefined || id === null ? '' : String(id)
}

function clip(text, limit = 30000) {
  const s = String(text ?? '')
  return s.length > limit ? s.slice(0, limit) + `\n…（已截断，原长度 ${s.length}）` : s
}

function jsonText(value) {
  try {
    return clip(JSON.stringify(value, null, 2))
  } catch {
    return clip(String(value))
  }
}

function formatState(state) {
  if (!state || typeof state !== 'object') return '（没有会话状态）'
  const lines = []
  lines.push(`rapid-agent 会话：${state.conv_id || '未知'}`)
  const mode = state.deploy_mode === 'virtual'
    ? 'virtual（虚拟控制器：自动部署 + 自动联调）'
    : 'real（真机：部署和联调必须用户确认）'
  lines.push(`部署模式：${mode}`)
  const ctrl = state.controller || {}
  if (ctrl.configured) {
    lines.push(`控制器：${ctrl.name || ''} ${ctrl.host || ''}:${ctrl.port || ''}  虚拟=${ctrl.virtual === true ? '是' : ctrl.virtual === false ? '否' : '未知'}`)
  } else {
    lines.push('控制器：未选择（先用 rapid_tool 调 discover_controllers / select_controller）')
  }
  if (state.simulated_real) {
    lines.push('当前为真机流程模拟：控制器实际是虚拟控制器，但按真机模式运行（部署/联调必须用户确认）。')
  }
  const task = state.task
  if (task) {
    lines.push(`任务：${task.objective || ''}（状态 ${task.status || '未知'}，验收 ${task.acceptance_passed ?? 0}/${task.acceptance_total ?? 0}）`)
  } else {
    lines.push('任务：暂无（可用 rapid_tool 调 set_goal 建立目标）')
  }
  const plan = state.plan
  if (plan && Array.isArray(plan.items) && plan.items.length) {
    lines.push(`计划 v${plan.version ?? '?'}：`)
    for (const it of plan.items) {
      lines.push(`  - [${it.status || 'pending'}] ${it.step || it.title || it.text || JSON.stringify(it)}`)
    }
  } else {
    lines.push('计划：暂无')
  }
  const subs = state.subtasks || []
  if (subs.length) {
    lines.push(`分任务（${subs.length}）：`)
    for (const s of subs) lines.push(`  - [${s.status || 'pending'}] ${s.title || s.id}`)
  }
  const deps = state.pending_deployments || []
  if (deps.length) {
    lines.push(`待部署草稿（${deps.length}）：`)
    for (const d of deps) {
      lines.push(`  - ${d.module} → ${d.task || '?'}（deployment_id=${d.deployment_id}，校验=${d.validation_ok ? '通过' : '不通过'}）`)
    }
  }
  const tests = state.pending_tests || []
  if (tests.length) {
    lines.push(`待开始联调（${tests.length}）：`)
    for (const t of tests) {
      lines.push(`  - test_id=${t.id} 模块=${t.module || '?'} 级别=${t.level || '?'} 例程=${t.routine || '?'}`)
    }
  }
  const asks = state.open_asks || []
  if (asks.length) {
    lines.push(`待回答提问（${asks.length}）：`)
    for (const a of asks) lines.push(`  - ask_id=${a.id}：${a.question || ''}`)
  }
  return lines.join('\n')
}

function textResult(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : jsonText(value) }]
}

export function apply(ctx, config) {
  const autoEnabled = !config || config.autoContinue !== false
  const autoMaxRepeats = Number((config && config.autoMaxRepeats) || 3)
  const autoMaxTotal = Number((config && config.autoMaxTotal) || 60)
  const autoDelayMs = Number((config && config.autoDelayMs) || 1500)
  const runtimes = new Map()

  const logAuto = (sid, message) => {
    try {
      const logger = ctx.logger
      if (logger && typeof logger.info === 'function') logger.info(`[rapid-assistant] ${sid}: ${message}`)
      else console.log(`[rapid-assistant] ${sid}: ${message}`)
    } catch { /* ignore */ }
  }

  const runtimeOf = (sid) => {
    let rt = runtimes.get(sid)
    if (!rt) {
      rt = {
        timer: null, busy: false, justInjected: false,
        autoCount: 0, sameFp: '', sameCount: 0, paused: false, reason: '',
      }
      runtimes.set(sid, rt)
    }
    return rt
  }

  const resetRuntime = (rt) => {
    rt.autoCount = 0
    rt.sameFp = ''
    rt.sameCount = 0
    rt.paused = false
    rt.reason = ''
  }

  const clearTimer = (rt) => {
    if (rt.timer) {
      clearTimeout(rt.timer)
      rt.timer = null
    }
  }

  const schedule = (sid, agent, rt, delayMs) => {
    if (!autoEnabled) return
    if (rt.timer) clearTimeout(rt.timer)
    const delay = Math.max(200, Math.min(Number(delayMs) || autoDelayMs, 60000))
    rt.timer = setTimeout(() => {
      rt.timer = null
      void tick(sid, agent, rt)
    }, delay)
  }

  const tick = async (sid, agent, rt) => {
    if (rt.busy) return
    rt.busy = true
    try {
      if (!agent || agent.status !== 'idle') return
      const data = await api(config, 'GET', `/api/dsh/peek?session_id=${encodeURIComponent(sid)}`)
      if (!data || !data.ok || !data.exists) return
      const advice = data.advice || {}
      const action = String(advice.action || 'none')
      if (!isAutoAction(advice) && action !== 'wait' && action !== 'wait_tests') return

      if (action === 'wait') {
        schedule(sid, agent, rt, (Number(advice.retry_after_s) || 5) * 1000)
        return
      }
      if (action === 'wait_tests') {
        schedule(sid, agent, rt, 3000)
        return
      }
      if (rt.paused) return

      if (action === 'deploy') {
        const depId = (advice.deployment_ids || [])[0]
        if (!depId) return
        const res = await api(config, 'POST', '/api/dsh/deploy', { session_id: sid, deployment_id: depId })
        logAuto(sid, `自动部署 ${depId}：${res && res.ok ? '成功' : `失败 ${res && (res.error || res.message) || ''}`}`)
        if (res && res.ok) rt.autoCount += 1
        schedule(sid, agent, rt, 1200)
        return
      }

      if (action === 'test') {
        const testId = (advice.test_ids || [])[0]
        if (!testId) return
        const res = await api(config, 'POST', '/api/dsh/test', { session_id: sid, test_id: testId })
        logAuto(sid, `自动联调 ${testId}：${res && res.ok ? '已开始' : `失败 ${res && (res.error || res.message) || ''}`}`)
        if (res && res.ok) rt.autoCount += 1
        schedule(sid, agent, rt, 2500)
        return
      }

      if (action === 'continue') {
        const fp = adviceFingerprint(advice, data.state)
        if (fp === rt.sameFp) rt.sameCount += 1
        else {
          rt.sameFp = fp
          rt.sameCount = 0
        }
        if (rt.sameCount > autoMaxRepeats || rt.autoCount >= autoMaxTotal) {
          rt.paused = true
          rt.reason = rt.sameCount > autoMaxRepeats ? '连续自动续行没有进展' : '自动续行达到上限'
          logAuto(sid, `已暂停自动续行：${rt.reason}`)
          return
        }
        if (agent.status !== 'idle') return
        const inbox = agent.inbox
        if (inbox && ((inbox.nextTurn && inbox.nextTurn.length) || (inbox.nextStep && inbox.nextStep.length))) {
          schedule(sid, agent, rt, 2000)
          return
        }
        const text = buildContinuationText(advice)
        const message = buildUserMessage(randomUUID(), text)
        rt.justInjected = true
        rt.autoCount += 1
        try {
          agent.followup(message)
          logAuto(sid, `自动续行第 ${rt.autoCount} 次（${advice.reason || 'continue'}）`)
        } catch (err) {
          rt.justInjected = false
          try { rt.autoCount = Math.max(0, rt.autoCount - 1) } catch { /* ignore */ }
          logAuto(sid, `注入续行消息失败：${err && err.message ? err.message : err}`)
        }
      }
    } catch { /* 自动续行失败不影响正常对话 */ } finally {
      rt.busy = false
    }
  }

  ctx.effect(() => {
    if (!autoEnabled) return () => {}
    const dispose = ctx.on('agent/status', (payload) => {
      const agent = payload && payload.agent
      if (!agent) return
      const sid = String(agent.id || '')
      if (!sid) return
      const rt = runtimeOf(sid)
      if (payload.status === 'running') {
        if (!rt.justInjected) resetRuntime(rt)
        rt.justInjected = false
        clearTimer(rt)
        return
      }
      if (payload.status === 'idle') {
        if (rt.justInjected) rt.justInjected = false
        schedule(sid, agent, rt, autoDelayMs)
      }
    })
    return () => {
      try { dispose && dispose() } catch { /* ignore */ }
      for (const rt of runtimes.values()) clearTimer(rt)
      runtimes.clear()
    }
  }, 'rapid-assistant: auto continue')

  const register = (tool) => {
    const dispose = ctx.tools.register(tool)
    return () => {
      try { dispose && dispose() } catch { /* ignore */ }
    }
  }

  ctx.effect(() => register({
    name: 'rapid_context',
    description: '读取当前 DSH 会话对应的 rapid-agent 状态：任务目标、计划、分任务、验收进度、待部署草稿、待开始联调、待回答提问、当前控制器与部署模式（virtual=自动部署 / real=需人工确认）。每次开始任务或进入新阶段前先调用。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) { return textResult(value) },
    },
    async execute(_args, exec) {
      const sid = sessionOf(exec)
      if (!sid) return '错误：缺少当前会话 session id，无法同步 rapid-agent 会话状态。'
      const data = await api(config, 'GET', `/api/dsh/state?session_id=${encodeURIComponent(sid)}`)
      if (!data.ok) return `读取 rapid-agent 状态失败：${data.error || '未知错误'}`
      let text = formatState(data.state)
      const exp = await api(config, 'GET', '/api/dsh/experience')
      if (exp && exp.ok && exp.experience) {
        text += '\n\n【RAPID 经验技能（历次踩坑复盘，每轮必读；动手前逐条对照，严禁重复犯错）】\n' + exp.experience
      }
      return text
    },
  }))

  ctx.effect(() => register({
    name: 'rapid_tool',
    description: '调用 rapid-agent 的 RAPID 专用工具（ABB 控制器与 RAPID 参数/部署/联调/计划/验收等）。name 传 rapid-agent 工具名，arguments 传该工具的参数对象。常用工具：list_controllers、select_controller、controller_status、list_modules、list_tasks、activate_task、read_module_source、read_module_file、read_variables、propose_module、propose_test、update_plan、define_subtasks、define_acceptance、check_acceptance、ask_user、finish_task。虚拟模式下 propose_module/propose_test 会自动继续部署/启动联调。',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: `rapid-agent 工具名。可用：${TOOL_NAMES.join('、')}`,
        },
        arguments: {
          type: 'object',
          description: '传给该工具的 JSON 参数对象；没有参数时传 {}。',
          additionalProperties: true,
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) { return textResult(value) },
    },
    async execute(args, exec) {
      const sid = sessionOf(exec)
      if (!sid) return '错误：缺少当前会话 session id。'
      const toolName = String((args && args.name) || '').trim()
      if (!toolName) return '错误：name 不能为空。'
      const toolArgs = (args && args.arguments && typeof args.arguments === 'object') ? args.arguments : {}
      const data = await api(config, 'POST', '/api/dsh/run', { session_id: sid, tool: toolName, arguments: toolArgs })
      if (!data.ok) return `rapid-agent 工具 ${toolName} 调用失败：${data.error || '未知错误'}`
      const result = data.result || {}
      let state = data.state
      const auto = {}

      // 虚拟模式：propose_module / propose_test 成功后直接继续部署 / 自动联调
      const modeVirtual = state && state.deploy_mode === 'virtual'
      if (modeVirtual && toolName === 'propose_module' && result.deployment_id) {
        const dep = await api(config, 'POST', '/api/dsh/deploy', { session_id: sid, deployment_id: result.deployment_id })
        auto.deploy = dep
      }
      if (modeVirtual && toolName === 'propose_test' && result.test_id) {
        const tx = await api(config, 'POST', '/api/dsh/test', { session_id: sid, test_id: result.test_id })
        auto.test = tx
      }
      let manualConfirm = null
      if (!modeVirtual && toolName === 'propose_module' && result && result.deployment_id) {
        manualConfirm = {
          kind: 'deploy',
          needs_user_confirmation: true,
          deployment_id: result.deployment_id,
          message: '真机模式：草稿已登记但未部署。请把模块名、任务、改动内容和风险展示给用户，等用户明确同意后再调用 rapid_deploy(deployment_id, confirm=true)。',
        }
      }
      if (!modeVirtual && toolName === 'propose_test' && result && result.test_id) {
        manualConfirm = {
          kind: 'test',
          needs_user_confirmation: true,
          test_id: result.test_id,
          message: '真机模式：测试卡已登记但未启动。请把测试卡内容展示给用户，等用户明确同意后再调用 rapid_test(test_id, confirm=true)。',
        }
      }
      if (auto.deploy || auto.test) {
        const latest = await api(config, 'GET', `/api/dsh/state?session_id=${encodeURIComponent(sid)}`)
        if (latest.ok) state = latest.state
      }

      const out = {
        tool: toolName,
        result,
        auto_continued: auto,
        state: state || null,
      }
      if (manualConfirm) out.manual_confirmation = manualConfirm
      return jsonText(out)
    },
  }))

  ctx.effect(() => register({
    name: 'rapid_mode',
    description: '读取或切换 RAPID 部署模式。不传 mode 时只查询；mode=virtual 表示虚拟控制器（自动部署 + 自动联调），mode=real 表示真机（部署和联调必须由用户明确同意后人工确认）。',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['virtual', 'real'],
          description: '要切换到的部署模式；不传则只查询当前模式。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) { return textResult(value) },
    },
    async execute(args, exec) {
      const sid = sessionOf(exec)
      if (!sid) return '错误：缺少当前会话 session id。'
      const wanted = args && args.mode ? String(args.mode) : ''
      if (!wanted) {
        const st = await api(config, 'GET', `/api/dsh/state?session_id=${encodeURIComponent(sid)}`)
        if (!st.ok) return `读取部署模式失败：${st.error || '未知错误'}`
        return `当前部署模式：${st.state && st.state.deploy_mode === 'virtual' ? 'virtual（虚拟控制器，自动部署/自动联调）' : 'real（真机，需人工确认部署/联调）'}`
      }
      if (wanted !== 'virtual' && wanted !== 'real') return '错误：mode 只能是 virtual 或 real。'
      const data = await api(config, 'POST', '/api/dsh/mode', { session_id: sid, mode: wanted })
      return jsonText(data)
    },
  }))

  ctx.effect(() => register({
    name: 'rapid_deploy',
    description: '部署一张待确认的 RAPID 模块草稿（先由 rapid_tool 调 propose_module 登记，拿到 deployment_id）。虚拟模式（deploy_mode=virtual）直接部署；真机模式（deploy_mode=real）必须先把草稿内容展示给用户并取得明确同意，再用 confirm=true 调用。',
    parameters: {
      type: 'object',
      properties: {
        deployment_id: { type: 'string', description: 'propose_module 返回的 deployment_id' },
        confirm: { type: 'boolean', description: '真机模式下必须由用户明确同意后传 true；虚拟模式可不传' },
      },
      required: ['deployment_id'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) { return textResult(value) },
    },
    async execute(args, exec) {
      const sid = sessionOf(exec)
      if (!sid) return '错误：缺少当前会话 session id。'
      const deploymentId = String((args && args.deployment_id) || '').trim()
      if (!deploymentId) return '错误：deployment_id 不能为空。'
      const data = await api(config, 'POST', '/api/dsh/deploy', {
        session_id: sid, deployment_id: deploymentId, confirm: args && args.confirm === true,
      })
      return jsonText(data)
    },
  }))

  ctx.effect(() => register({
    name: 'rapid_test',
    description: '启动一张 RAPID 联调测试卡（先由 rapid_tool 调 propose_test 登记，拿到 test_id）。虚拟模式直接启动；真机模式必须先把测试卡内容展示给用户并取得明确同意，再用 confirm=true 调用。',
    parameters: {
      type: 'object',
      properties: {
        test_id: { type: 'string', description: 'propose_test 返回的 test_id' },
        confirm: { type: 'boolean', description: '真机模式下必须由用户明确同意后传 true；虚拟模式可不传' },
      },
      required: ['test_id'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) { return textResult(value) },
    },
    async execute(args, exec) {
      const sid = sessionOf(exec)
      if (!sid) return '错误：缺少当前会话 session id。'
      const testId = String((args && args.test_id) || '').trim()
      if (!testId) return '错误：test_id 不能为空。'
      const st = await api(config, 'GET', `/api/dsh/state?session_id=${encodeURIComponent(sid)}`)
      if (!st.ok) return `读取 rapid-agent 状态失败：${st.error || '未知错误'}`
      if (st.state && st.state.deploy_mode !== 'virtual' && !(args && args.confirm === true)) {
        return jsonText({
          ok: false,
          needs_confirm: true,
          message: '真机模式：请先把这张联调测试卡的内容展示给用户，得到明确同意后再调用 rapid_test 并传 confirm=true。',
          test_id: testId,
        })
      }
      const data = await api(config, 'POST', '/api/dsh/test', {
        session_id: sid, test_id: testId, confirm: args && args.confirm === true,
      })
      return jsonText(data)
    },
  }))

  ctx.effect(() => {
    const dispose = ctx.systemPrompt.section({
      name: 'rapid-assistant',
      order: 500,
      text: REQUIREMENT_TEXT,
    })
    return () => {
      try { dispose && dispose() } catch { /* ignore */ }
    }
  })
}
