/**
 * dsh-task-board-md — 左栏「看板」：把 PM/state/TASKS.md 渲染成四象限看板；卡片带项目编号（[Pxx] 标签）。
 *
 * - 数据：host 路由 /task-board-md/data；点卡片看原文；卡片上带「产出」链接可预览文件
 * - 布局：4 象限（紧急且重要 / 紧急但不重要 / 不紧急但重要 / 不紧急不重要）为普通列，
 *   「持续项」不再当普通列、改为右侧固定小栏「持续项」；旧 3 区（等你 / 我在推 / 等外部）
 *   保留在 SECTIONS 里，兼容期旧任务板仍能渲染
 * - 等你：不再成区，改成行标记（👤 + 顶部统计）
 * - 入口：DSH 左栏图标（slot sidebar.panellist）+ 主区页面（slot main）
 * - 只读、不调模型
 */
window.__ModuleLoader__.load({
  id: 'dsh-task-board-md',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect } = React;
    const PANEL_ID = 'task-board-md';
    let boardCache = null;
    const MAX_DONE = 12;
    const PATH_RE = /(?:^|[\s(（`])((?:产出|PM|knowledge|日报|handoff|tools|bundles)\/[^\s)）`，。；、"']+\.(?:md|txt|json|js|mjs|cjs|yml|yaml|csv))/g;

    // 顺序 = 象限 → 旧 3 区（兼容期）→ 已完成 → 持续项。
    // 解析匹配仍是「## 标题 includes key」，只渲染实际存在的区；「已完成」「持续项」是特殊区。
    const SECTIONS = [
      { key: '紧急且重要', hint: '先做', color: '#e5534b' },
      { key: '紧急但不重要', hint: '顺手清', color: '#d29922' },
      { key: '不紧急但重要', hint: '排期', color: '#58a6ff' },
      { key: '不紧急不重要', hint: '有空再做', color: '#8b949e' },
      { key: '等你', hint: '卡点在你', color: '#e5534b' },
      { key: '我在推', hint: '卡点在我', color: '#4c8dff' },
      { key: '等外部', hint: '不卡人', color: '#8b949e' },
      { key: '已完成', hint: '最近完成', color: '#3fb950' },
      { key: '持续项', hint: '长期约定 / 持续项', color: '#a371f7' },
    ];

    // 「等你」不再成区：行级标记 —— 归属含「燕楠」或状态列以 👤 开头
    function isWaitingRow(row) {
      return String(row.sessionName || '').includes('燕楠') || String(row.state || '').startsWith('👤');
    }

    // 普通区 = 所有非特殊区（4 象限 + 旧 3 区）；已完成 / 持续项 不算
    function isNormalSection(key) {
      return key !== '已完成' && key !== '定时';
    }

    function clean(cell) {
      return String(cell == null ? '' : cell)
        .replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1')
        .replace(/\*\*/g, '')
        .replace(/`/g, '')
        .replace(/<br\s*\/?>/gi, ' ')
        .trim();
    }

    function splitRow(line) {
      const raw = line.trim().replace(/^\|/, '').replace(/\|$/, '');
      const cells = [];
      let buf = '';
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (ch === '\\' && raw[i + 1] === '|') { buf += '|'; i++; continue; }
        if (ch === '|') { cells.push(buf); buf = ''; continue; }
        buf += ch;
      }
      cells.push(buf);
      return cells.map(clean);
    }

    function pathsIn(text) {
      const out = [];
      const src = String(text || '');
      for (const m of src.matchAll(/\]\(([^)\s]+\.(?:md|txt|json|js|mjs|cjs|yml|yaml|csv))\)/g)) {
        const q = m[1].replace(/^(?:\.\.?\/)+/, '').replace(/^\/+/, '');
        if (q && !out.includes(q)) out.push(q);
      }
      for (const m of src.matchAll(PATH_RE)) {
        const p = m[1].replace(/[.,;:]+$/, '').replace(/^(?:\.\.?\/)+/, '').replace(/^\/+/, '');
        if (p && !out.includes(p)) out.push(p);
      }
      return out.slice(0, 3);
    }

    function idNumber(id) {
      const m = String(id || '').match(/\d+/);
      return m ? Number(m[0]) : 9999;
    }

    function parseTasks(md) {
      const byKey = new Map();
      let current = null;
      let header = null;
      let lineNo = 0;
      for (const rawLine of String(md || '').split('\n')) {
        lineNo++;
        const line = rawLine.replace(/\r$/, '');
        if (/^##\s+/.test(line)) {
          const title = line.replace(/^##\s+/, '').trim();
          const conf = SECTIONS.find((s) => title.indexOf(s.key) >= 0);
          current = null; header = null;
          if (conf) {
            if (!byKey.has(conf.key)) {
              current = { key: conf.key, hint: conf.hint, color: conf.color, rows: [] };
              byKey.set(conf.key, current);
            } else {
              current = byKey.get(conf.key);
            }
          }
          continue;
        }
        if (!current) continue;
        if (/^#{2,}\s+/.test(line)) { header = null; continue; }
        if (!/^\s*\|/.test(line)) { if (!line.trim()) header = null; continue; }
        const cells = splitRow(line);
        if (!header) { header = cells; current.header = cells; continue; }
        if (cells.every((c) => /^:?-{2,}:?$/.test(c) || !c)) continue;
        if (!cells[0] || cells[0] === '—') continue;

        const heads = current.header || [];
        const pick = (keys) => {
          for (let i = 0; i < heads.length; i++) {
            if (keys.some((k) => heads[i].indexOf(k) >= 0)) return cells[i];
          }
          return '';
        };
        const hasIdCol = /#|编号/.test(heads[0] || '');
        const priority = pick(['优先']);
        const next = pick(['下一步', '你只需要做什么', '结果', '做了什么', '说明', '时间', '详情']);
        const sessionName = pick(['会话']);
        const urgency = pick(['急']);
        const state = pick(['状态']);
        let row;
        if (hasIdCol) {
          const meta = [urgency ? '[' + urgency + ']' : '', state ? '[' + state + ']' : '', priority, next].filter(Boolean).join(' · ') || cells.slice(2).filter(Boolean).join(' · ');
          row = { id: cells[0], title: cells[1] || '', state, urgency, meta, line: lineNo, sessionName, cells };
        } else {
          row = { id: '', title: cells[0] || '', state, urgency, meta: [urgency ? '[' + urgency + ']' : '', state ? '[' + state + ']' : '', cells[1], next].filter((v, i, a) => v && a.indexOf(v) === i).join(' · '), line: lineNo, sessionName, cells };
        }
        row.links = pathsIn(line);
        const pm = (row.meta || row.cells.join(' ')).match(/\[(P\d{2}[^\]]*)\]/);
        row.project = pm ? pm[1] : '';
        if (row.project) row.meta = String(row.meta || '').replace(/\[P\d{2}[^\]]*\]\s*/, '');
        current.rows.push(row);
      }

      const out = [];
      for (const conf of SECTIONS) {
        const sec = byKey.get(conf.key);
        if (!sec) continue;
        // 只对普通区按任务号排；已完成 / 定时 保持文档顺序（板里已完成是最新日期在前，折叠时才不会漏掉最新 N 条）
        if (isNormalSection(conf.key)) sec.rows.sort((a, b) => idNumber(a.id) - idNumber(b.id) || String(a.id).localeCompare(String(b.id)));
        out.push(sec);
      }
      return out;
    }

    async function readTasks(ctx) {
      let url = 'task-board-md/data';
      try {
        if (ctx.betterSidebar && typeof ctx.betterSidebar.hostRouteUrl === 'function') {
          url = ctx.betterSidebar.hostRouteUrl('task-board-md/data');
        } else {
          url = new URL('task-board-md/data', document.baseURI).toString();
        }
      } catch (e) { /* relative fallback */ }
      const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
      const json = await res.json();
      if (!json || json.ok === false) throw new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
      return (json.value && json.value.content) || '';
    }

    async function readWorkspaceFile(ctx, p) {
      let base = 'task-board-md/file';
      try {
        if (ctx.betterSidebar && typeof ctx.betterSidebar.hostRouteUrl === 'function') {
          base = ctx.betterSidebar.hostRouteUrl('task-board-md/file');
        } else {
          base = new URL('task-board-md/file', document.baseURI).toString();
        }
      } catch (e) { /* relative fallback */ }
      const url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'path=' + encodeURIComponent(p);
      const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
      const json = await res.json();
      if (!json || json.ok === false) throw new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
      return json.value;
    }

        async function readModelStatus(ctx) {
      let url = 'task-board-md/model-status';
      try {
        if (ctx.betterSidebar && typeof ctx.betterSidebar.hostRouteUrl === 'function') {
          url = ctx.betterSidebar.hostRouteUrl('task-board-md/model-status');
        } else {
          url = new URL('task-board-md/model-status', document.baseURI).toString();
        }
      } catch (e) { /* relative fallback */ }
      const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
      const json = await res.json();
      if (!json || json.ok === false) throw new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
      return json.value || null;
    }

    // 探测失败时不要一直显示「探测中」——给一个明确状态，并让下一轮 load 重试
    async function readModelStatusSafe(ctx) {
      try {
        const v = await readModelStatus(ctx);
        return v || { probeFailed: true };
      } catch (e) {
        return { probeFailed: true, message: String((e && e.message) || e) };
      }
    }

    async function readSessions(ctx) {

      let url = 'task-board-md/sessions';
      try {
        if (ctx.betterSidebar && typeof ctx.betterSidebar.hostRouteUrl === 'function') {
          url = ctx.betterSidebar.hostRouteUrl('task-board-md/sessions');
        } else {
          url = new URL('task-board-md/sessions', document.baseURI).toString();
        }
      } catch (e) { /* relative fallback */ }
      try {
        const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
        const json = await res.json();
        if (!json || json.ok === false) return {};
        return (json.value && json.value) || {};
      } catch (e) { return {}; }
    }

    function openSession(ctx, id) {
      try {
        const ws = (ctx.get && ctx.get('uiWorkspace')) || ctx.uiWorkspace;
        if (ws && typeof ws.openSession === 'function') { ws.openSession(id); return true; }
      } catch (e) { /* fall through */ }
      return false;
    }

    function copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text); return true; }
      } catch (e) { /* fall back */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        return true;
      } catch (e) { return false; }
    }

    function Card({ row, color, selected, waiting, onClick, onOpenFile, onOpenSession, onToast }) {
      return h('div', {
        title: (row.title || '') + '\n点击查看原文（第 ' + row.line + ' 行）',
        onClick,
        style: {
          borderLeft: '3px solid ' + color,
          background: selected ? 'color-mix(in srgb, currentColor 14%, transparent)' : 'color-mix(in srgb, currentColor 5%, transparent)',
          borderRadius: 6, padding: '7px 9px', margin: '6px 0', cursor: 'pointer',
        },
        onMouseEnter: (e) => { e.currentTarget.style.background = 'color-mix(in srgb, currentColor 10%, transparent)' },
        onMouseLeave: (e) => { e.currentTarget.style.background = selected ? 'color-mix(in srgb, currentColor 14%, transparent)' : 'color-mix(in srgb, currentColor 5%, transparent)' },
      },
      h('div', { style: { display: 'flex', gap: 6, alignItems: 'baseline' } },
        row.id ? h('span', { style: { opacity: 0.6, fontSize: 11, fontVariantNumeric: 'tabular-nums' } }, (waiting ? '👤 ' : '') + row.id) : null,
        row.project ? h('span', { title: '所属项目', style: { fontSize: 10, padding: '0 4px', lineHeight: '16px', borderRadius: 3, border: '1px solid color-mix(in srgb, currentColor 28%, transparent)', opacity: 0.9, whiteSpace: 'nowrap' } }, row.project) : null,
        h('span', { style: { fontSize: 13, lineHeight: '18px' } }, (row.title || '').slice(0, 120)),
      ),
      row.meta ? h('div', { style: { opacity: 0.6, fontSize: 11, marginTop: 3, lineHeight: '15px' } }, (!row.id && waiting ? '👤 ' : '') + row.meta.slice(0, 90)) : null,
      row.links && row.links.length ? h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 } },
        row.links.map((p) => h('span', {
          key: p,
          onClick: (e) => { e.stopPropagation(); onOpenFile(p); },
          title: p,
          style: {
            fontSize: 10, opacity: 0.8, padding: '0 5px', lineHeight: '16px',
            border: '1px solid color-mix(in srgb, currentColor 22%, transparent)',
            borderRadius: 3, cursor: 'pointer', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          },
        }, '📄 ' + p.split('/').pop()))) : null,
      row.session ? h('div', { style: { marginTop: 4 } },
        h('span', {
          onClick: (e) => { e.stopPropagation(); if (!row.session.id) { onToast('没找到会话：' + row.session.title); return; } const ok = onOpenSession(row.session.id); onToast(ok ? '已切到 ' + row.session.title : '会话 ID：' + row.session.id); },
          title: row.session.id,
          style: {
            fontSize: 10, opacity: 0.8, padding: '0 5px', lineHeight: '16px',
            border: '1px dashed color-mix(in srgb, currentColor 24%, transparent)',
            borderRadius: 3, cursor: 'pointer', maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block',
          },
        }, '💬 ' + row.session.title + (row.session.count > 3 ? ' ·' + row.session.count : ''))) : null,
      );
    }

    function PreviewBar(props) {
      const { mode, row, lines, file, onCopy, onClose } = props;
      const head = h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
        h('span', { style: { fontWeight: 600, fontSize: 12 } }, mode === 'file' ? (file.path || '') : ((row.id ? row.id + ' · ' : '') + row.title)),
        h('span', { style: { opacity: 0.55, fontSize: 11 } },
          mode === 'file'
            ? (file.content ? String(file.content.split('\n').length) + ' 行' : '') + (file.size ? ' · ' + Math.round(file.size / 1024) + ' KB' : '')
            : 'TASKS.md 第 ' + row.line + ' 行'),
        h('div', { style: { flex: 1 } }),
        h('button', { onClick: onCopy, style: { fontSize: 11, padding: '1px 8px', cursor: 'pointer' } }, mode === 'file' ? '复制路径' : '复制行号'),
        h('button', { onClick: onClose, style: { fontSize: 11, padding: '1px 8px', cursor: 'pointer' } }, '关闭'),
      );
      let body;
      if (mode === 'file') {
        body = h('pre', { style: { margin: 0, maxHeight: 180, overflow: 'auto', fontSize: 11, lineHeight: '16px', opacity: 0.82, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
          String(file.content || '').split('\n').slice(0, 120).join('\n'));
      } else {
        const from = Math.max(1, row.line - 2);
        const to = Math.min(lines.length, row.line + 2);
        const chunk = [];
        for (let i = from; i <= to; i++) chunk.push(String(i).padStart(4, ' ') + '  ' + lines[i - 1]);
        body = h('pre', { style: { margin: 0, maxHeight: 150, overflow: 'auto', fontSize: 11, lineHeight: '16px', opacity: 0.8, whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, chunk.join('\n'));
      }
      return h('div', { style: { borderTop: '1px solid color-mix(in srgb, currentColor 16%, transparent)', marginTop: 8, paddingTop: 8 } }, head, body);
    }

    // 顶部状态条第三段：主机 batch 进度（数据来自 host 端 readModelStatus 附加的 models.hostBatch）
    function hostBatchText(models) {
      if (!models) return '探测中…';
      if (models.probeFailed) return '探测失败';
      const hb = models.hostBatch;
      if (!hb || !hb.ran) return '未跑';
      const at = hb.lastRunAt ? new Date(hb.lastRunAt) : null;
      const hhmm = at && !isNaN(at.getTime())
        ? at.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
        : '';
      return (Number(hb.processed) || 0) + ' 块' + (hhmm ? ' · ' + hhmm + ' 跑过' : '');
    }

    // 「定时」不再当普通列：右侧固定小栏「长期约定」，渲染成 事项 / 时间 两列小列表（列按表头名取）
    function TimeList({ sec }) {
      const heads = sec.header || [];
      const colIndex = (keys) => {
        for (let i = 0; i < heads.length; i++) if (keys.some((k) => heads[i].indexOf(k) >= 0)) return i;
        return -1;
      };
      const iItem = colIndex(['事项', '任务', '内容']);
      const iTime = colIndex(['时间', '日期', '频率']);
      const rows = sec.rows.map((row, i) => {
        const cells = row.cells || [];
        const item = (iItem >= 0 ? cells[iItem] : '') || row.title || '';
        const time = iTime >= 0 ? (cells[iTime] || '') : '';
        return h('div', {
          key: 'timed-' + i,
          title: item + (time ? ' · ' + time : ''),
          style: { display: 'flex', gap: 6, alignItems: 'baseline', padding: '3px 2px', borderBottom: '1px solid color-mix(in srgb, currentColor 8%, transparent)' },
        },
        h('span', { style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: '17px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item || '（无）'),
        h('span', { style: { fontSize: 11, opacity: 0.6, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, time),
        );
      });
      return h('div', {
        style: {
          flex: '0 0 190px', width: 190, minWidth: 190, display: 'flex', flexDirection: 'column',
          background: 'color-mix(in srgb, currentColor 3%, transparent)',
          borderRadius: 8, padding: '8px 10px', minHeight: 0,
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6, borderBottom: '1px solid color-mix(in srgb, currentColor 14%, transparent)' } },
        h('span', { style: { width: 8, height: 8, borderRadius: 4, background: sec.color } }),
        h('span', { style: { fontWeight: 600 } }, '长期约定'),
        h('span', { style: { opacity: 0.5, fontSize: 11 } }, sec.hint),
        h('span', { style: { marginLeft: 'auto', opacity: 0.65, fontSize: 11 } }, String(sec.rows.length)),
      ),
      h('div', { style: { overflowY: 'auto', paddingTop: 4, minHeight: 0 } },
        rows.length ? rows : h('div', { style: { opacity: 0.45, fontSize: 12, padding: '6px 2px' } }, '（无）'),
      ));
    }

    function BoardPage(props) {
      const ctx = props.ctx || {};
      const [state, setState] = useState(() => boardCache || { loading: true, error: null, sections: [], md: '', updated: null });
      const [tick, setTick] = useState(0);
      const [toast, setToast] = useState('');
      const [doneOpen, setDoneOpen] = useState(false);
      const [selected, setSelected] = useState(null);
      const [file, setFile] = useState(null);
      const [fileError, setFileError] = useState('');
      const [openProject, setOpenProject] = useState(null);
      const [models, setModels] = useState(null);

      function buildSections(md) {
        const sections = parseTasks(md);
        const URG = { E0: 0, E1: 1, E2: 2, E3: 3 };
        for (const sec of sections) { if (sec.key === '已完成' || sec.key === '定时') continue; sec.rows.sort((a, b) => ((URG[a.urgency] == null ? 9 : URG[a.urgency]) - (URG[b.urgency] == null ? 9 : URG[b.urgency])) || String(a.id || '').localeCompare(String(b.id || ''))); }
        for (const sec of sections) for (const row of sec.rows) {
          row.session = row.sessionName ? { id: '', title: row.sessionName, count: 0 } : null;
        }
        return sections;
      }

      useEffect(() => {
        let alive = true;
        let timer = null;
        async function load() {
          try {
            const md = await readTasks(ctx);
            if (!alive) return;
            const sections = buildSections(md);
            const snap = { loading: false, error: null, sections, md, updated: new Date() };
            boardCache = snap;
            setState(snap);
            { const ms = await readModelStatusSafe(ctx); if (alive) setModels(ms); }
            // 第二阶段：会话标题（只读 ~40 个小 json，毫秒级；不阻塞首屏）
            try {
              const map = await readSessions(ctx);
              const titles = Array.isArray(map && map.titles) ? map.titles : [];
              const norm = (x) => String(x || '').replace(/\s+/g, '');
              for (const sec of sections) for (const row of sec.rows) {
                if (!row.sessionName) continue;
                const want = norm(row.sessionName);
                for (const entry of titles) {
                  if (norm(entry.title) === want || norm(entry.title).indexOf(want) >= 0) {
                    row.session = { id: entry.id, title: String(entry.title), count: 0 };
                    break;
                  }
                }
              }
              if (alive) { const snap2 = { ...snap, sections: sections.slice() }; boardCache = snap2; setState(snap2); }
            } catch (e) { /* 标题失败不影响看板 */ }
          } catch (e) {
            if (!alive) return;
            setState({ loading: false, error: String((e && e.message) || e), sections: [], md: '', updated: null });
          }
        }
        load();
        timer = setInterval(load, 60000);
        return () => { alive = false; if (timer) clearInterval(timer); };
      }, [ctx]);

      // 手动刷新/整理后：只重读 TASKS.md（不重扫会话、不重启模型探测），又快又不丢上下文
      useEffect(() => {
        if (!tick) return;
        let alive = true;
        (async () => {
          try {
            const md = await readTasks(ctx);
            if (!alive) return;
            const sections = buildSections(md);
            const snap = { loading: false, error: null, sections, md, updated: new Date() };
            boardCache = snap;
            setState(snap);
          } catch (e) { /* 失败保留旧数据 */ }
        })();
        return () => { alive = false; };
      }, [ctx, tick]);

      const lines = state.md ? state.md.split('\n') : [];
      // 「等你」不再成区：按行标记统计（普通区内 归属含燕楠 或 状态以 👤 开头）；
      // 旧板若仍有「等你」区，整区行数照旧计入，旧板统计不变。
      const waitingLines = new Set();
      let totalWaiting = 0;
      for (const sec of state.sections) {
        if (!isNormalSection(sec.key)) continue;
        for (const row of sec.rows) {
          if (sec.key === '等你' || isWaitingRow(row)) { waitingLines.add(row.line); totalWaiting++; }
        }
      }
      const timedSection = state.sections.find((s) => s.key === '定时');
      const flash = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2500); };
      // 项目 → 任务列表（项目面板 + 二级页共用）
      const projectRows = new Map();
      for (const sec of state.sections) {
        for (const row of sec.rows) {
          if (!row.project) continue;
          if (!projectRows.has(row.project)) projectRows.set(row.project, []);
          projectRows.get(row.project).push(row);
        }
      }
      const projectSummary = [...projectRows.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));

      async function openFilePreview(p) {
        setFileError('');
        try {
          const value = await readWorkspaceFile(ctx, p);
          setFile(value);
          setSelected(null);
        } catch (e) {
          setFileError(p + '：' + String((e && e.message) || e));
        }
      }

      return h('div', { style: { height: '100%', display: 'flex', flexDirection: 'column', padding: '14px 16px', boxSizing: 'border-box', fontSize: 13 } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 } },
          h('div', { style: { fontSize: 16, fontWeight: 700 } }, '看板'),
          h('div', { style: { opacity: 0.55, fontSize: 12 } },
            state.updated ? '更新 ' + state.updated.toLocaleTimeString('zh-CN', { hour12: false }) : '读取中…',
            totalWaiting ? ' · 等你 ' + totalWaiting + ' 条' : ''),
          h('div', { style: { flex: 1 } }),
          toast ? h('div', { style: { opacity: 0.75, fontSize: 11 } }, toast) : null,
          h('button', { onClick: () => setTick((n) => n + 1), style: { fontSize: 12, padding: '2px 10px', cursor: 'pointer' } }, '刷新'),
          h('button', {
            title: '把象限里状态为「已完成」的行搬进「已完成」区（写盘前自动备份 TASKS.md）',
            onClick: async () => {
              try {
                let url = 'task-board-md/tidy';
                try {
                  if (ctx.betterSidebar && typeof ctx.betterSidebar.hostRouteUrl === 'function') url = ctx.betterSidebar.hostRouteUrl('task-board-md/tidy');
                  else url = new URL('task-board-md/tidy', document.baseURI).toString();
                } catch (e) { /* relative fallback */ }
                const res = await fetch(url, { method: 'POST', headers: { accept: 'application/json' } });
                const json = await res.json();
                if (!json || json.ok === false) throw new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
                const v = json.value || {};
                flash(v.moved ? ('已整理 ' + v.moved + ' 条' + (v.backup ? '（备份 ' + v.backup + '）' : '')) : '没有需要整理的已完成任务');
                setTick((n) => n + 1);
              } catch (e) {
                flash('整理失败：' + String((e && e.message) || e));
              }
            },
            style: { fontSize: 12, padding: '2px 10px', cursor: 'pointer' },
          }, '整理已完成'),
        ),
        h('div', { style: { display: 'flex', gap: 14, alignItems: 'center', fontSize: 12, marginBottom: 8, opacity: 0.85 } },
          h('span', null, '主机：' + (!models ? '探测中…' : (models.probeFailed ? '探测失败' : (models.host && models.host.alive ? (models.host.busy ? '工作中' : '空闲') : '离线')))),
          h('span', null, '备机：' + (!models ? '探测中…' : (models.probeFailed ? '探测失败' : (models.spare && models.spare.alive ? ((models.spare.busy ? '工作中' : '空闲') + ' · 队列剩余≈' + (models.spare.queueMinutes || 0) + ' 分' + ((models.spare.running && models.spare.running.length) ? ' · 跑 ' + models.spare.running.join(',') : '')) : '离线')))),
          h('span', null, '主机batch：' + hostBatchText(models)),
        ),
        fileError ? h('div', { style: { color: '#e5534b', fontSize: 12, marginBottom: 6 } }, '读不到产出：' + fileError) : null,
        h('div', { style: { flex: 1, display: 'flex', gap: 12, minHeight: 0, overflowX: 'auto' } }, (() => {
          const renderSection = (sec) => {
            const isDone = sec.key === '已完成';
            const visible = isDone && !doneOpen ? sec.rows.slice(0, MAX_DONE) : sec.rows;
            const hidden = isDone && !doneOpen ? Math.max(0, sec.rows.length - MAX_DONE) : 0;
            return h('div', {
              key: sec.key,
              style: {
                flex: '1 1 0', minWidth: 190, display: 'flex', flexDirection: 'column',
                background: 'color-mix(in srgb, currentColor 3%, transparent)',
                borderRadius: 8, padding: '8px 10px', minHeight: 0,
              },
            },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6, borderBottom: '1px solid color-mix(in srgb, currentColor 14%, transparent)' } },
              h('span', { style: { width: 8, height: 8, borderRadius: 4, background: sec.color } }),
              h('span', { style: { fontWeight: 600 } }, sec.key),
              h('span', { style: { opacity: 0.5, fontSize: 11 } }, sec.hint),
              h('span', { style: { marginLeft: 'auto', opacity: 0.65, fontSize: 11 } }, String(sec.rows.length)),
            ),
            h('div', { style: { overflowY: 'auto', paddingTop: 4, minHeight: 0 } },
              visible.length ? visible.map((row, i) => h(Card, {
                key: (row.id || 'x') + i, row, color: sec.color,
                waiting: waitingLines.has(row.line),
                selected: selected && selected.line === row.line,
                onClick: () => {
                  setFile(null);
                  setSelected(selected && selected.line === row.line ? null : row);
                  copyText('PM/state/TASKS.md:' + row.line + '  ' + row.id);
                  flash('已复制 PM/state/TASKS.md:' + row.line);
                },
                onOpenFile: openFilePreview,
                onOpenSession: (id) => openSession(ctx, id),
                onToast: flash,
              })) : h('div', { style: { opacity: 0.45, fontSize: 12, padding: '6px 2px' } }, '（无）'),
              hidden > 0 ? h('div', {
                onClick: () => setDoneOpen(true),
                style: { opacity: 0.55, fontSize: 12, padding: '6px 2px', cursor: 'pointer', textDecoration: 'underline' },
              }, '还有 ' + hidden + ' 条…（点击展开）') : null,
              isDone && doneOpen ? h('div', {
                onClick: () => setDoneOpen(false),
                style: { opacity: 0.55, fontSize: 12, padding: '6px 2px', cursor: 'pointer', textDecoration: 'underline' },
              }, '收起') : null,
            ),
            );
          };
          const isDoneRow = (row) => {
            const st = String(row.state || '');
            return /已完成/.test(st) && !/待审|处理中|打回/.test(st);
          };
          const doneSec0 = state.sections.find((s) => s.key === '已完成');
          const doneExtra = [];
          const visibleSections = state.sections
            .filter((sec) => isNormalSection(sec.key) && sec.key !== '持续项')
            .map((sec) => ({ ...sec, rows: sec.rows.filter((row) => { if (isDoneRow(row)) { doneExtra.push(row); return false; } return true; }) }));
          const doneSec = doneSec0 ? { ...doneSec0, rows: [...doneExtra, ...doneSec0.rows] } : (doneExtra.length ? { key: '已完成', title: '已完成', rows: doneExtra } : null);
          const persistSec = state.sections.find((s) => s.key === '持续项');
          const renderProjects = () => h('div', { key: 'projects', style: { flex: '1 1 0', minWidth: 150, display: 'flex', flexDirection: 'column', background: 'color-mix(in srgb, currentColor 3%, transparent)', borderRadius: 8, padding: '8px 10px', minHeight: 0 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6, borderBottom: '1px solid color-mix(in srgb, currentColor 14%, transparent)' } },
              h('span', { style: { width: 8, height: 8, borderRadius: 4, background: '#a371f7' } }),
              h('span', { style: { fontWeight: 600 } }, '项目'),
              h('span', { style: { opacity: 0.5, fontSize: 11 } }, '点项目看任务，点编号看详情'),
              h('span', { style: { marginLeft: 'auto', opacity: 0.65, fontSize: 11 } }, String(projectSummary.length)),
            ),
            h('div', { style: { overflowY: 'auto', paddingTop: 4, minHeight: 0 } },
              projectSummary.length ? projectSummary.map(([name, rows]) => h('div', {
                key: name,
                title: name + '（' + rows.length + ' 个任务）—— 点击打开',
                onClick: () => setOpenProject(name),
                style: { padding: '4px 6px', margin: '4px 0', border: '1px solid color-mix(in srgb, currentColor 18%, transparent)', borderRadius: 5, fontSize: 12, cursor: 'pointer' },
              },
                h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6 } },
                  h('span', { style: { fontWeight: 600 } }, name),
                  h('span', { style: { marginLeft: 'auto', opacity: 0.45, fontSize: 10 } }, '▸'),
                ),
                h('div', { style: { opacity: 0.62, fontSize: 10.5, marginTop: 2, lineHeight: '14px', wordBreak: 'break-word' } },
                  rows.map((r) => r.id).join(' ')),
              )) : h('div', { style: { opacity: 0.45, fontSize: 12, padding: '6px 2px' } }, '（无）'),
            ),
          );
          return h('div', { style: { flex: 1, display: 'flex', gap: 14, minHeight: 0, minWidth: 0 } },
            h('div', { style: { flex: '4 1 0', display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr', gap: 10, minHeight: 0, minWidth: 0 } },
              state.sections.filter((sec) => isNormalSection(sec.key) && sec.key !== '持续项').map((sec) => {
                const v = visibleSections.find((x) => x.key === sec.key);
                return renderSection(v || sec);
              })),
            h('div', { style: { flex: '3 1 0', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, minWidth: 0 } },
              h('div', { style: { flex: '3 1 0', display: 'flex', gap: 10, minHeight: 0, minWidth: 0 } },
                [doneSec, persistSec].filter(Boolean).map(renderSection)),
              h('div', { style: { flex: '2 1 0', display: 'flex', minHeight: 0, minWidth: 0 } },
                renderProjects())),
          );
        })(),
        timedSection ? h(TimeList, { key: 'timed', sec: timedSection }) : null,
        ),
        openProject ? (() => {
          const rows = projectRows.get(openProject) || [];
          return h('div', {
            key: 'project-modal',
            style: { position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' },
            onClick: () => setOpenProject(null),
          },
            h('div', {
              onClick: (e) => e.stopPropagation(),
              style: { width: 'min(760px, 92vw)', maxHeight: '78vh', overflow: 'auto', background: 'canvas', border: '1px solid color-mix(in srgb, currentColor 22%, transparent)', borderRadius: 10, padding: '14px 16px', boxShadow: '0 12px 40px rgba(0,0,0,0.35)' },
            },
              h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 8 } },
                h('div', { style: { fontWeight: 700, fontSize: 15 } }, openProject),
                h('div', { style: { opacity: 0.55, fontSize: 11 } }, rows.length + ' 个任务'),
                h('div', { style: { flex: 1 } }),
                h('button', { onClick: () => setOpenProject(null), style: { fontSize: 12, padding: '2px 10px', cursor: 'pointer' } }, '关闭'),
              ),
              rows.map((r) => h('div', {
                key: r.line,
                style: { display: 'flex', gap: 10, alignItems: 'baseline', padding: '6px 2px', borderTop: '1px solid color-mix(in srgb, currentColor 10%, transparent)' },
              },
                h('span', {
                  onClick: () => { setSelected(r); setOpenProject(null); },
                  title: '查看任务详情',
                  style: { fontWeight: 600, cursor: 'pointer', textDecoration: 'underline', whiteSpace: 'nowrap' },
                }, String(r.id || '')),
                h('span', { style: { opacity: 0.6, fontSize: 11, whiteSpace: 'nowrap' } }, String(r.state || '')),
                h('span', {
                  style: { flex: 1, opacity: 0.85, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                  title: String(r.title || ''),
                }, String(r.title || '')),
              )),
            ),
          );
        })() : null,
        file ? h(PreviewBar, {
          mode: 'file', file,
          onCopy: () => { copyText(file.path); flash('已复制路径'); },
          onClose: () => setFile(null),
        }) : selected ? h(PreviewBar, {
          mode: 'task', row: selected, lines,
          onCopy: () => { copyText('PM/state/TASKS.md:' + selected.line + '  ' + selected.id); flash('已复制 PM/state/TASKS.md:' + selected.line); },
          onClose: () => setSelected(null),
        }) : null,
      );
    }

    function PanelIcon(props) {
      const size = Number(props && props.size) > 0 ? Number(props.size) : 18;
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true, focusable: false,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { display: 'block' },
      }, [
        h('rect', { key: 'f', x: 2, y: 2.5, width: 12, height: 11, rx: 2 }),
        h('path', { key: 'l1', d: 'M5 6h6M5 8.5h6M5 11h3.5' }),
      ]);
    }

    return {
      _parse: parseTasks,
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID, inject: () => ({ ctx }),
        }, BoardPage)));
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 20,
          label: () => '看板', inject: () => ({ ctx }),
        }, PanelIcon)));
      },
    };
  },
});
