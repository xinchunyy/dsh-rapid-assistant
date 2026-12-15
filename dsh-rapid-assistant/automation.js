/**
 * RAPID 自动续行的纯函数工具（不依赖 DSH，便于单测）。
 */

/** 把推进建议 + 会话状态压成指纹：指纹不变说明自动续行没带来任何进展。 */
export function adviceFingerprint(advice, state) {
  if (!advice) return ''
  const parts = [`a:${advice.action || ''}`, `r:${advice.reason || ''}`]
  const plan = advice.plan
  if (plan) parts.push(`p:${plan.done ?? ''}/${plan.total ?? ''}:${plan.next_title || ''}`)
  const acc = advice.acceptance
  if (acc) {
    const passed = acc.passed_count ?? acc.passed ?? ''
    const total = acc.total ?? acc.items?.length ?? ''
    parts.push(`ac:${passed}/${total}:${acc.all_ok === true ? 'ok' : 'no'}`)
  }
  if (state) {
    const task = state.task || {}
    parts.push(`t:${task.id || ''}:${task.status || ''}:${task.acceptance_passed ?? ''}/${task.acceptance_total ?? ''}`)
    parts.push(`d:${(state.pending_deployments || []).map((d) => `${d.deployment_id}:${d.module}`).join(',')}`)
    parts.push(`pt:${(state.pending_tests || []).map((t) => t.id).join(',')}`)
    parts.push(`rt:${(state.running_tests || []).map((t) => t.id).join(',')}`)
    parts.push(`recent:${(state.recent_tests || []).map((t) => `${t.id}:${t.status}`).join(',')}`)
    parts.push(`rd:${(state.recent_deployments || []).map((d) => `${d.deployment_id}:${d.status}`).join(',')}`)
  }
  return parts.join('|')
}

/** 自动续行注入的文本：必须让模型/用户一眼看出是自动续行。 */
export function buildContinuationText(advice) {
  const nudge = String((advice && advice.nudge) || '').trim()
  if (nudge) return nudge
  return '【RAPID 自动续行】任务还没有收尾，请继续调用工具推进下一步；不要只回复说明或征求许可。'
}

/** 构造 DSH 用户消息对象（与 createUserMessage 产物字段一致，避免依赖内部模块解析）。 */
export function buildUserMessage(id, text) {
  return {
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

/** 判断建议是否属于「插件自己就能做的自动动作」。 */
export function isAutoAction(advice) {
  const a = advice && advice.action
  return a === 'deploy' || a === 'test' || a === 'continue'
}
