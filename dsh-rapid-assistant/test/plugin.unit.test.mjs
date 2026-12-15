/**
 * dsh-rapid-assistant 主机插件单元测试（不连接真实 rapid-agent / 不启动 DSH）。
 *
 * 运行：node --test dsh-rapid-assistant/test/plugin.unit.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name as pluginName, inject as pluginInject } from '../index.js'
import {
  adviceFingerprint,
  buildContinuationText,
  buildUserMessage,
  isAutoAction,
} from '../automation.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function makeCtx() {
  const tools = new Map()
  const effects = []
  const sections = []
  const listeners = new Map()
  const logs = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
      return dispose
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {}
      },
    },
    on(event, handler) {
      listeners.set(event, handler)
      return () => listeners.delete(event)
    },
    logger: { info: (line) => logs.push(String(line)) },
  }
  return {
    ctx,
    tools,
    effects,
    sections,
    listeners,
    logs,
    tool: (toolName) => tools.get(toolName),
    emitStatus(status, agent) {
      const handler = listeners.get('agent/status')
      if (handler) handler({ status, agent })
    },
    disposeAll() {
      for (const dispose of effects) {
        try { if (typeof dispose === 'function') dispose() } catch { /* ignore */ }
      }
    },
  }
}

function makeFetch(routes, { log = [] } = {}) {
  const original = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const method = String(init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(init.body) : undefined
    const query = Object.fromEntries(u.searchParams.entries())
    log.push({ method, path: u.pathname, query, body })
    const key = `${method} ${u.pathname}`
    const handler = routes[key] || routes[u.pathname]
    if (!handler) throw new Error(`unexpected fetch ${key}`)
    const value = typeof handler === 'function' ? await handler({ method, path: u.pathname, query, body, log }) : handler
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(value) },
    }
  }
  return {
    calls: log,
    restore() { globalThis.fetch = original },
  }
}

const exec = { agent: { id: 'sid-test' } }

const richState = {
  conv_id: 'conv-1',
  deploy_mode: 'virtual',
  simulated_real: false,
  controller: { configured: true, name: 'Controller21', host: '127.0.0.1', port: 58850, virtual: true },
  task: { objective: '自检任务', status: 'doing', acceptance_passed: 1, acceptance_total: 3 },
  plan: { version: 2, items: [{ status: 'done', title: '第一步' }, { status: 'pending', title: '第二步' }] },
  subtasks: [{ id: 's1', title: '子任务一', status: 'done' }],
  pending_deployments: [
    { deployment_id: 'dep1', module: 'M.mod', task: 'T_ROB1', validation_ok: true },
    { deployment_id: 'dep2', module: 'Bad.mod', validation_ok: false },
  ],
  pending_tests: [{ id: 't1', module: 'M', level: 'smoke', routine: 'main' }],
  open_asks: [{ id: 'a1', question: '选哪个？' }],
}

test('插件注册：5 个工具、systemPrompt 段落、agent/status 监听', () => {
  const h = makeCtx()
  apply(h.ctx, { autoDelayMs: 200 })
  try {
    assert.equal(pluginName, 'rapid-assistant')
    assert.deepEqual(pluginInject, ['tools', 'systemPrompt'])
    assert.deepEqual([...h.tools.keys()].sort(), [
      'rapid_context', 'rapid_deploy', 'rapid_mode', 'rapid_test', 'rapid_tool',
    ])
    for (const tool of h.tools.values()) {
      assert.equal(typeof tool.execute, 'function')
      assert.equal(typeof tool.description, 'string')
      assert.deepEqual(tool.output.render({}, '文本'), [{ type: 'text', text: '文本' }])
    }
    assert.equal(h.sections.length, 1)
    assert.equal(h.sections[0].name, 'rapid-assistant')
    assert.equal(h.sections[0].order, 500)
    assert.match(h.sections[0].text, /每次开始或进入新阶段先调用 rapid_context/)
    assert.ok(h.listeners.has('agent/status'))
  } finally {
    h.disposeAll()
  }
})

test('rapid_context：格式化完整状态并附经验技能', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'GET /api/dsh/state': { ok: true, state: richState },
    'GET /api/dsh/experience': { ok: true, experience: '经验第一条' },
  })
  apply(h.ctx, {})
  try {
    const out = await h.tool('rapid_context').execute({}, exec)
    assert.match(out, /rapid-agent 会话：conv-1/)
    assert.match(out, /部署模式：virtual（虚拟控制器：自动部署 \+ 自动联调）/)
    assert.match(out, /控制器：Controller21 127\.0\.0\.1:58850  虚拟=是/)
    assert.match(out, /任务：自检任务（状态 doing，验收 1\/3）/)
    assert.match(out, /计划 v2：/)
    assert.match(out, /- \[done\] 第一步/)
    assert.match(out, /分任务（1）：/)
    assert.match(out, /- \[done\] 子任务一/)
    assert.match(out, /待部署草稿（2）：/)
    assert.match(out, /M\.mod → T_ROB1（deployment_id=dep1，校验=通过）/)
    assert.match(out, /Bad\.mod → \?（deployment_id=dep2，校验=不通过）/)
    assert.match(out, /待开始联调（1）：/)
    assert.match(out, /test_id=t1 模块=M 级别=smoke 例程=main/)
    assert.match(out, /待回答提问（1）：/)
    assert.match(out, /ask_id=a1：选哪个？/)
    assert.match(out, /【RAPID 经验技能[^\n]*】\n经验第一条/)
    assert.equal(f.calls.length, 2)
    assert.equal(f.calls[0].path, '/api/dsh/state')
    assert.equal(f.calls[0].query.session_id, 'sid-test')
    assert.equal(f.calls[1].path, '/api/dsh/experience')
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_context：真机流程模拟、未选控制器与缺 session id / 服务不可用', async () => {
  const h = makeCtx()
  let state = {
    conv_id: 'conv-2', deploy_mode: 'real', simulated_real: true,
    controller: { configured: false }, task: null, plan: null, subtasks: [],
    pending_deployments: [], pending_tests: [], open_asks: [],
  }
  let networkDown = false
  const f = makeFetch({
    'GET /api/dsh/state': () => {
      if (networkDown) throw new Error('connect ECONNREFUSED')
      return { ok: true, state }
    },
    'GET /api/dsh/experience': () => ({ ok: true, experience: '' }),
  })
  apply(h.ctx, {})
  try {
    let out = await h.tool('rapid_context').execute({}, exec)
    assert.match(out, /部署模式：real（真机：部署和联调必须用户确认）/)
    assert.match(out, /控制器：未选择/)
    assert.match(out, /当前为真机流程模拟/)
    assert.match(out, /任务：暂无/)
    assert.match(out, /计划：暂无/)

    assert.match(await h.tool('rapid_context').execute({}, {}), /错误：缺少当前会话 session id/)
    networkDown = true
    out = await h.tool('rapid_context').execute({}, exec)
    assert.match(out, /读取 rapid-agent 状态失败：无法连接 rapid-agent/)
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_tool：普通工具透传参数与结果', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'POST /api/dsh/run': ({ body }) => ({
      ok: true,
      result: { ok: true, echoed: body.arguments },
      state: { deploy_mode: 'virtual', task: null },
    }),
  })
  apply(h.ctx, {})
  try {
    const out = await h.tool('rapid_tool').execute(
      { name: 'list_controllers', arguments: { keyword: 'Controller' } }, exec)
    const parsed = JSON.parse(out)
    assert.equal(parsed.tool, 'list_controllers')
    assert.deepEqual(parsed.result.echoed, { keyword: 'Controller' })
    assert.equal(parsed.state.deploy_mode, 'virtual')
    assert.equal(f.calls.length, 1) // 只有 run 一次；自动部署/联调未触发
    assert.deepEqual(f.calls[0].body, {
      session_id: 'sid-test', tool: 'list_controllers', arguments: { keyword: 'Controller' },
    })
    assert.match(await h.tool('rapid_tool').execute({}, exec), /错误：name 不能为空/)
    assert.match(await h.tool('rapid_tool').execute({ name: 'x' }, {}), /错误：缺少当前会话 session id/)
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_tool：虚拟模式 propose_module/propose_test 自动继续部署与联调', async () => {
  const h = makeCtx()
  let latestState = { deploy_mode: 'virtual', task: null }
  const f = makeFetch({
    'POST /api/dsh/run': ({ body }) => {
      if (body.tool === 'propose_module') {
        return { ok: true, result: { ok: true, deployment_id: 'dep-7' }, state: { deploy_mode: 'virtual' } }
      }
      return { ok: true, result: { ok: true, test_id: 'test-9' }, state: { deploy_mode: 'virtual' } }
    },
    'POST /api/dsh/deploy': { ok: true, deployment_id: 'dep-7' },
    'POST /api/dsh/test': { ok: true, test_id: 'test-9' },
    'GET /api/dsh/state': () => ({ ok: true, state: latestState }),
  })
  apply(h.ctx, {})
  try {
    latestState = { deploy_mode: 'virtual', pending_deployments: [] }
    let out = JSON.parse(await h.tool('rapid_tool').execute({
      name: 'propose_module', arguments: { code: 'MODULE M...', summary: '测试' },
    }, exec))
    assert.equal(out.auto_continued.deploy.ok, true)
    assert.equal(out.manual_confirmation, undefined)
    assert.deepEqual(out.state, latestState)
    assert.deepEqual(f.calls.map((c) => `${c.method} ${c.path}`), [
      'POST /api/dsh/run', 'POST /api/dsh/deploy', 'GET /api/dsh/state',
    ])
    assert.deepEqual(f.calls[1].body, { session_id: 'sid-test', deployment_id: 'dep-7' })

    latestState = { deploy_mode: 'virtual', pending_tests: [] }
    out = JSON.parse(await h.tool('rapid_tool').execute({
      name: 'propose_test', arguments: { deployment_id: 'dep-7' },
    }, exec))
    assert.equal(out.auto_continued.test.ok, true)
    assert.equal(out.manual_confirmation, undefined)
    assert.deepEqual(out.state, latestState)
    assert.deepEqual(f.calls.slice(3).map((c) => `${c.method} ${c.path}`), [
      'POST /api/dsh/run', 'POST /api/dsh/test', 'GET /api/dsh/state',
    ])
    assert.deepEqual(f.calls[4].body, { session_id: 'sid-test', test_id: 'test-9' })
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_tool：真机模式 propose_module/propose_test 只登记不执行并返回 manual_confirmation', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'POST /api/dsh/run': ({ body }) => body.tool === 'propose_module'
      ? { ok: true, result: { ok: true, deployment_id: 'dep-8' }, state: { deploy_mode: 'real' } }
      : { ok: true, result: { ok: true, test_id: 'test-8' }, state: { deploy_mode: 'real' } },
  })
  apply(h.ctx, {})
  try {
    const dep = JSON.parse(await h.tool('rapid_tool').execute({
      name: 'propose_module', arguments: { code: 'x', summary: 'y' },
    }, exec))
    assert.equal(dep.manual_confirmation.kind, 'deploy')
    assert.equal(dep.manual_confirmation.needs_user_confirmation, true)
    assert.equal(dep.manual_confirmation.deployment_id, 'dep-8')
    assert.match(dep.manual_confirmation.message, /rapid_deploy\(deployment_id, confirm=true\)/)
    assert.equal(dep.auto_continued.deploy, undefined)

    const tx = JSON.parse(await h.tool('rapid_tool').execute({
      name: 'propose_test', arguments: { deployment_id: 'dep-8' },
    }, exec))
    assert.equal(tx.manual_confirmation.kind, 'test')
    assert.equal(tx.manual_confirmation.test_id, 'test-8')
    assert.match(tx.manual_confirmation.message, /rapid_test\(test_id, confirm=true\)/)
    assert.equal(tx.auto_continued.test, undefined)
    assert.equal(f.calls.filter((c) => c.path === '/api/dsh/deploy').length, 0)
    assert.equal(f.calls.filter((c) => c.path === '/api/dsh/test').length, 0)
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_tool：rapid-agent 返回失败时输出失败原因', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'POST /api/dsh/run': { ok: false, error: '未知工具 nope' },
  })
  apply(h.ctx, {})
  try {
    const out = await h.tool('rapid_tool').execute({ name: 'nope' }, exec)
    assert.equal(out, 'rapid-agent 工具 nope 调用失败：未知工具 nope')
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_mode：查询与切换', async () => {
  const h = makeCtx()
  let mode = 'virtual'
  const f = makeFetch({
    'GET /api/dsh/state': () => ({ ok: true, state: { deploy_mode: mode } }),
    'POST /api/dsh/mode': ({ body }) => {
      mode = body.mode
      return { ok: true, deploy_mode: mode, state: { deploy_mode: mode } }
    },
  })
  apply(h.ctx, {})
  try {
    assert.match(await h.tool('rapid_mode').execute({}, exec), /当前部署模式：virtual/)
    assert.match(await h.tool('rapid_mode').execute({}, {}), /错误：缺少当前会话 session id/)
    const switched = JSON.parse(await h.tool('rapid_mode').execute({ mode: 'real' }, exec))
    assert.equal(switched.deploy_mode, 'real')
    assert.deepEqual(f.calls.at(-1).body, { session_id: 'sid-test', mode: 'real' })
    assert.match(await h.tool('rapid_mode').execute({}, exec), /当前部署模式：real/)
    assert.equal(await h.tool('rapid_mode').execute({ mode: 'other' }, exec), '错误：mode 只能是 virtual 或 real。')
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('rapid_deploy / rapid_test：参数校验、真机确认门槛', async () => {
  const h = makeCtx()
  let mode = 'virtual'
  const f = makeFetch({
    'GET /api/dsh/state': () => ({ ok: true, state: { deploy_mode: mode } }),
    'POST /api/dsh/deploy': { ok: true },
    'POST /api/dsh/test': { ok: true, test: { id: 'test-1' } },
  })
  apply(h.ctx, {})
  try {
    assert.match(await h.tool('rapid_deploy').execute({}, exec), /错误：deployment_id 不能为空/)
    await h.tool('rapid_deploy').execute({ deployment_id: 'dep-1' }, exec)
    assert.deepEqual(f.calls.at(-1).body, {
      session_id: 'sid-test', deployment_id: 'dep-1', confirm: false,
    })
    await h.tool('rapid_deploy').execute({ deployment_id: 'dep-1', confirm: true }, exec)
    assert.equal(f.calls.at(-1).body.confirm, true)

    assert.match(await h.tool('rapid_test').execute({}, exec), /错误：test_id 不能为空/)
    const virt = JSON.parse(await h.tool('rapid_test').execute({ test_id: 'test-1' }, exec))
    assert.equal(virt.ok, true)
    assert.deepEqual(f.calls.at(-1).body, {
      session_id: 'sid-test', test_id: 'test-1', confirm: false,
    })

    mode = 'real'
    const before = f.calls.length
    const blocked = JSON.parse(await h.tool('rapid_test').execute({ test_id: 'test-1' }, exec))
    assert.equal(blocked.ok, false)
    assert.equal(blocked.needs_confirm, true)
    assert.match(blocked.message, /得到明确同意后再调用 rapid_test 并传 confirm=true/)
    assert.equal(f.calls.length, before + 1) // 只多了 GET state，没有 POST test

    const ok = JSON.parse(await h.tool('rapid_test').execute({ test_id: 'test-1', confirm: true }, exec))
    assert.equal(ok.ok, true)
    assert.deepEqual(f.calls.at(-1).body, {
      session_id: 'sid-test', test_id: 'test-1', confirm: true,
    })
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('automation 纯函数', () => {
  const a1 = { action: 'continue', reason: 'plan_unfinished', plan: { done: 1, total: 3, next_title: '下一步' }, acceptance: { passed_count: 1, total: 2, all_ok: false } }
  const a2 = { ...a1, plan: { done: 2, total: 3, next_title: '再下一步' } }
  assert.equal(adviceFingerprint(a1, richState), adviceFingerprint(a1, richState))
  assert.notEqual(adviceFingerprint(a1, richState), adviceFingerprint(a2, richState))
  assert.equal(adviceFingerprint(null, richState), '')
  assert.equal(buildContinuationText({ nudge: '自定义续行' }), '自定义续行')
  assert.match(buildContinuationText({}), /【RAPID 自动续行】/)
  assert.deepEqual(buildUserMessage('id-1', 'hello'), {
    id: 'id-1', role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' },
  })
  assert.equal(isAutoAction({ action: 'deploy' }), true)
  assert.equal(isAutoAction({ action: 'test' }), true)
  assert.equal(isAutoAction({ action: 'continue' }), true)
  assert.equal(isAutoAction({ action: 'wait' }), false)
  assert.equal(isAutoAction({ action: 'wait_user' }), false)
  assert.equal(isAutoAction(null), false)
})

test('自动续行：idle 后注入续行消息；连续无进展后暂停', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'GET /api/dsh/peek': {
      ok: true, exists: true,
      state: { deploy_mode: 'virtual', task: { id: 't1', status: 'doing', acceptance_passed: 0, acceptance_total: 2 } },
      advice: { action: 'continue', reason: 'plan_unfinished', nudge: '【RAPID 自动续行】继续下一步' },
    },
  })
  apply(h.ctx, { autoDelayMs: 200, autoMaxRepeats: 2, autoMaxTotal: 10 })
  try {
    const agent = {
      id: 'sid-auto', status: 'idle', inbox: null, followups: [],
      followup(message) { this.followups.push(message) },
    }
    for (let i = 0; i < 4; i += 1) {
      h.emitStatus('idle', agent)
      await sleep(330)
    }
    // 第 1 次建立指纹，第 2、3 次同指纹续行，第 4 次 sameCount=3 > 2 暂停
    assert.equal(agent.followups.length, 3)
    assert.equal(agent.followups[0].role, 'user')
    assert.deepEqual(agent.followups[0].content, [{ type: 'text', text: '【RAPID 自动续行】继续下一步' }])
    assert.deepEqual(agent.followups[0].source, { kind: 'user' })
    assert.ok(h.logs.some((line) => line.includes('已暂停自动续行：连续自动续行没有进展')))
    assert.ok(h.logs.some((line) => line.includes('自动续行第 1 次')))
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('自动续行：deploy / test 建议自动调用桥接接口，wait_user 不动作', async () => {
  const h = makeCtx()
  let advice = { action: 'deploy', reason: 'pending_deployments', deployment_ids: ['dep-1'] }
  const f = makeFetch({
    'GET /api/dsh/peek': () => ({ ok: true, exists: true, state: { deploy_mode: 'virtual' }, advice }),
    'POST /api/dsh/deploy': { ok: true },
    'POST /api/dsh/test': { ok: true },
  })
  apply(h.ctx, { autoDelayMs: 200 })
  try {
    const agent = {
      id: 'sid-auto2', status: 'idle', inbox: null, followups: [],
      followup(message) { this.followups.push(message) },
    }
    h.emitStatus('idle', agent)
    await sleep(330)
    assert.deepEqual(f.calls.find((c) => c.path === '/api/dsh/deploy').body, {
      session_id: 'sid-auto2', deployment_id: 'dep-1',
    })
    assert.ok(h.logs.some((line) => line.includes('自动部署 dep-1：成功')))

    advice = { action: 'test', reason: 'pending_tests', test_ids: ['test-1'] }
    h.emitStatus('idle', agent)
    await sleep(330)
    assert.deepEqual(f.calls.find((c) => c.path === '/api/dsh/test').body, {
      session_id: 'sid-auto2', test_id: 'test-1',
    })
    assert.ok(h.logs.some((line) => line.includes('自动联调 test-1：已开始')))

    const before = f.calls.length
    advice = { action: 'wait_user', reason: 'waiting_deploy' }
    h.emitStatus('idle', agent)
    await sleep(330)
    assert.equal(f.calls.length, before + 1) // 只多一次 peek
    assert.equal(agent.followups.length, 0)
  } finally {
    f.restore()
    h.disposeAll()
  }
})

test('自动续行：inbox 有待处理消息时不注入、running 状态取消定时器、autoContinue=false 不监听', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'GET /api/dsh/peek': {
      ok: true, exists: true, state: { deploy_mode: 'virtual' },
      advice: { action: 'continue', reason: 'plan_unfinished' },
    },
  })
  apply(h.ctx, { autoDelayMs: 200 })
  try {
    const agent = {
      id: 'sid-auto3', status: 'idle', inbox: { nextTurn: [{ id: 'm' }] }, followups: [],
      followup(message) { this.followups.push(message) },
    }
    h.emitStatus('idle', agent)
    await sleep(330)
    assert.equal(agent.followups.length, 0)
    assert.ok(f.calls.some((c) => c.path === '/api/dsh/peek'))

    agent.inbox = null
    agent.status = 'idle'
    h.emitStatus('idle', agent)
    await sleep(60)
    agent.status = 'running'
    h.emitStatus('running', agent)
    const before = f.calls.length
    await sleep(400)
    assert.equal(f.calls.length, before) // 定时器已被清除
    assert.equal(agent.followups.length, 0)
  } finally {
    f.restore()
    h.disposeAll()
  }

  const h2 = makeCtx()
  apply(h2.ctx, { autoContinue: false })
  assert.equal(h2.listeners.has('agent/status'), false)
  h2.disposeAll()
})

test('自动续行：rapid-agent 不可达时静默失败，不影响对话', async () => {
  const h = makeCtx()
  const f = makeFetch({
    'GET /api/dsh/peek': () => { throw new Error('connect ECONNREFUSED') },
  })
  apply(h.ctx, { autoDelayMs: 200 })
  try {
    const agent = {
      id: 'sid-auto4', status: 'idle', inbox: null, followups: [],
      followup(message) { this.followups.push(message) },
    }
    h.emitStatus('idle', agent)
    await sleep(350)
    assert.equal(agent.followups.length, 0)
    assert.ok(f.calls.some((c) => c.path === '/api/dsh/peek'))
  } finally {
    f.restore()
    h.disposeAll()
  }
})
