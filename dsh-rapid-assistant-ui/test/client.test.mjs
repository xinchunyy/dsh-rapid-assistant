// 界面插件（client.js）全量单元测试：
// 1. 模块加载器注册与三个插槽注册契约；
// 2. 会话顶栏 RAPID 状态标签（按 agentPreset 显示/隐藏、轮询 peek 数据）；
// 3. RAPID 工作台面板（会话列表、概览、部署/联调/模式切换/技能库）。
// 采用极简 React 运行时（useState/useEffect/useRef/createElement）在 Node 中渲染组件树。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function createRuntime(fetchMock) {
  const instances = new Map()
  const hosts = []
  const effectTasks = []
  let rootElement = null
  let rootText = ''
  let current = null
  let dirty = true
  const intervals = []
  const timeouts = []

  function hook() {
    if (!current) throw new Error('hook 在组件外调用')
    const inst = current
    const idx = inst.cursor++
    if (idx >= inst.hooks.length) inst.hooks[idx] = {}
    return inst.hooks[idx]
  }

  function useState(initial) {
    const slot = hook()
    if (!('value' in slot)) {
      slot.value = typeof initial === 'function' ? initial() : initial
    }
    return [slot.value, function (next) {
      const value = typeof next === 'function' ? next(slot.value) : next
      if (!Object.is(value, slot.value)) {
        slot.value = value
        dirty = true
      }
    }]
  }

  function useRef(initial) {
    const slot = hook()
    if (!('current' in slot)) slot.current = initial
    return slot
  }

  function depsChanged(prev, next) {
    if (!prev) return true
    if (!next) return true
    if (prev.length !== next.length) return true
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true
    }
    return false
  }

  function useEffect(fn, deps) {
    const slot = hook()
    if (depsChanged(slot.deps, deps)) {
      slot.deps = deps
      effectTasks.push({ slot, fn })
      dirty = true
    }
  }

  function h(type, props) {
    const p = Object.assign({}, props || {})
    const children = Array.prototype.slice.call(arguments, 2)
    if (children.length === 1) p.children = children[0]
    else if (children.length > 1) p.children = children
    return { type, props: p }
  }

  function walk(node, path) {
    if (node === null || node === undefined || node === false || node === true) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) {
      return node.map(function (child, i) { return walk(child, path + '.' + i) }).join('')
    }
    const type = node.type
    const props = node.props || {}
    if (typeof type === 'function') {
      const key = path + ':' + (type.name || 'anonymous')
      let inst = instances.get(key)
      if (!inst || inst.type !== type) {
        inst = { type, hooks: [], cursor: 0 }
        instances.set(key, inst)
      }
      inst.cursor = 0
      const prev = current
      current = inst
      let output
      try {
        output = type(props)
      } finally {
        current = prev
      }
      return walk(output, path)
    }
    const before = hosts.length
    const text = walk(props.children, path + '.c')
    if (typeof type === 'string') {
      hosts.push({ type, props, text, path })
    }
    // before 仅用于调试时可读取；保留引用避免被优化
    void before
    return text
  }

  function renderRoot() {
    hosts.length = 0
    effectTasks.length = 0
    rootText = ''
    if (rootElement) {
      rootText = walk(rootElement, '0')
    }
  }

  function runEffects() {
    const tasks = effectTasks.splice(0)
    for (const task of tasks) {
      if (typeof task.slot.cleanup === 'function') {
        try { task.slot.cleanup() } catch (e) { /* 清理异常不应中断渲染 */ }
      }
      const cleanup = task.fn()
      task.slot.cleanup = typeof cleanup === 'function' ? cleanup : null
    }
  }

  async function settle(maxTicks) {
    const limit = maxTicks || 200
    for (let i = 0; i < limit; i++) {
      if (dirty) {
        dirty = false
        renderRoot()
      }
      if (effectTasks.length > 0) runEffects()
      await new Promise(function (resolve) { setImmediate(resolve) })
      if (!dirty && effectTasks.length === 0 && fetchMock.inflight === 0) {
        // 再等一轮，确保上一轮 promise 的后续 then/setState 都已执行
        await new Promise(function (resolve) { setImmediate(resolve) })
        if (!dirty && effectTasks.length === 0 && fetchMock.inflight === 0) return
      }
    }
    throw new Error('界面未在限定轮次内稳定')
  }

  async function mount(element) {
    rootElement = element
    dirty = true
    await settle()
  }

  function unmount() {
    for (const inst of instances.values()) {
      for (const slot of inst.hooks) {
        if (typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch (e) { /* ignore */ }
        }
      }
    }
    instances.clear()
    rootElement = null
    hosts.length = 0
    effectTasks.length = 0
    rootText = ''
    dirty = true
  }

  const React = {
    createElement: h,
    useState,
    useEffect,
    useRef,
  }

  return {
    React,
    h,
    mount,
    settle,
    rerender: async function () {
      dirty = true
      await settle()
    },
    unmount,
    text: function () { return rootText },
    hosts: function () { return hosts },
    findButton: function (label) {
      return hosts.find(function (el) {
        return el.type === 'button' && el.text.indexOf(label) >= 0
      })
    },
    click: async function (label) {
      const btn = this.findButton(label)
      assert.ok(btn, '找不到按钮：' + label)
      assert.equal(typeof btn.props.onClick, 'function', '按钮没有 onClick：' + label)
      await btn.props.onClick()
      await settle()
    },
    setInterval: function (fn, ms) {
      const id = intervals.length + 1
      intervals.push({ id, fn, ms })
      return id
    },
    clearInterval: function (id) {
      const it = intervals.find(function (x) { return x.id === id })
      if (it) it.cleared = true
    },
    setTimeout: function (fn, ms) {
      const id = timeouts.length + 1
      timeouts.push({ id, fn, ms })
      return id
    },
    clearTimeout: function (id) {
      const it = timeouts.find(function (x) { return x.id === id })
      if (it) it.cleared = true
    },
    intervals,
    timeouts,
  }
}

function createFetchMock(handler) {
  const calls = []
  let inflight = 0
  const fn = async function (url, init) {
    const method = (init && init.method) || 'GET'
    const body = init && init.body ? JSON.parse(init.body) : undefined
    calls.push({ url: String(url), method, body })
    inflight += 1
    try {
      const payload = await handler(String(url), method, body)
      return {
        status: 200,
        json: async function () { return payload },
      }
    } finally {
      inflight -= 1
    }
  }
  fn.calls = calls
  return {
    fn,
    calls,
    get inflight() { return inflight },
  }
}

function loadPlugin(fetchMock) {
  const runtime = createRuntime(fetchMock)
  let definition = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: function (def) { definition = def },
      },
    },
    fetch: fetchMock.fn,
    setInterval: runtime.setInterval,
    clearInterval: runtime.clearInterval,
    setTimeout: runtime.setTimeout,
    clearTimeout: runtime.clearTimeout,
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    RegExp,
    encodeURIComponent,
    isNaN,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition, 'client.js 未调用 __ModuleLoader__.load')
  assert.equal(definition.id, 'dsh-rapid-assistant-ui')
  const plugin = definition.factory(function (id) {
    if (id === 'react') return runtime.React
    throw new Error('未预期的 require：' + id)
  })
  return { plugin, runtime }
}

function getRegistrations(plugin) {
  const registrations = []
  const injected = []
  const ctx = {
    slots: {
      inject: function (name, callback) {
        injected.push(name)
        callback()
      },
      register: function (spec, component) {
        registrations.push({ spec, component })
        return function () {}
      },
    },
    layout: {
      panel: undefined,
      selectPanel: function (id) { this.panel = id },
    },
    uiWorkspace: {
      session: undefined,
      openSession: function (id) { this.session = id },
    },
  }
  plugin.apply(ctx)
  return { registrations, injected, ctx }
}

function makeState() {
  return {
    deploy_mode: 'virtual',
    simulated_real: false,
    controller: {
      configured: true,
      name: 'Controller21',
      host: '127.0.0.1',
      port: 58850,
      virtual: true,
    },
    task: {
      objective: '读取控制器状态',
      status: 'doing',
      acceptance_total: 3,
      acceptance_passed: 1,
    },
    plan: {
      version: 2,
      items: [
        { status: 'done', step: '连接控制器' },
        { status: 'doing', step: '部署模块' },
      ],
    },
    subtasks: [{ id: 'st1', title: '部署', status: 'doing' }],
    pending_deployments: [{
      deployment_id: 'dep1',
      module: 'M.mod',
      task: 'T_ROB1',
      change_kind: 'modify',
      summary: '更新主模块',
      validation_ok: true,
    }],
    pending_tests: [{
      id: 't1',
      module: 'M',
      routine: 'main',
      level: 'smoke',
      harness: 'virtual',
    }],
    running_tests: [],
    recent_tests: [{
      id: 't0',
      module: 'M',
      routine: 'prev',
      level: 'smoke',
      passed: true,
      finished_at: 1765000000000,
    }],
    recent_deployments: [{
      deployment_id: 'dep0',
      module: 'Old.mod',
      task: 'T_ROB1',
      status: 'deployed',
      created_at: 1765000000000,
    }],
    open_asks: [{ id: 'a1', question: '是否继续？', created_at: 1765000000000 }],
  }
}

test('client.js 语法可加载，插件注册三个插槽：会话顶栏状态 / RAPID 工作台 / 侧栏入口', async () => {
  const fetchMock = createFetchMock(async function () { return { ok: true } })
  const { plugin, runtime } = loadPlugin(fetchMock)
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'layout', 'uiWorkspace'])
  const { registrations, injected, ctx } = getRegistrations(plugin)
  assert.deepEqual(injected, [
    'conversation.session.header.actions',
    'main',
    'sidebar.panellist',
  ])
  assert.equal(registrations.length, 3)

  const header = registrations[0]
  assert.equal(header.spec.name, 'conversation.session.header.actions')
  assert.equal(header.spec.id, 'rapid-status')
  assert.equal(header.spec.order, 5)
  assert.ok(header.spec.inject().openPanel)
  header.spec.inject().openPanel()
  assert.equal(ctx.layout.panel, 'rapid-assistant')

  const main = registrations[1]
  assert.equal(main.spec.name, 'main')
  assert.equal(main.spec.key, 'rapid-assistant')
  assert.ok(main.spec.inject().openSession)
  main.spec.inject().openSession('sess-1')
  assert.equal(ctx.layout.panel, null)
  assert.equal(ctx.uiWorkspace.session, 'sess-1')

  const side = registrations[2]
  assert.equal(side.spec.name, 'sidebar.panellist')
  assert.equal(side.spec.id, 'rapid-assistant')
  assert.equal(side.spec.order, 5)
  assert.equal(side.spec.label(), 'RAPID 助手')

  // 侧栏图标可正常渲染
  await runtime.mount(runtime.h(side.component, { size: 16, active: true }))
  assert.ok(runtime.hosts().some(function (el) { return el.type === 'svg' }))
  runtime.unmount()
})

test('会话顶栏状态标签：预设为 rapid 时轮询 peek 并显示状态，其他预设不请求', async () => {
  const state = makeState()
  const peekAdvice = { action: 'wait_user', reason: '等待确认部署', detail: '等待确认部署', retry_after_s: 2 }
  const fetchMock = createFetchMock(async function (url) {
    if (url.includes('/api/dsh/peek')) {
      return { ok: true, exists: true, state, advice: peekAdvice }
    }
    throw new Error('未预期的请求：' + url)
  })
  const { plugin, runtime } = loadPlugin(fetchMock)
  const { registrations } = getRegistrations(plugin)
  const Header = registrations[0].component

  let preset = 'rapid'
  let opened = 0
  const props = {
    sessionId: 'sess-1',
    useSessions: function (selector) {
      return selector({
        byId: {
          'sess-1': { projectionValues: { agentPreset: preset } },
        },
      })
    },
    openPanel: function () { opened += 1 },
  }
  await runtime.mount(runtime.h(Header, props))
  const text = runtime.text()
  assert.match(text, /RAPID/)
  assert.match(text, /待部署 1/)
  const labelButton = runtime.findButton('RAPID')
  assert.ok(labelButton)
  assert.match(labelButton.props.title, /虚拟机（自动部署）/)
  assert.match(labelButton.props.title, /任务：读取控制器状态/)
  assert.match(labelButton.props.title, /验收 1\/3/)
  assert.match(labelButton.props.title, /计划 1\/2/)
  assert.match(labelButton.props.title, /待确认部署 1/)
  assert.match(labelButton.props.title, /等待确认部署/)
  await labelButton.props.onClick()
  assert.equal(opened, 1)
  const peekCount = fetchMock.calls.filter(function (c) { return c.url.includes('/api/dsh/peek') }).length
  assert.equal(peekCount, 1)

  // 预设切到非 rapid：标签隐藏，且不再发起 peek 请求
  preset = 'universal'
  await runtime.rerender()
  assert.equal(runtime.text(), '')
  const peekAfter = fetchMock.calls.filter(function (c) { return c.url.includes('/api/dsh/peek') }).length
  assert.equal(peekAfter, peekCount)
  // 定时器已创建且切换后被清理
  assert.ok(runtime.intervals.length >= 1)
  assert.ok(runtime.intervals.every(function (it) { return it.cleared === true }))
  runtime.unmount()
})

test('RAPID 工作台：加载会话状态、部署/联调/模式切换/打开会话/技能库查看', async () => {
  const state = makeState()
  const fetchMock = createFetchMock(async function (url, method, body) {
    if (method === 'GET' && url.includes('/api/dsh/sessions')) {
      return {
        ok: true,
        version: '0.4.69',
        sessions: [{
          session_id: 'sess-1',
          title: '测试会话',
          updated_at: 1765000000000,
          state,
          advice: { action: 'wait_user', reason: '等待确认部署' },
        }],
      }
    }
    if (method === 'POST' && url.includes('/api/dsh/mode')) {
      assert.equal(body.session_id, 'sess-1')
      assert.equal(body.mode, 'real')
      state.deploy_mode = 'real'
      return { ok: true }
    }
    if (method === 'POST' && url.includes('/api/dsh/deploy')) {
      assert.equal(body.session_id, 'sess-1')
      assert.equal(body.deployment_id, 'dep1')
      assert.equal(body.confirm, true)
      state.pending_deployments = []
      return { ok: true }
    }
    if (method === 'POST' && url.includes('/api/dsh/test')) {
      assert.equal(body.session_id, 'sess-1')
      assert.equal(body.test_id, 't1')
      assert.equal(body.confirm, true)
      state.pending_tests = []
      return { ok: true }
    }
    if (method === 'GET' && url.endsWith('/api/skills')) {
      return {
        ok: true,
        skills: [{
          id: 'abb-lessons',
          name: 'RAPID 实战避坑经验',
          kind: 'lesson',
          description: '历次踩坑复盘',
          chunks: 3,
          documents: 1,
          updated_at: 1765000000000,
        }],
      }
    }
    if (method === 'GET' && url.includes('/api/skills/abb-lessons/text')) {
      return {
        ok: true,
        skill: {
          id: 'abb-lessons',
          name: 'RAPID 实战避坑经验',
          kind: 'lesson',
          description: '历次踩坑复盘',
          chunks: 3,
          documents: 1,
          updated_at: 1765000000000,
          documentsList: [],
          documents: [],
        },
        text: '经验内容示例：加载前必须确认控制器状态',
      }
    }
    throw new Error('未预期的请求：' + method + ' ' + url)
  })
  const { plugin, runtime } = loadPlugin(fetchMock)
  const { registrations } = getRegistrations(plugin)
  const Page = registrations[1].component
  let openedSession = null
  await runtime.mount(runtime.h(Page, {
    openSession: function (sid) { openedSession = sid },
  }))

  const text = runtime.text()
  assert.match(text, /RAPID 智能助手/)
  assert.match(text, /测试会话/)
  assert.match(text, /读取控制器状态/)
  assert.match(text, /待确认部署（1）/)
  assert.match(text, /M\.mod → T_ROB1/)
  assert.match(text, /静态校验通过/)
  assert.match(text, /计划 v2/)
  assert.match(text, /验收 1\/3/)
  assert.match(text, /自动推进：等待人工确认/)
  assert.match(text, /Controller21/)
  assert.match(text, /rapid-agent 0\.4\.69/)
  assert.match(text, /虚拟 · 自动部署（已选）/)
  assert.match(text, /联调（待开始 1 · 运行中 0）/)
  assert.match(text, /开始联调/)
  assert.match(text, /是否继续？/)

  // 切换真机模式
  await runtime.click('真机 · 人工确认')
  assert.ok(fetchMock.calls.some(function (c) {
    return c.method === 'POST' && c.url.includes('/api/dsh/mode') && c.body.mode === 'real'
  }))
  assert.match(runtime.text(), /真机 · 人工确认（已选）/)
  assert.match(runtime.text(), /确认部署/)

  // 打开对应会话
  await runtime.click('打开对应会话')
  assert.equal(openedSession, 'sess-1')

  // 确认部署
  await runtime.click('确认部署')
  assert.ok(fetchMock.calls.some(function (c) {
    return c.method === 'POST' && c.url.includes('/api/dsh/deploy')
  }))
  assert.match(runtime.text(), /待确认部署（0）/)
  assert.match(runtime.text(), /没有待确认的部署草稿/)

  // 开始联调
  await runtime.click('开始联调')
  assert.ok(fetchMock.calls.some(function (c) {
    return c.method === 'POST' && c.url.includes('/api/dsh/test')
  }))
  assert.match(runtime.text(), /联调（待开始 0 · 运行中 0）/)

  // 切到技能页
  await runtime.click('经验与技能')
  const skillText = runtime.text()
  assert.match(skillText, /RAPID 技能库（1）/)
  assert.match(skillText, /RAPID 实战避坑经验/)
  assert.match(skillText, /经验技能/)
  assert.match(skillText, /技能全文/)
  assert.match(skillText, /经验内容示例：加载前必须确认控制器状态/)
  assert.ok(fetchMock.calls.some(function (c) { return c.url.includes('/api/skills/abb-lessons/text') }))

  // 刷新按钮在技能页会重新取技能列表与全文
  const beforeSkillCalls = fetchMock.calls.filter(function (c) { return c.url.includes('/api/skills') }).length
  await runtime.click('刷新')
  const afterSkillCalls = fetchMock.calls.filter(function (c) { return c.url.includes('/api/skills') }).length
  assert.ok(afterSkillCalls > beforeSkillCalls)

  runtime.unmount()
})

test('工作台空状态与服务未连接提示', async () => {
  const fetchMock = createFetchMock(async function (url) {
    if (url.includes('/api/dsh/sessions')) {
      return { ok: true, sessions: [] }
    }
    throw new Error('未预期的请求：' + url)
  })
  const { plugin, runtime } = loadPlugin(fetchMock)
  const { registrations } = getRegistrations(plugin)
  const Page = registrations[1].component
  await runtime.mount(runtime.h(Page, {}))
  assert.match(runtime.text(), /RAPID 会话（0）/)
  assert.match(runtime.text(), /还没有 RAPID 会话/)
  assert.match(runtime.text(), /请选择左侧一个 RAPID 会话/)
  runtime.unmount()

  const downMock = createFetchMock(async function () {
    throw new Error('connect ECONNREFUSED')
  })
  const down = loadPlugin(downMock)
  const downRegs = getRegistrations(down.plugin)
  await down.runtime.mount(down.runtime.h(downRegs.registrations[1].component, {}))
  assert.match(down.runtime.text(), /RAPID 服务未连接/)
  down.runtime.unmount()
})
