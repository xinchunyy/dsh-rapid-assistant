/**
 * RAPID 智能助手真实联调测试（针对本机运行中的 rapid-agent）。
 *
 * 运行方式：
 *   node --test test/live.integration.test.mjs
 * 可用环境变量 RAPID_AGENT_URL 指定服务地址，默认 http://127.0.0.1:8760。
 * 服务未启动时所有联调用例自动跳过，不制造误报。
 *
 * 约束：只对已有测试会话 dsh-mode-test 做只读调用和必然失败的校验请求，
 * 不修改部署模式、不部署模块、不启动联调、不创建新的映射会话。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const BASE = String(process.env.RAPID_AGENT_URL || 'http://127.0.0.1:8760').replace(/\/+$/, '')
const TEST_SESSION = 'dsh-mode-test'
const MISSING_SESSION = '__dsh_live_probe_missing_session__'
const JSON_HEADERS = { 'content-type': 'application/json' }

let health = null
try {
  const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3000) })
  health = await res.json()
} catch (err) {
  health = { ok: false, error: err && err.message ? err.message : String(err) }
}
const unavailable = health && health.ok && health.app === 'rapid-agent'
  ? false
  : `rapid-agent 未运行或不可用（${BASE}）：${health && (health.error || health.status) || '无响应'}`

const live = (name, fn) => test(name, { skip: unavailable }, fn)

async function call(path, init = {}) {
  const res = await fetch(BASE + path, init)
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = null
  }
  return { res, text, data }
}

function post(path, body) {
  return call(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
}

async function sessionIds(limit = 100) {
  const { data } = await call(`/api/dsh/sessions?limit=${limit}`)
  return (data && data.sessions ? data.sessions : []).map((s) => `${s.session_id}|${s.conv_id}`)
}

function mountPlugin() {
  const tools = new Map()
  const disposers = []
  let promptText = ''
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      section(section) {
        promptText = section.text || ''
        return () => {}
      },
    },
    on() {
      return () => {}
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
  }
  apply(ctx, { baseUrl: BASE, autoContinue: false })
  return {
    tools,
    promptText: () => promptText,
    dispose() {
      for (const dispose of disposers) dispose()
    },
  }
}

live('健康检查：服务返回 rapid-agent 与版本号', async () => {
  assert.equal(health.ok, true)
  assert.equal(health.app, 'rapid-agent')
  assert.equal(typeof health.version, 'string')
  assert.ok(health.version.length > 0)
})

live('会话列表：包含脱敏状态与自动推进建议', async () => {
  const { res, data } = await call('/api/dsh/sessions?limit=30')
  assert.equal(res.status, 200)
  assert.equal(data.ok, true)
  assert.ok(Array.isArray(data.sessions))
  assert.equal(typeof data.version, 'string')
  assert.ok(['virtual', 'real'].includes(data.deploy_mode))
  for (const s of data.sessions.slice(0, 5)) {
    assert.ok(s.session_id)
    assert.ok(s.conv_id)
    assert.ok(s.state && typeof s.state === 'object')
    assert.ok(s.advice && typeof s.advice === 'object')
    assert.equal(typeof s.advice.action, 'string')
  }
})

live('peek 未映射会话：exists=false、不创建会话、不污染列表', async () => {
  const before = await sessionIds()
  const { res, data } = await call(`/api/dsh/peek?session_id=${encodeURIComponent(MISSING_SESSION)}`)
  assert.equal(res.status, 200)
  assert.equal(data.ok, true)
  assert.equal(data.exists, false)
  assert.equal(data.advice.reason, 'no_session')
  assert.equal(data.advice.action, 'none')
  assert.equal(data.state, undefined)
  const after = await sessionIds()
  assert.deepEqual(after, before)
  assert.ok(!after.some((x) => x.startsWith(`${MISSING_SESSION}|`)))
})

live('GET state 缺少 session_id：400 与中文错误信息', async () => {
  const { res, data } = await call('/api/dsh/state')
  assert.equal(res.status, 400)
  assert.equal(data.ok, false)
  assert.match(data.error, /session_id 不能为空/)
})

live('CORS：允许本机 DSH 页面来源，拒绝外部来源', async () => {
  const allowedOrigin = 'http://127.0.0.1:55087'
  const good = await fetch(`${BASE}/api/dsh/state`, {
    method: 'OPTIONS',
    headers: { Origin: allowedOrigin, 'Access-Control-Request-Method': 'GET' },
  })
  assert.ok(good.status === 200 || good.status === 204, `预检状态码应为 200/204，实际 ${good.status}`)
  assert.equal(good.headers.get('access-control-allow-origin'), allowedOrigin)

  const bad = await fetch(`${BASE}/api/dsh/state`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
  })
  assert.notEqual(bad.headers.get('access-control-allow-origin'), 'https://evil.example')
})

live('部署模式接口：非法模式直接返回失败，不改变全局模式', async () => {
  const beforeSessions = await sessionIds()
  const beforeMode = (await call('/api/dsh/sessions?limit=1')).data.deploy_mode
  const { data } = await post('/api/dsh/mode', { session_id: MISSING_SESSION, mode: 'bogus' })
  assert.equal(data.ok, false)
  assert.match(data.error, /virtual 或 real/)
  const afterMode = (await call('/api/dsh/sessions?limit=1')).data.deploy_mode
  assert.equal(afterMode, beforeMode)
  const afterSessions = await sessionIds()
  assert.deepEqual(afterSessions, beforeSessions)
})

live('经验与技能接口：经验文本可读，技能列表与技能全文可读', async () => {
  const exp = await call('/api/dsh/experience')
  assert.equal(exp.data.ok, true)
  assert.equal(typeof exp.data.experience, 'string')
  assert.ok(exp.data.experience.length > 0)

  const skills = await call('/api/skills')
  assert.equal(skills.data.ok, true)
  assert.ok(Array.isArray(skills.data.skills))
  assert.ok(skills.data.skills.length > 0)
  for (const s of skills.data.skills.slice(0, 5)) {
    assert.ok(s.id)
    assert.equal(typeof s.name, 'string')
  }

  const lesson = skills.data.skills.find((s) => s.id === 'abb-lessons') || skills.data.skills[0]
  const text = await call(`/api/skills/${encodeURIComponent(lesson.id)}/text?limit=2000`)
  assert.equal(text.data.ok, true)
  assert.equal(text.data.skill.id, lesson.id)
  assert.equal(typeof text.data.text, 'string')
  assert.ok(text.data.text.length > 0)
  assert.equal(typeof text.data.truncated, 'boolean')
})

live('已映射测试会话：state / run 只读调用成功，伪 ID 操作安全失败', async () => {
  const peek = await call(`/api/dsh/peek?session_id=${encodeURIComponent(TEST_SESSION)}`)
  assert.equal(peek.data.ok, true)
  if (!peek.data.exists) return // 该测试会话不存在时跳过后续依赖项

  const sid = TEST_SESSION
  const convId = peek.data.conv_id
  const state = await call(`/api/dsh/state?session_id=${encodeURIComponent(sid)}`)
  assert.equal(state.data.ok, true)
  assert.equal(state.data.conv_id, convId)
  assert.equal(state.data.state.conv_id, convId)
  assert.ok(['virtual', 'real'].includes(state.data.state.deploy_mode))
  assert.ok(state.data.state.controller && typeof state.data.state.controller === 'object')

  const emptyRun = await post('/api/dsh/run', { session_id: sid, tool: '', arguments: {} })
  assert.equal(emptyRun.data.ok, false)
  assert.match(emptyRun.data.error, /tool 不能为空/)

  const run = await post('/api/dsh/run', { session_id: sid, tool: 'get_task_state', arguments: {} })
  assert.equal(run.data.ok, true)
  assert.equal(run.data.result.ok, true)
  assert.equal(run.data.state.conv_id, convId)

  const dep = await post('/api/dsh/deploy', { session_id: sid, deployment_id: 'dep_live_probe_missing' })
  assert.equal(dep.data.ok, false)
  assert.match(dep.data.error, /部署记录不存在/)

  const tx = await post('/api/dsh/test', { session_id: sid, test_id: 'test_live_probe_missing' })
  assert.equal(tx.data.ok, false)
  assert.match(tx.data.error, /测试记录不存在/)

  const emptyDeploy = await post('/api/dsh/deploy', { session_id: '', deployment_id: 'x' })
  assert.equal(emptyDeploy.res.status, 400)
  assert.match(emptyDeploy.data.error, /session_id 不能为空/)
})

live('主机插件真实联调：工具注册、状态读取、只读工具调用、安全失败', async () => {
  const peek = await call(`/api/dsh/peek?session_id=${encodeURIComponent(TEST_SESSION)}`)
  if (!peek.data || !peek.data.exists) return // 没有可用测试会话时跳过
  const convId = peek.data.conv_id

  const mounted = mountPlugin()
  try {
    assert.match(mounted.promptText(), /rapid_context/)
    for (const toolName of ['rapid_context', 'rapid_tool', 'rapid_mode', 'rapid_deploy', 'rapid_test']) {
      assert.ok(mounted.tools.has(toolName), `缺少工具 ${toolName}`)
    }
    assert.equal(mounted.tools.size, 5)
    const exec = { agent: { id: TEST_SESSION } }

    const context = await mounted.tools.get('rapid_context').execute({}, exec)
    assert.match(context, /rapid-agent 会话：/)
    assert.ok(context.includes(convId))
    assert.match(context, /部署模式：(virtual|real)/)
    assert.match(context, /控制器：/)

    const modeText = await mounted.tools.get('rapid_mode').execute({}, exec)
    assert.match(modeText, /^当前部署模式：(virtual|real)/)

    const runText = await mounted.tools.get('rapid_tool').execute(
      { name: 'list_capabilities', arguments: {} },
      exec,
    )
    assert.ok(runText.length <= 30000 + 100, '插件文本输出应被限制在 30000 字符附近')
    const runOut = JSON.parse(runText)
    assert.equal(runOut.tool, 'list_capabilities')
    assert.equal(runOut.result.ok, true)
    assert.ok(Array.isArray(runOut.result.capabilities))
    assert.ok(runOut.result.capabilities.length > 0)
    assert.equal(runOut.state.conv_id, convId)

    const depText = await mounted.tools.get('rapid_deploy').execute(
      { deployment_id: 'dep_live_probe_missing' },
      exec,
    )
    const depOut = JSON.parse(depText)
    assert.equal(depOut.ok, false)
    assert.match(depOut.error, /部署记录不存在/)

    const testText = await mounted.tools.get('rapid_test').execute(
      { test_id: 'test_live_probe_missing' },
      exec,
    )
    const testOut = JSON.parse(testText)
    assert.equal(testOut.ok, false)
  } finally {
    mounted.dispose()
  }
})
