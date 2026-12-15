window.__ModuleLoader__.load({
  id: 'dsh-rapid-assistant-ui',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    // 通过 DSH Host 的同源代理访问 rapid-agent（桌面端直接 fetch 127.0.0.1 会被拦截）
    const BASE = '/rapid-api';
    const SERVICE_URL = '127.0.0.1:8760';
    const POLL_MS = 2500;
    const PANEL_ID = 'rapid-assistant';

    const COLOR = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      sub: 'var(--dsw-alias-label-secondary, #6b7280)',
      faint: 'var(--dsw-alias-label-tertiary, #9ca3af)',
      border: 'var(--dsw-alias-border-default, rgba(127,127,127,0.22))',
      bg: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.06))',
      card: 'var(--dsw-alias-bg-primary, rgba(127,127,127,0.03))',
      green: '#16a34a',
      red: '#dc2626',
      amber: '#d97706',
      blue: '#2563eb',
    };

    const S = {
      bar: {
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px',
        width: '100%', boxSizing: 'border-box', padding: '6px 10px', margin: '2px 0',
        fontSize: '12px', lineHeight: '18px', color: COLOR.text,
        border: '1px solid ' + COLOR.border, borderRadius: '10px',
        background: COLOR.bg, fontFamily: 'inherit',
      },
      row: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
      col: { display: 'flex', flexDirection: 'column' },
      btn: {
        border: '1px solid ' + COLOR.border, borderRadius: '7px', padding: '4px 10px',
        fontSize: '12px', lineHeight: '18px', background: 'transparent',
        color: COLOR.text, cursor: 'pointer', fontFamily: 'inherit',
      },
      btnPrimary: {
        border: '1px solid ' + COLOR.blue, borderRadius: '7px', padding: '4px 10px',
        fontSize: '12px', lineHeight: '18px', background: COLOR.blue,
        color: '#fff', cursor: 'pointer', fontFamily: 'inherit',
      },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '0 7px', borderRadius: '999px', border: '1px solid ' + COLOR.border,
        fontSize: '11px', lineHeight: '18px', whiteSpace: 'nowrap',
      },
      dim: { color: COLOR.sub },
      faint: { color: COLOR.faint },
      error: { color: COLOR.red, marginTop: '4px', wordBreak: 'break-word' },
      card: {
        width: '100%', boxSizing: 'border-box', padding: '12px 14px',
        border: '1px solid ' + COLOR.border, borderRadius: '12px',
        background: COLOR.card,
      },
      cardTitle: { fontWeight: 600, fontSize: '13px', marginBottom: '6px' },
      item: { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '4px 0' },
      itemText: { flex: '1 1 auto', minWidth: 0, wordBreak: 'break-word' },
      sectionTitle: { fontWeight: 600, fontSize: '13px', margin: '12px 0 6px' },
      page: {
        height: '100%', width: '100%', display: 'flex', flexDirection: 'column',
        boxSizing: 'border-box', overflow: 'hidden', color: COLOR.text,
        background: 'var(--dsw-alias-bg-primary, transparent)', fontFamily: 'inherit',
      },
      pageHeader: {
        display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
        padding: '12px 20px', borderBottom: '1px solid ' + COLOR.border,
      },
      pageTitle: { fontSize: '16px', fontWeight: 700 },
      pageSub: { fontSize: '12px', color: COLOR.sub },
      pageBody: { flex: '1 1 auto', minHeight: 0, display: 'flex' },
      sideList: {
        width: '260px', flex: '0 0 260px', borderRight: '1px solid ' + COLOR.border,
        overflowY: 'auto', padding: '10px', boxSizing: 'border-box',
      },
      sideItem: {
        padding: '8px 10px', borderRadius: '9px', border: '1px solid ' + COLOR.border,
        marginBottom: '6px', cursor: 'pointer', background: 'transparent',
      },
      sideItemActive: {
        padding: '8px 10px', borderRadius: '9px',
        border: '1px solid ' + COLOR.blue, marginBottom: '6px', cursor: 'pointer',
        background: 'rgba(37, 99, 235, 0.08)',
      },
      mainPane: { flex: '1 1 auto', minWidth: 0, overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: '12px' },
      grid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' },
      barTrack: { height: '6px', borderRadius: '999px', background: COLOR.bg, overflow: 'hidden', width: '160px' },
      barFill: { height: '100%', background: COLOR.green, borderRadius: '999px' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
    };

    function clip(text, n) {
      const s = String(text == null ? '' : text);
      return s.length > n ? s.slice(0, n - 1) + '…' : s;
    }

    function fmtTime(ms) {
      if (!ms) return '';
      try {
        const d = new Date(Number(ms));
        if (isNaN(d.getTime())) return '';
        const p = function (n) { return n < 10 ? '0' + n : String(n); };
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
      } catch (e) { return ''; }
    }

    function statusText(st) {
      if (st === 'pending') return '待确认';
      if (st === 'doing') return '进行中';
      if (st === 'done') return '已完成';
      if (st === 'blocked') return '阻塞';
      if (st === 'deployed') return '已部署';
      if (st === 'failed') return '失败';
      if (st === 'running') return '运行中';
      if (st === 'passed') return '通过';
      if (st === 'skipped') return '跳过';
      return st || '未知';
    }

    async function api(method, path, body) {
      const init = { method: method, headers: {} };
      if (body !== undefined) {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const res = await fetch(BASE + path, init);
      let data = null;
      try { data = await res.json(); } catch (e) { /* not json */ }
      if (!data || typeof data !== 'object') {
        return { ok: false, error: 'HTTP ' + res.status };
      }
      return data;
    }

    function adviceLabel(advice) {
      const a = advice && advice.action;
      if (a === 'continue') return '自动续行';
      if (a === 'deploy') return '自动部署';
      if (a === 'test') return '自动联调';
      if (a === 'wait') return '等待中';
      if (a === 'wait_tests') return '等待联调结果';
      if (a === 'wait_user') return '等待人工确认';
      if (a === 'done') return '已完成';
      if (a === 'none') return '无动作';
      return a || '';
    }

    function dotColor(advice) {
      const a = advice && advice.action;
      if (a === 'continue' || a === 'deploy' || a === 'test') return COLOR.blue;
      if (a === 'wait_user') return COLOR.amber;
      if (a === 'done') return COLOR.green;
      return COLOR.faint;
    }

    function planStats(plan) {
      const items = plan && Array.isArray(plan.items) ? plan.items : [];
      const done = items.filter(function (it) { return it && it.status === 'done'; }).length;
      return { total: items.length, done: done };
    }

    function Btn(props) {
      const style = Object.assign(
        {},
        props.primary ? S.btnPrimary : S.btn,
        props.small ? { padding: '2px 8px', fontSize: '11px' } : null,
        props.disabled ? { opacity: 0.5, cursor: 'default' } : null,
        props.style || null,
      );
      return h('button', {
        type: 'button',
        style: style,
        disabled: !!props.disabled,
        onClick: props.disabled ? undefined : props.onClick,
      }, props.children);
    }

    function ModeChip(mode, simulated) {
      const virtual = mode === 'virtual';
      const text = virtual ? '虚拟 · 自动部署' : (simulated ? '真机模拟 · 人工确认' : '真机 · 人工确认');
      const tone = virtual ? COLOR.green : COLOR.amber;
      return h('span', { style: Object.assign({}, S.chip, { color: tone, borderColor: tone }) }, text);
    }

    function testStatusColor(t) {
      if (!t) return COLOR.faint;
      if (t.passed === true) return COLOR.green;
      if (t.passed === false) return COLOR.red;
      if (t.status === 'failed') return COLOR.red;
      if (t.status === 'running') return COLOR.blue;
      return COLOR.faint;
    }

    function RapidIcon(props) {
      const size = props && props.size ? props.size : 16;
      const color = props && props.active ? COLOR.blue : 'currentColor';
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: color, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
      h('rect', { x: 5, y: 8, width: 14, height: 11, rx: 2 }),
      h('circle', { cx: 9.5, cy: 13, r: 1.2, fill: color, stroke: 'none' }),
      h('circle', { cx: 14.5, cy: 13, r: 1.2, fill: color, stroke: 'none' }),
      h('path', { d: 'M12 4v4 M8 19v2 M16 19v2 M2 12h3 M19 12h3' }));
    }

    // ---------- 会话顶部状态标签（紧挨「标准模式」预设标签） ----------

    function RapidHeaderStatus(props) {
      const sessionId = props && props.sessionId != null ? String(props.sessionId) : '';
      const useSessions = props && typeof props.useSessions === 'function' ? props.useSessions : null;
      const preset = useSessions
        ? useSessions(function (state) {
            try {
              const row = state && state.byId ? state.byId[sessionId] : null;
              const values = row && row.projectionValues;
              return values && typeof values.agentPreset === 'string' ? values.agentPreset : '';
            } catch (e) { return ''; }
          })
        : '';
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const aliveRef = useRef(true);
      const sessionRef = useRef(sessionId);
      sessionRef.current = sessionId;

      useEffect(function () {
        aliveRef.current = true;
        setData(null);
        setError('');
        if (preset !== 'rapid') {
          return function () { aliveRef.current = false; };
        }
        const load = async function () {
          const sid = sessionRef.current;
          if (!sid) return;
          try {
            const res = await fetch(BASE + '/api/dsh/peek?session_id=' + encodeURIComponent(sid));
            const json = await res.json();
            if (!aliveRef.current) return;
            if (json && json.ok) {
              setData(json);
              setError('');
            } else {
              setError(String((json && json.error) || 'RAPID 服务响应异常'));
            }
          } catch (e) {
            if (aliveRef.current) setError('RAPID 服务未连接');
          }
        };
        load();
        const timer = setInterval(load, POLL_MS);
        return function () {
          aliveRef.current = false;
          clearInterval(timer);
        };
      }, [sessionId, preset]);

      if (preset !== 'rapid') return null;

      const state = data && data.exists && data.state ? data.state : null;
      const advice = (data && data.advice) || {};
      let dot = error ? COLOR.red : COLOR.faint;
      let text = error ? '未连接' : '连接中…';
      let title = error || '正在连接本机 rapid-agent 服务';

      if (state) {
        const mode = state.deploy_mode === 'virtual' ? 'virtual' : 'real';
        const simulated = state.simulated_real === true;
        const task = state.task || null;
        const plan = state.plan || null;
        const ps = planStats(plan);
        const pendingDeps = Array.isArray(state.pending_deployments) ? state.pending_deployments.length : 0;
        const pendingTests = Array.isArray(state.pending_tests) ? state.pending_tests.length : 0;
        const runningTests = Array.isArray(state.running_tests) ? state.running_tests.length : 0;
        const asks = Array.isArray(state.open_asks) ? state.open_asks.length : 0;
        const accTotal = task ? (task.acceptance_total || 0) : 0;
        const accPassed = task ? (task.acceptance_passed || 0) : 0;
        const a = advice.action;
        dot = error ? COLOR.red : dotColor(advice);
        if (error) text = '未连接';
        else if (a === 'continue' || a === 'deploy' || a === 'test') text = '运行中';
        else if (a === 'wait_user') text = pendingDeps > 0 ? ('待部署 ' + pendingDeps) : pendingTests > 0 ? ('待联调 ' + pendingTests) : '待确认';
        else if (a === 'wait_tests' || runningTests > 0) text = '联调中';
        else if (a === 'done') text = '已完成';
        else text = task && task.status === 'done' ? '已完成' : '空闲';
        title = 'RAPID 智能助手 · ' + (mode === 'virtual' ? '虚拟机（自动部署）' : (simulated ? '真机模拟（人工确认）' : '真机（人工确认）'))
          + (task ? ' · 任务：' + clip(task.objective || '（无目标描述）', 60) : ' · 暂无任务')
          + (task && accTotal > 0 ? ' · 验收 ' + accPassed + '/' + accTotal : '')
          + (ps.total > 0 ? ' · 计划 ' + ps.done + '/' + ps.total : '')
          + (pendingDeps > 0 ? ' · 待确认部署 ' + pendingDeps : '')
          + (pendingTests > 0 ? ' · 待开始联调 ' + pendingTests : '')
          + (asks > 0 ? ' · 待回答 ' + asks : '')
          + (advice.detail ? ' · ' + advice.detail : '');
      } else if (data && !error) {
        text = data.exists === false ? '就绪' : '空闲';
        title = 'RAPID 智能助手就绪（点击打开 RAPID 工作台）';
      }

      return h('button', {
        type: 'button',
        title: title + '（点击打开 RAPID 工作台）',
        onClick: props.openPanel,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: '5px',
          padding: '1px 8px', height: '24px', borderRadius: '999px',
          border: '1px solid ' + COLOR.border, background: 'transparent',
          color: COLOR.text, fontSize: '12px', lineHeight: '18px',
          cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
        },
      },
        h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: dot, flex: '0 0 auto' } }),
        h('span', { style: { fontWeight: 600 } }, 'RAPID'),
        h('span', { style: { color: error ? COLOR.red : COLOR.sub } }, text)
      );
    }

    // ---------- 独立 RAPID 工作台面板 ----------

    function SessionStatusChip(session) {
      const st = session && session.state;
      const advice = session && session.advice;
      const color = dotColor(advice);
      return h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: color, flex: '0 0 auto', marginTop: '5px' } });
    }

    function RapidPage(props) {
      const [sessions, setSessions] = useState([]);
      const [version, setVersion] = useState('');
      const [loaded, setLoaded] = useState(false);
      const [error, setError] = useState('');
      const [selectedId, setSelectedId] = useState('');
      const [busy, setBusy] = useState('');
      const [toast, setToast] = useState('');
      const [tab, setTab] = useState('work');
      const [skills, setSkills] = useState([]);
      const [skillsLoaded, setSkillsLoaded] = useState(false);
      const [skillsError, setSkillsError] = useState('');
      const [skillSel, setSkillSel] = useState('');
      const [skillDetail, setSkillDetail] = useState(null);
      const [skillText, setSkillText] = useState('');
      const [skillTextLoading, setSkillTextLoading] = useState(false);
      const [skillTick, setSkillTick] = useState(0);
      const aliveRef = useRef(true);
      const selectedRef = useRef(selectedId);
      selectedRef.current = selectedId;
      const skillSelRef = useRef(skillSel);
      skillSelRef.current = skillSel;

      const load = async function () {
        try {
          const res = await fetch(BASE + '/api/dsh/sessions?limit=30');
          const json = await res.json();
          if (!aliveRef.current) return;
          if (json && json.ok) {
            const list = Array.isArray(json.sessions) ? json.sessions : [];
            setSessions(list);
            setVersion(json.version || '');
            setLoaded(true);
            setError('');
            if (!selectedRef.current && list.length > 0) {
              setSelectedId(list[0].session_id);
            }
          } else {
            setError(String((json && json.error) || '加载 RAPID 会话失败'));
          }
        } catch (e) {
          if (aliveRef.current) setError('RAPID 服务未连接：' + String((e && e.message) || e));
        }
      };

      useEffect(function () {
        aliveRef.current = true;
        load();
        const timer = setInterval(load, POLL_MS);
        return function () {
          aliveRef.current = false;
          clearInterval(timer);
        };
      }, []);

      useEffect(function () {
        if (tab !== 'skills') return undefined;
        let alive = true;
        const fetchSkills = async function () {
          try {
            const res = await fetch(BASE + '/api/skills');
            const json = await res.json();
            if (!alive) return;
            if (json && json.ok) {
              const list = Array.isArray(json.skills) ? json.skills : [];
              setSkills(list);
              setSkillsLoaded(true);
              setSkillsError('');
              if (!skillSelRef.current && list.length > 0) {
                let pick = list[0];
                for (const sk of list) {
                  if (sk && (sk.id === 'abb-lessons' || sk.kind === 'lesson')) { pick = sk; break; }
                }
                setSkillSel(pick.id);
              }
            } else if (alive) {
              setSkillsError('加载技能库失败');
            }
          } catch (e) {
            if (alive) setSkillsError('RAPID 服务未连接');
          }
        };
        fetchSkills();
        const timer = setInterval(fetchSkills, 10000);
        return function () {
          alive = false;
          clearInterval(timer);
        };
      }, [tab, skillTick]);

      useEffect(function () {
        if (tab !== 'skills' || !skillSel) {
          setSkillDetail(null);
          setSkillText('');
          return undefined;
        }
        let alive = true;
        setSkillTextLoading(true);
        fetch(BASE + '/api/skills/' + encodeURIComponent(skillSel) + '/text?limit=20000')
          .then(function (res) { return res.json(); })
          .then(function (json) {
            if (!alive) return;
            setSkillTextLoading(false);
            if (json && json.ok) {
              setSkillDetail(json.skill || null);
              setSkillText(json.text || '');
              setSkillsError('');
            } else {
              setSkillText('加载失败：' + String((json && json.error) || ''));
              setSkillDetail(null);
            }
          })
          .catch(function () {
            if (!alive) return;
            setSkillTextLoading(false);
            setSkillText('RAPID 服务未连接');
            setSkillDetail(null);
          });
        return function () { alive = false; };
      }, [tab, skillSel, skillTick]);

      const act = async function (key, method, path, body, okText) {
        if (busy) return;
        setBusy(key);
        setError('');
        setToast('');
        try {
          const res = await api(method, path, body);
          if (!res.ok) {
            setError(String(res.error || res.message || '操作失败'));
          } else if (okText) {
            setToast(okText);
            setTimeout(function () { setToast(''); }, 3000);
          }
          await load();
        } catch (e) {
          setError(String((e && e.message) || e || '操作失败'));
        } finally {
          setBusy('');
        }
      };

      const current = (function () {
        if (!sessions.length) return null;
        for (const s of sessions) {
          if (s.session_id === selectedId) return s;
        }
        return sessions[0];
      })();

      const selected = current;
      const state = selected && selected.state ? selected.state : null;
      const advice = selected && selected.advice ? selected.advice : {};
      const mode = state && state.deploy_mode === 'virtual' ? 'virtual' : 'real';
      const simulated = !!(state && state.simulated_real === true);
      const task = state && state.task ? state.task : null;
      const plan = state && state.plan ? state.plan : null;
      const ps = planStats(plan);
      const accTotal = task ? (task.acceptance_total || 0) : 0;
      const accPassed = task ? (task.acceptance_passed || 0) : 0;
      const pendingDeps = state && Array.isArray(state.pending_deployments) ? state.pending_deployments : [];
      const pendingTests = state && Array.isArray(state.pending_tests) ? state.pending_tests : [];
      const runningTests = state && Array.isArray(state.running_tests) ? state.running_tests : [];
      const recentTests = state && Array.isArray(state.recent_tests) ? state.recent_tests : [];
      const recentDeps = state && Array.isArray(state.recent_deployments) ? state.recent_deployments : [];
      const asks = state && Array.isArray(state.open_asks) ? state.open_asks : [];
      const subtasks = state && Array.isArray(state.subtasks) ? state.subtasks : [];
      const ctrl = state && state.controller ? state.controller : {};

      const sideChildren = [];
      sideChildren.push(h('div', { key: 'side-title', style: { fontSize: '12px', fontWeight: 600, color: COLOR.sub, marginBottom: '8px' } },
        'RAPID 会话（' + sessions.length + '）'));
      if (!loaded) {
        sideChildren.push(h('div', { key: 'loading', style: S.faint }, '加载中…'));
      } else if (sessions.length === 0) {
        sideChildren.push(h('div', { key: 'empty', style: Object.assign({}, S.faint, { lineHeight: '20px' }) },
          '还没有 RAPID 会话。在 DSH 里选择 RAPID 智能助手预设发送一条消息后，这里会出现对应会话。'));
      } else {
        for (const s of sessions) {
          const st = s.state || {};
          const t = st.task || {};
          const active = selected && selected.session_id === s.session_id;
          const title = (s.title && s.title !== '新会话') ? s.title : (t.objective ? clip(t.objective, 26) : (s.session_id || '').slice(0, 8));
          sideChildren.push(h('div', {
            key: s.session_id,
            style: active ? S.sideItemActive : S.sideItem,
            onClick: function () { setSelectedId(s.session_id); },
          },
          h('div', { style: { display: 'flex', gap: '6px', alignItems: 'flex-start' } },
            SessionStatusChip(s),
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontWeight: 600, fontSize: '12px', wordBreak: 'break-word' } }, clip(title, 40)),
              h('div', { style: { fontSize: '11px', color: COLOR.sub, marginTop: '2px' } },
                (t.status ? '任务 ' + t.status : '暂无任务') + ' · ' + fmtTime(s.updated_at))
            ))
          ));
        }
      }
      sideChildren.push(h('div', { key: 'side-foot', style: { fontSize: '11px', color: COLOR.faint, marginTop: '10px' } },
        '服务 ' + SERVICE_URL + (error ? ' · 未连接' : ' · 已连接')));

      const mainChildren = [];
      if (error) {
        mainChildren.push(h('div', { key: 'err', style: Object.assign({}, S.card, { borderColor: COLOR.red }) }, h('span', { style: S.error }, error)));
      }
      if (toast) {
        mainChildren.push(h('div', { key: 'toast', style: Object.assign({}, S.card, { borderColor: COLOR.green }) }, h('span', { style: { color: COLOR.green } }, toast)));
      }
      if (!selected || !state) {
        mainChildren.push(h('div', { key: 'empty', style: Object.assign({}, S.dim, { padding: '40px 0' }) },
          loaded ? '请选择左侧一个 RAPID 会话。' : '正在加载 RAPID 会话…'));
      } else {
        // 概览卡
        mainChildren.push(h('div', { key: 'overview', style: S.card },
          h('div', { style: S.row },
            h('div', { style: { fontSize: '15px', fontWeight: 700, flex: '1 1 auto', minWidth: 0, wordBreak: 'break-word' } },
              task && task.objective ? task.objective : '暂无任务'),
            task ? h('span', { style: Object.assign({}, S.chip, { color: task.status === 'active' || task.status === 'testing' ? COLOR.blue : task.status === 'done' ? COLOR.green : COLOR.sub }) }, '任务 ' + statusText(task.status)) : null
          ),
          h('div', { style: Object.assign({}, S.row, { marginTop: '6px' }) },
            h('span', { style: { fontSize: '12px', color: COLOR.sub } },
              '会话 ' + (selected.session_id ? selected.session_id.slice(0, 8) : '?') + ' · ' + (selected.title || '未命名') + ' · 更新 ' + fmtTime(selected.updated_at)),
            h('span', { style: { flex: '1 1 auto' } }),
            h(Btn, {
              small: true,
              onClick: function () { if (props.openSession) props.openSession(selected.session_id); },
            }, '打开对应会话')
          ),
          h('div', { style: Object.assign({}, S.row, { marginTop: '10px' }) },
            accTotal > 0
              ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' } },
                '验收 ' + accPassed + '/' + accTotal,
                h('span', { style: S.barTrack },
                  h('span', { style: Object.assign({}, S.barFill, { width: Math.round(100 * accPassed / accTotal) + '%', display: 'block', background: accPassed >= accTotal ? COLOR.green : COLOR.blue }) })))
              : h('span', { style: { fontSize: '12px', color: COLOR.sub } }, '尚未定义验收项'),
            ps.total > 0
              ? h('span', { style: Object.assign({}, S.chip, { color: COLOR.sub }) }, '计划 v' + (plan.version == null ? '?' : plan.version) + ' · ' + ps.done + '/' + ps.total)
              : null,
            h('span', { style: Object.assign({}, S.chip, { color: dotColor(advice) }) }, '自动推进：' + (adviceLabel(advice) || '无')),
            h('span', { style: { flex: '1 1 auto' } }),
            h('span', { style: { fontSize: '12px', color: COLOR.sub } }, '部署模式'),
            h(Btn, {
              primary: mode === 'virtual', small: true, disabled: !!busy,
              onClick: function () { act('mode-v', 'POST', '/api/dsh/mode', { session_id: selected.session_id, mode: 'virtual' }, '已切换为虚拟控制器模式'); },
            }, mode === 'virtual' ? '虚拟 · 自动部署（已选）' : '虚拟 · 自动部署'),
            h(Btn, {
              primary: mode === 'real', small: true, disabled: !!busy,
              onClick: function () { act('mode-r', 'POST', '/api/dsh/mode', { session_id: selected.session_id, mode: 'real' }, '已切换为真机模式'); },
            }, mode === 'real' ? (simulated ? '真机模拟 · 人工确认（已选）' : '真机 · 人工确认（已选）') : (simulated ? '真机模拟 · 人工确认' : '真机 · 人工确认'))
          ),
          h('div', { style: Object.assign({}, S.row, { marginTop: '8px' }) },
            h('span', { style: { fontSize: '12px', color: COLOR.sub } },
              ctrl.configured
                ? '控制器：' + (ctrl.name || '未命名') + '  ' + (ctrl.host || '') + ':' + (ctrl.port || '') + '  ' + (ctrl.virtual === true ? '虚拟控制器' : ctrl.virtual === false ? '真实控制器' : '类型未知')
                : '控制器：未选择'),
            h('span', { style: Object.assign({}, S.chip, { color: COLOR.sub }) }, 'rapid-agent ' + version)
          ),
          advice && (advice.detail || advice.reason)
            ? h('div', { style: Object.assign({}, S.dim, { marginTop: '6px', fontSize: '12px', lineHeight: '19px' }) },
              '自动推进建议：' + (adviceLabel(advice) || advice.action || '无') + (advice.detail ? ' — ' + advice.detail : ''))
            : null
        ));

        // 待确认部署
        mainChildren.push(h('div', { key: 'deploy', style: S.card },
          h('div', { style: S.cardTitle }, '待确认部署（' + pendingDeps.length + '）' + (mode === 'virtual' ? ' · 虚拟模式会自动部署，也可手动确认' : ' · 真机模式需人工确认')),
          pendingDeps.length === 0
            ? h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '没有待确认的部署草稿')
            : pendingDeps.map(function (d) {
              const depId = d.deployment_id;
              return h('div', { key: depId, style: Object.assign({}, S.item, { alignItems: 'center', borderTop: '1px solid ' + COLOR.border, paddingTop: '8px' }) },
                h('div', { style: S.itemText },
                  h('span', { style: { fontWeight: 600, fontSize: '13px' } }, d.module || '?'),
                  ' → ' + (d.task || '?'),
                  d.change_kind ? h('span', { style: Object.assign({}, S.chip, { marginLeft: '6px' }) }, d.change_kind) : null,
                  h('div', { style: Object.assign({}, S.dim, { fontSize: '12px', marginTop: '2px' }) },
                    (d.summary ? d.summary : '') +
                    (d.validation_ok === false ? '  ⚠ 静态校验未通过：' + (d.validation_errors || []).join('；') : '')),
                  d.validation_ok ? h('div', { style: { fontSize: '11px', color: COLOR.green, marginTop: '2px' } }, '静态校验通过') : null),
                h(Btn, {
                  primary: true, small: true, disabled: !!busy,
                  onClick: function () {
                    act('dep-' + depId, 'POST', '/api/dsh/deploy', { session_id: selected.session_id, deployment_id: depId, confirm: true }, '部署已执行');
                  },
                }, busy === 'dep-' + depId ? '部署中…' : (mode === 'virtual' ? '立即部署' : '确认部署')));
            })
        ));

        // 联调
        mainChildren.push(h('div', { key: 'tests', style: S.card },
          h('div', { style: S.cardTitle }, '联调（待开始 ' + pendingTests.length + ' · 运行中 ' + runningTests.length + '）'+ (mode === 'virtual' ? ' · 虚拟模式自动开始' : ' · 真机模式需人工确认')),
          pendingTests.length === 0 && runningTests.length === 0
            ? h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '暂无待开始或运行中的联调')
            : null,
          runningTests.map(function (t) {
            return h('div', { key: 'run-' + t.id, style: S.item },
              h('span', { style: { color: COLOR.blue, flex: '0 0 auto' } }, '●'),
              h('span', { style: S.itemText },
                h('span', { style: { fontWeight: 600 } }, (t.module || '?') + '.' + (t.routine || '?')),
                ' [' + (t.level || '?') + ']  运行中' + (t.started_at ? ' · 开始 ' + fmtTime(t.started_at) : '')));
          }),
          pendingTests.map(function (t) {
            return h('div', { key: 'pend-' + t.id, style: S.item },
              h('div', { style: S.itemText },
                h('span', { style: { fontWeight: 600 } }, (t.module || '?') + '.' + (t.routine || '?')),
                ' [' + (t.level || '?') + ']',
                h('div', { style: { fontSize: '11px', color: COLOR.sub } },
                  '测试卡 ' + (t.id || '') + (t.harness ? ' · harness ' + t.harness : ''))),
              h(Btn, {
                primary: true, small: true, disabled: !!busy,
                onClick: function () {
                  act('test-' + t.id, 'POST', '/api/dsh/test', { session_id: selected.session_id, test_id: t.id, confirm: true }, '联调已开始');
                },
              }, busy === 'test-' + t.id ? '启动中…' : '开始联调'));
          })
        ));

        // 计划 + 分任务（左右并排）
        const planCard = h('div', { key: 'plan', style: S.card },
          h('div', { style: S.cardTitle }, '计划' + (plan ? ' v' + (plan.version == null ? '?' : plan.version) : '')),
          plan && Array.isArray(plan.items) && plan.items.length > 0
            ? plan.items.map(function (it, idx) {
              const st = it && it.status ? it.status : 'pending';
              const col = st === 'done' ? COLOR.green : st === 'doing' ? COLOR.blue : st === 'blocked' ? COLOR.red : COLOR.faint;
              const text = it && (it.step || it.title || it.text) ? (it.step || it.title || it.text) : JSON.stringify(it);
              return h('div', { key: 'p' + idx, style: S.item },
                h('span', { style: { color: col, flex: '0 0 auto' } }, st === 'done' ? '✓' : st === 'doing' ? '◐' : st === 'blocked' ? '✕' : '▢'),
                h('span', { style: Object.assign({}, S.itemText, { fontSize: '12px' }) }, text));
            })
            : h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '暂无计划'));

        const subCard = h('div', { key: 'sub', style: S.card },
          h('div', { style: S.cardTitle }, '分任务（' + subtasks.length + '）'),
          subtasks.length === 0
            ? h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '暂无分任务')
            : subtasks.map(function (s) {
              const st = s.status || 'pending';
              const col = st === 'done' ? COLOR.green : st === 'doing' ? COLOR.blue : st === 'blocked' ? COLOR.red : COLOR.sub;
              const lbl = st === 'done' ? '已完成' : st === 'doing' ? '进行中' : st === 'blocked' ? '阻塞' : st === 'pending' ? '未开始' : st;
              return h('div', { key: s.id, style: S.item },
                h('span', { style: { color: col, flex: '0 0 auto', fontSize: '12px' } }, '●'),
                h('span', { style: Object.assign({}, S.itemText, { fontSize: '12px' }) }, (s.title || s.id || '') + '  （' + lbl + '）'));
            }));
        mainChildren.push(h('div', { key: 'grid', style: S.grid2 }, [planCard, subCard]));

        // 待回答问题
        if (asks.length > 0) {
          mainChildren.push(h('div', { key: 'asks', style: S.card },
            h('div', { style: S.cardTitle }, '待回答问题（' + asks.length + '）'),
            asks.map(function (a) {
              return h('div', { key: a.id, style: S.item },
                h('span', { style: { color: COLOR.amber, flex: '0 0 auto' } }, '?'),
                h('span', { style: Object.assign({}, S.itemText, { fontSize: '12px' }) },
                  clip(a.question || '', 400),
                  a.created_at ? h('span', { style: { color: COLOR.faint, fontSize: '11px' } }, ' · ' + fmtTime(a.created_at)) : null));
            }),
            h('div', { style: { fontSize: '11px', color: COLOR.faint, marginTop: '4px' } }, '请回到对应会话中回答模型的问题。')));
        }

        // 最近记录（左右并排）
        const rdCard = h('div', { key: 'rdep', style: S.card },
          h('div', { style: S.cardTitle }, '最近部署'),
          recentDeps.length === 0
            ? h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '暂无部署记录')
            : recentDeps.slice(0, 6).map(function (d) {
              const ok = d.status === 'deployed' || d.status === 'deployed_with_error';
              const col = ok ? COLOR.green : d.status === 'failed' ? COLOR.red : d.status === 'pending' ? COLOR.amber : COLOR.sub;
              return h('div', { key: 'rd-' + d.deployment_id, style: S.item },
                h('span', { style: { color: col, flex: '0 0 auto', fontSize: '12px' } }, ok ? '✓' : d.status === 'failed' ? '✕' : '…'),
                h('span', { style: Object.assign({}, S.itemText, { fontSize: '12px' }) },
                  (d.module || '?') + ' → ' + (d.task || '?') + '  ' + statusText(d.status),
                  d.created_at ? h('span', { style: { color: COLOR.faint, fontSize: '11px' } }, ' · ' + fmtTime(d.created_at)) : null));
            }));

        const rtCard = h('div', { key: 'rtest', style: S.card },
          h('div', { style: S.cardTitle }, '最近联调'),
          recentTests.length === 0
            ? h('div', { style: Object.assign({}, S.faint, { fontSize: '12px' }) }, '暂无联调记录')
            : recentTests.slice(0, 6).map(function (t) {
              const col = testStatusColor(t);
              const stText = t.passed === true ? '通过' : t.passed === false ? '失败' : statusText(t.status);
              return h('div', { key: 'rt-' + t.id, style: S.item },
                h('span', { style: { color: col, flex: '0 0 auto', fontSize: '12px' } }, t.passed === true ? '✓' : t.passed === false ? '✕' : '…'),
                h('span', { style: Object.assign({}, S.itemText, { fontSize: '12px' }) },
                  (t.module || '?') + '.' + (t.routine || '?') + ' [' + (t.level || '?') + ']  ' + stText,
                  (t.finished_at || t.created_at) ? h('span', { style: { color: COLOR.faint, fontSize: '11px' } }, ' · ' + fmtTime(t.finished_at || t.created_at)) : null));
            }));
        mainChildren.push(h('div', { key: 'grid2', style: S.grid2 }, [rdCard, rtCard]));
      }

      // ---------- 经验与技能页 ----------
      const skillSide = [];
      skillSide.push(h('div', { key: 'sk-title', style: { fontSize: '12px', fontWeight: 600, color: COLOR.sub, marginBottom: '8px' } },
        'RAPID 技能库（' + skills.length + '）'));
      if (skillsError) {
        skillSide.push(h('div', { key: 'sk-err', style: Object.assign({}, S.faint, { color: COLOR.red, lineHeight: '20px' }) }, skillsError));
      }
      if (!skillsLoaded) {
        skillSide.push(h('div', { key: 'sk-loading', style: S.faint }, '加载中…'));
      } else if (skills.length === 0) {
        skillSide.push(h('div', { key: 'sk-empty', style: Object.assign({}, S.faint, { lineHeight: '20px' }) },
          '技能库为空。可通过 rapid-agent 的 /api/skills/learn 上传文档或由模型 record_lesson 追加经验。'));
      } else {
        for (const sk of skills) {
          const active = skillSel === sk.id;
          const isLesson = sk.kind === 'lesson' || sk.id === 'abb-lessons';
          skillSide.push(h('div', {
            key: 'sk-' + sk.id,
            style: active ? S.sideItemActive : S.sideItem,
            onClick: function () { setSkillSel(sk.id); },
          }, h('div', { style: { display: 'flex', gap: '6px', alignItems: 'flex-start' } },
            h('span', { style: { color: isLesson ? COLOR.blue : COLOR.sub, marginTop: '4px', flex: '0 0 auto' } }, isLesson ? '★' : '•'),
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontWeight: 600, fontSize: '12px', wordBreak: 'break-word' } }, sk.name || sk.id),
              h('div', { style: { fontSize: '11px', color: COLOR.sub, marginTop: '2px' } },
                (isLesson ? '经验技能 · ' : '') + (sk.chunks || 0) + ' 块 · ' + (sk.documents || 0) + ' 文档')))));
        }
      }
      skillSide.push(h('div', { key: 'sk-foot', style: { fontSize: '11px', color: COLOR.faint, marginTop: '10px', lineHeight: '17px' } },
        '经验技能 abb-lessons 每轮自动注入；其余为文档检索技能。'));

      const skillMain = [];
      const selSkill = skills.filter ? skills.filter(function (s) { return s.id === skillSel; })[0] : null;
      if (!skillsError && (!selSkill || !skillTextLoading && !skillText && !skillDetail)) {
        skillMain.push(h('div', { key: 'sk-empty2', style: Object.assign({}, S.dim, { padding: '40px 0' }) },
          skillsLoaded ? '请选择左侧一个技能查看全文。' : '正在加载技能库…'));
      } else if (selSkill) {
        const docs = skillDetail && Array.isArray(skillDetail.documents) ? skillDetail.documents : [];
        const isLesson = selSkill.kind === 'lesson' || selSkill.id === 'abb-lessons';
        skillMain.push(h('div', { key: 'sk-head', style: S.card },
          h('div', { style: S.row },
            h('div', { style: { fontSize: '15px', fontWeight: 700, minWidth: 0, wordBreak: 'break-word' } }, selSkill.name || selSkill.id),
            h('span', { style: Object.assign({}, S.chip, { color: isLesson ? COLOR.blue : COLOR.sub }) }, isLesson ? '经验技能' : (selSkill.kind || 'doc')),
            h('span', { style: { flex: '1 1 auto' } }),
            h('span', { style: { fontSize: '12px', color: COLOR.faint } }, 'id: ' + selSkill.id)
          ),
          h('div', { style: { marginTop: '6px', fontSize: '12px', color: COLOR.sub, lineHeight: '19px' } }, selSkill.description || '（无描述）'),
          h('div', { style: Object.assign({}, S.row, { marginTop: '8px', fontSize: '12px', color: COLOR.sub }) },
            h('span', null, '文档 ' + (selSkill.documents || 0) + ' · 切块 ' + (selSkill.chunks || 0) + ' · 更新 ' + fmtTime(selSkill.updated_at)),
            selSkill.instruction_names && selSkill.instruction_names.length
              ? h('span', null, '指令 ' + selSkill.instruction_names.slice(0, 8).join('、'))
              : null),
          isLesson
            ? h('div', { style: { marginTop: '6px', fontSize: '12px', color: COLOR.blue, lineHeight: '19px' } },
              '这是历次踩坑固化的经验技能：每轮 rapid_context 会自动注入全文；模型可用 record_lesson 继续追加新教训。')
            : null,
          docs.length > 0
            ? h('div', { style: { marginTop: '6px', fontSize: '11px', color: COLOR.faint, lineHeight: '17px' } },
              '来源：' + docs.map(function (d) { return d.name || d.path || d.id; }).join(' · '))
            : null
        ));
        skillMain.push(h('div', { key: 'sk-text', style: Object.assign({}, S.card, { flex: '1 1 auto', minHeight: '200px' }) },
          h('div', { style: S.cardTitle }, '技能全文' + (skillDetail && skillDetail.truncated ? '（较长，已截断前 2 万字）' : '')),
          skillTextLoading
            ? h('div', { style: S.faint }, '加载中…')
            : h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0, fontSize: '12.5px', lineHeight: '20px', fontFamily: 'inherit' } },
              skillText || '（没有内容）')
        ));
        skillMain.push(h('div', { key: 'sk-how', style: S.card },
          h('div', { style: S.cardTitle }, '怎么查看 / 修改'),
          h('div', { style: { fontSize: '12px', color: COLOR.sub, lineHeight: '20px' } },
            '界面：左侧栏「RAPID 助手」→ 顶部「经验与技能」。',
            h('br', null),
            '接口：GET ' + SERVICE_URL + '/api/skills（列表）、GET ' + SERVICE_URL + '/api/skills/' + selSkill.id + '/text（全文）。',
            h('br', null),
            '磁盘原文：rapid-agent\\data\\docs\\abb-lessons\\RAPID 实战避坑经验.md；模型调 record_lesson 时会自动追加并重建索引。')
        ));
      }

      const isSkillsTab = tab === 'skills';
      const body = isSkillsTab
        ? [
          h('div', { key: 'sk-side', style: S.sideList }, skillSide),
          h('div', { key: 'sk-main', style: S.mainPane }, skillMain),
        ]
        : [
          h('div', { key: 'side', style: S.sideList }, sideChildren),
          h('div', { key: 'main', style: S.mainPane }, mainChildren),
        ];

      return h('div', { style: S.page },
        h('div', { style: S.pageHeader },
          h('div', { style: S.pageTitle }, 'RAPID 智能助手'),
          h('div', { style: S.pageSub }, 'ABB 机器人编程 Agent · 控制器工作台'),
          h('div', { style: { display: 'flex', gap: '6px', marginLeft: '14px' } },
            h(Btn, { small: true, primary: !isSkillsTab, onClick: function () { setTab('work'); } }, '工作台'),
            h(Btn, { small: true, primary: isSkillsTab, onClick: function () { setTab('skills'); } }, '经验与技能')
          ),
          h('span', { style: { flex: '1 1 auto' } }),
          h(Btn, {
            small: true,
            onClick: function () {
              if (isSkillsTab) setSkillTick(function (n) { return n + 1; });
              else load();
            },
          }, '刷新'),
          h('span', { style: { fontSize: '12px', color: COLOR.faint } }, '自动刷新 ' + Math.round(POLL_MS / 100) / 10 + 's')
        ),
        h('div', { style: S.pageBody }, body)
      );
    }

    return {
      inject: ['slots', 'layout', 'uiWorkspace'],
      apply(ctx) {
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'rapid-status',
          order: 5,
          inject: () => ({
            openPanel: () => { try { ctx.layout.selectPanel(PANEL_ID); } catch (e) { /* ignore */ } },
          }),
        }, RapidHeaderStatus));

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          inject: () => ({
            openSession: (sid) => {
              try {
                ctx.layout.selectPanel(null);
                ctx.uiWorkspace.openSession(sid);
              } catch (e) { /* ignore */ }
            },
          }),
        }, RapidPage));

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: () => 'RAPID 助手',
        }, RapidIcon));
      },
    };
  },
});
