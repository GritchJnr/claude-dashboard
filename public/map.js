'use strict';
// The map: where each part of the work is hosted, and the traffic between them right now, for every open session.
// Opens one step of a session in the journey.
async function goStep(session, a) {
  setFollow(false); S.replay = false; setView('journey');
  await open(session, { agent: a.agent || '', turn: a.turn || 0 });
  if (a.sub || !S.data) return;
  const id = a.step || a.id, i = J.list.findIndex(x => x.items?.some(e => e.id === id)); if (i < 0) return;
  travel(i); S.sel = id; S.stage = null; render();
}
const Atlas = (() => {
  const NS = 'http://www.w3.org/2000/svg', cards = {}, lines = new Map(), seen = new Set(), quiet = matchMedia('(prefers-reduced-motion: reduce)');
  let root, svg, data = null, setup = null, timer = 0, raf = 0, packets = [], last = 0, first = true, beat = 0, setupAt = 0, node = '', side, held = false;
  const KEY = { you: 'c4', hooks: 'soft', files: 'c5', shell: 'c5', mcp: 'c3', lan: 'c3', cloud: 'c3', local: 'c3', web: 'c1', claude: 'c7', back: 'c6' };
  const card = (id, ico, name, where) => { const c = { sub: h('small', { class: 'mw' }, where), say: h('div', { class: 'ms' }), more: h('div', { class: 'mx' }), name: h('b', {}, name) }; c.el = h('div', { class: 'mc m-' + id, id: 'm-' + id }, h('div', { class: 'mt' }, h('span', { 'aria-hidden': 'true' }, ico), c.name), c.sub, c.more, c.say); cards[id] = c; return c.el; };

  function build() {
    if (root) return;
    svg = document.createElementNS(NS, 'svg'); svg.setAttribute('aria-hidden', 'true');
    root = h('div', { id: 'atlas' },
      h('section', { class: 'mz pc', 'aria-label': 'On this computer' }, h('h2', {}, '💻 This computer'), h('div', { id: 'm-you' }, h('h3', {}, '💬 You'), h('div', { id: 'm-apps' })),
        card('code', '⚙️', 'Claude Code', 'Runs the work'), card('proxy', '🗜️', 'Proxy', ''), card('hooks', '🪝', 'Hooks', 'Your scripts'), card('files', '📁', 'Files', 'On your disk'), card('local', '🔌', 'Local tools', 'Connected programs'), card('shell', '⌨️', 'Commands', 'In your shell'), h('div', { id: 'm-extra' })),
      h('section', { class: 'mz lan', 'aria-label': 'On your network' }, h('h2', {}, '🏠 Your network'), card('lan', '🔌', 'Network tools', 'On another computer')),
      h('section', { class: 'mz net', 'aria-label': 'On the internet' }, h('h2', {}, '☁️ Internet'), card('claude', '🧠', 'Claude', 'The AI model'), card('cloud', '🔗', 'Online tools', 'Connected services'), card('web', '🌐', 'Websites', 'Pages and searches')));
    root.prepend(svg);
    $('map').append(root, h('div', { class: 'mfoot' }, h('span', { id: 'mnote', class: 'soft', role: 'status' }), h('button', { onclick: () => showSetup() }, '🔍 Check my setup')));
    side = h('aside', { id: 'mside', 'aria-label': 'What this box is doing', hidden: '' }); $('map').append(side);
    for (const c of Object.values(cards)) { c.el.tabIndex = 0; c.el.setAttribute('role', 'button'); c.el.title = 'See what it’s doing'; }
    // The boxes are redrawn as things change, so clicks are caught here, and nothing is redrawn while the mouse is down.
    root.addEventListener('pointerdown', () => { held = true; }); for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { held = false; });
    root.addEventListener('click', e => { const c = !e.target.closest('button') && e.target.closest('.mc'); if (c && c.id !== 'mapp-none') show(c.id); });
    root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute('role') === 'button') { e.preventDefault(); show(e.target.closest('.mc').id); } });
    addEventListener('keydown', e => { if (e.key === 'Escape' && node && J.view === 'map' && !document.querySelector('dialog[open]')) show(''); });
    new ResizeObserver(() => { if (J.view === 'map') route(); }).observe(root);
  }

  // ---- lines
  const EDGES = () => { const p = proxyOn(), extra = [...document.querySelectorAll('#m-extra [data-from]')].map(e => [e.dataset.from, e.id, e.id]); return [...document.querySelectorAll('.mapp')].map(a => [a.id, 'm-code', a.id]).concat(p ? [['m-code', 'm-proxy', 'proxy'], ['m-proxy', 'm-claude', 'claude']] : [['m-code', 'm-claude', 'claude']], [['m-code', 'm-hooks', 'hooks'], ['m-code', 'm-files', 'files'], ['m-code', 'm-local', 'local'], ['m-code', 'm-shell', 'shell'], ['m-code', 'm-cloud', 'cloud'], ['m-code', 'm-web', 'web'], ['m-claude', 'm-web', 'search']], cards.lan.el.hidden ? [] : [['m-code', 'm-lan', 'lan']], extra); };
  function route() {
    if (!root?.offsetWidth) return;
    const o = root.getBoundingClientRect(), box = id => { const r = $(id).getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top }; };
    svg.setAttribute('width', root.offsetWidth); svg.setAttribute('height', root.offsetHeight);
    const keep = new Set(), narrow = root.offsetWidth < 900, code = box('m-code'), under = Math.min(box('m-hooks').t, box('m-files').t);
    for (const [a, b, id] of EDGES()) {
      const A = box(a), B = box(b), n = v => v.toFixed(1); let d;
      if (id === 'search') d = `M ${n(A.r)} ${n(A.y)} C ${n(A.r + 34)} ${n(A.y)}, ${n(B.r + 34)} ${n(B.y)}, ${n(B.r)} ${n(B.y)}`;
      else if (!narrow && ['cloud', 'web', 'lan'].includes(id)) {              // through the gap under the top row, so it doesn't run behind the cards
        const low = id === 'web' ? 1 : 0, sx = A.x + 34 + (low ? -16 : 0), gap = code.b + (under - code.b) * (low ? 0.66 : 0.34), turn = B.l - 48;
        d = `M ${n(sx)} ${n(A.b)} C ${n(sx)} ${n(gap)}, ${n(sx)} ${n(gap)}, ${n(sx + 40)} ${n(gap)} L ${n(turn - low * 14)} ${n(gap)} C ${n(B.l - 8)} ${n(gap)}, ${n(turn - low * 14)} ${n(B.y)}, ${n(B.l)} ${n(B.y)}`;
      } else if (B.l >= A.r - 4 && !narrow) { const m = (A.r + B.l) / 2; d = `M ${n(A.r)} ${n(A.y)} C ${n(m)} ${n(A.y)}, ${n(m)} ${n(B.y)}, ${n(B.l)} ${n(B.y)}`; }
      else { const sx = Math.max(A.l + 16, Math.min(A.r - 16, A.x + (B.x - A.x) * 0.25)), m = (A.b + B.t) / 2, side = !narrow && B.t > under + 20; d = side ? `M ${n(B.x < A.x + 60 ? A.l + 14 : A.x)} ${n(A.b)} C ${n(B.x < A.x + 60 ? A.l - 26 : B.l - 16)} ${n(A.b + 60)}, ${n(B.l - 24)} ${n(B.y - 40)}, ${n(B.l)} ${n(B.y)}` : `M ${n(sx)} ${n(A.b)} C ${n(sx)} ${n(m)}, ${n(B.x)} ${n(m)}, ${n(B.x)} ${n(B.t)}`; }
      let l = lines.get(id);
      if (!l) { l = { path: document.createElementNS(NS, 'path') }; svg.prepend(l.path); lines.set(id, l); }
      l.path.setAttribute('d', d); l.len = l.path.getTotalLength(); keep.add(id);
    }
    for (const [id, l] of lines) if (!keep.has(id)) { l.path.remove(); lines.delete(id); }
  }

  // ---- packets. Each travels along one or more lines, forwards or back.
  const css = v => `var(--${v})`;
  function send(legs, colour) {
    legs = legs.filter(([id]) => lines.has(id));
    if (!legs.length || quiet.matches || packets.length > 160) return;
    const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('r', 5); dot.style.fill = css(colour); dot.style.color = css(colour); dot.classList.add('pk'); svg.append(dot);
    packets.push({ dot, legs, at: 0 }); if (!raf) { last = 0; raf = requestAnimationFrame(fly); }
  }
  function fly(now) {
    raf = 0; const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    packets = packets.filter(p => {
      p.at += 330 * dt;
      let l = lines.get(p.legs[0][0]);
      while (l && p.at >= l.len) { p.at -= l.len; p.legs.shift(); if (!p.legs.length) l = null; else l = lines.get(p.legs[0][0]); }
      if (!l) { p.dot.remove(); return false; }
      const q = l.path.getPointAtLength(p.legs[0][1] ? l.len - p.at : p.at); p.dot.setAttribute('cx', q.x); p.dot.setAttribute('cy', q.y); return true;
    });
    if (packets.length && J.view === 'map') raf = requestAnimationFrame(fly); else { packets.forEach(p => p.dot.remove()); packets = []; }
  }
  const appId = name => 'mapp-' + name.toLowerCase().replace(/\W+/g, '-');
  const whereIs = a => (a.to === 'mcp' ? ({ cloud: 'cloud', network: 'lan' }[data.connectors.find(c => c.id === a.server)?.where] || 'local') : a.to);
  // The lines one step uses, going out from Claude Code.
  function legsOf(a, s) {
    const to = whereIs(a), claude = proxyOn() ? [['proxy'], ['claude']] : [['claude']];
    return to === 'you' ? [[appId(s.app), true]] : to === 'claude' || to === 'agent' ? claude : to === 'search' ? [...claude, ['search']] : [[to]];
  }
  const back = legs => legs.slice().reverse().map(([id, r]) => [id, !r]);
  function pulse(a, s, i) {
    const legs = legsOf(a, s), to = whereIs(a);
    if (to === 'you') return send(a.out ? back(legs) : legs, KEY.you);
    const toClaude = ['claude', 'agent', 'search'].includes(to);
    if (i !== 1) send(legs, KEY[toClaude ? 'claude' : to]);
    if (i !== 0) setTimeout(() => J.view === 'map' && send(back(legs), KEY[toClaude ? 'back' : to]), i === 1 ? 0 : 420);
  }

  // ---- the panel: what the clicked box is doing now, and what it did last
  const PAST = { Running: 'Ran', Reading: 'Read', Editing: 'Edited', Writing: 'Wrote', Searching: 'Searched', Finding: 'Found', Loading: 'Loaded', Fetching: 'Fetched' };
  const placeIn = a => { const to = whereIs(a); return to === 'agent' ? 'claude' : to === 'search' ? 'web' : to; };
  const shown = () => data.sessions.filter(s => pinned('app-' + s.app));
  function belongs(id, a, s) {
    const at = placeIn(a), tool = (setup?.tools || []).find(t => 'x-' + t.name.toLowerCase().replace(/\W+/g, '-') === id);
    if (id === 'm-code') return true;
    if (id === 'm-proxy') return ['claude', 'agent', 'search'].includes(a.to);
    if (id.startsWith('mapp-')) return at === 'you' && appId(s.app) === id;
    if (tool) return tool.state === 'in use' && (tool.via === 'hook' ? at === 'shell' : tool.via === 'mcp' && (a.server || '').toLowerCase().includes(tool.name.toLowerCase()));
    return id === 'm-' + at;
  }
  const toStep = (s, a) => goStep(s.id, a);
  function item(s, a, now) {
    const text = now ? a.text : a.text.replace(/^\w+/, w => PAST[w] || w).replace('Subagent working', 'Subagent finished');
    const time = now ? (a.ts ? h('span', { class: 'mfor', 'data-from': a.ts }) : null) : [clock(a.ts), a.ms ? dur(a.ms) : ''].filter(Boolean).join(' · ');
    return h('button', { class: 'mit' + (now ? ' now' : ''), 'data-key': 'step-' + s.id + a.id, title: 'Open this step in the journey', onclick: () => toStep(s, a) },
      h('b', {}, a.bad ? '✕ ' : '', a.asked ? '✋ ' : '', text), a.detail ? h('span', { class: 'mde' }, a.detail) : null, a.cmd ? h('code', {}, a.cmd) : null,
      h('small', {}, s.title || s.folder, ' · ', time, a.tokens ? ` · +${k(a.tokens)} tokens` : ''));
  }
  function show(id) {
    const from = node; node = id === node ? '' : id; side.sig = ''; side.hidden = !node; document.body.classList.toggle('mopen', !!node);
    if (node) side.scrollTop = 0;
    panel(); if (node) tick(); else $(from)?.focus({ preventScroll: true });
  }
  function panel() {
    root.querySelectorAll('.mc').forEach(c => c.classList.toggle('picked', c.id === node));
    if (!node) return;
    const el = $(node); if (!el || el.hidden) return show('');
    side.style.top = $('map').getBoundingClientRect().top + 'px';
    const ss = shown(), all = key => ss.flatMap(s => (s[key] || []).filter(a => belongs(node, a, s)).map(a => ({ s, a })));
    const now = all('active'), busy = new Set(now.map(x => x.a.id)), done = all('log').filter(x => !busy.has(x.a.id)).sort((x, y) => y.a.ts - x.a.ts).slice(0, 20);
    const idle = ss.filter(s => s.state !== 'idle' && (node === 'm-code' || appId(s.app) === node) && !now.some(x => x.s === s));
    const p = proxyOn(), st = setup?.headroom, unused = el.classList.contains('unused'), tags = [...el.querySelectorAll('.mtag')].length && el.id !== 'm-code' ? data.connectors.filter(c => pinned('mcp-' + c.id) && ({ 'm-cloud': ['cloud'], 'm-lan': ['network'], 'm-local': ['local', 'unknown'] }[node] || []).includes(c.where)) : [];
    const sig = JSON.stringify([node, now.map(x => [x.a.id, x.a.text, x.a.detail]), done.map(x => [x.s.title, x.a.id]), idle.map(s => s.doing), node === 'm-proxy' && st, tags.length, !ss.some(s => s.log)]);
    if (sig !== side.sig) {
      side.sig = sig; const top = side.scrollTop, key = side.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      side.replaceChildren(h('div', { class: 'mhead' }, h('h2', {}, [...el.querySelector('.mt').children].map(c => c.textContent).join(' ')), h('button', { 'data-key': 'mclose', onclick: () => show('') }, '✕ Close')), h('p', { class: 'jm' }, el.querySelector('.mw')?.textContent || ''),
        h('h3', {}, 'Right now'), ...idle.map(s => h('button', { class: 'mit now', 'data-key': 'now-' + s.id, title: 'Open this session’s journey', onclick: () => toStep(s, { sub: true }) }, h('b', {}, s.doing || 'Working'), h('small', {}, s.title || s.folder))), ...now.map(x => item(x.s, x.a, true)),
        now.length || idle.length ? '' : h('p', { class: 'soft' }, unused ? 'It isn’t in use, so nothing goes through it.' : node.startsWith('mapp-') ? 'Waiting for you.' : 'Nothing right now.'),
        node === 'm-proxy' && st ? h('p', { class: 'jm' }, `${p.name} since it started: ${nf(st.requests)} requests, ${nf(st.removed)} tokens removed, about ${fmt((st.saved || 0) * M.rates[M.cur], 2)} saved.`) : '',
        unused ? '' : h('h3', {}, node === 'm-proxy' ? 'Last requests from your sessions' : 'Last steps'), ...done.map(x => item(x.s, x.a)), done.length || unused ? '' : h('p', { class: 'soft' }, ss.some(s => s.log) ? 'Nothing yet in your open sessions.' : 'Loading…'),
        tags.length ? h('h3', {}, 'Connected here') : '', ...tags.map(c => h('p', { class: 'mcon' }, c.name.replace(/^plugin_[^_]+_/, ''), h('small', {}, c.host || c.source || ''))));
      side.scrollTop = top; (key ? side.querySelector(`[data-key="${CSS.escape(key)}"]`) : null)?.focus({ preventScroll: true });
    }
    side.querySelectorAll('.mfor').forEach(e => { e.textContent = 'for ' + dur(Math.max(0, Date.now() - e.dataset.from)); });
  }

  function paint() {
    if (!data || !root || held || J.view !== 'map') return;
    const { sessions } = data, apps = new Map(), busy = {}, say = {};
    for (const s of sessions) { if (!pinned('app-' + s.app)) continue; if (!apps.has(s.app)) apps.set(s.app, []); apps.get(s.app).push(s); }
    const focus = document.activeElement?.dataset?.key, order = { asking: 0, working: 1, idle: 2 };
    $('m-apps').replaceChildren(...(apps.size ? [...apps].map(([app, list]) => h('div', { class: 'mc mapp' + (list.some(s => s.state !== 'idle') ? ' on' : ''), id: appId(app) },
      h('div', { class: 'mt', role: 'button', tabindex: '0', 'data-key': 'app-' + app, title: 'See what it’s doing' }, h('span', { 'aria-hidden': 'true' }, '💬'), h('b', {}, app)), h('small', { class: 'mw' }, [...new Set(list.map(s => s.shell).filter(Boolean))].join(', ') || 'Where you type'),
      list.sort((a, b) => order[a.state] - order[b.state]).slice(0, 7).map(s => h('button', { class: 'mrow ' + s.state, 'data-key': 'map-' + s.id, title: 'Open this session’s journey', onclick: () => { setFollow(false); S.replay = false; setView('journey'); open(s.id); } }, h('span', { class: 'dot' + (s.state === 'working' ? ' on' : '') }), h('span', {}, h('b', {}, s.title || s.folder || 'New session'), h('small', {}, `${s.folder} · ${s.state === 'asking' ? '✋ needs your permission' : s.state === 'working' ? s.doing : 'idle'}`)))),
      list.length > 7 ? h('small', { class: 'mw' }, `+${list.length - 7} more`) : null)) : [h('div', { class: 'mc mapp', id: 'mapp-none' }, h('b', {}, sessions.length ? 'Not shown' : 'No open sessions'), h('small', { class: 'mw' }, sessions.length ? 'Add your apps back in the setup check' : 'Start Claude Code and it will appear here'))]));
    const servers = new Set();
    for (const s of sessions) for (const [set, on] of [[s.recent, false], [s.active, true]]) for (const a of set) {
      const to = whereIs(a); if (a.server) servers.add(a.server);
      for (const [id] of legsOf(a, s)) busy[id] = true;
      if (to === 'you') continue;
      const t = to === 'agent' ? 'claude' : to === 'search' ? 'web' : to; if (on || !say[t]?.on) say[t] = { on, text: a.text };
    }
    const working = sessions.filter(s => s.state !== 'idle').length;
    cards.code.sub.textContent = setup?.running.find(r => r.version)?.version ? 'Version ' + setup.running.find(r => r.version).version : 'Runs the work';
    cards.code.say.textContent = working ? `${plural(working, 'session')} working` : sessions.length ? 'Waiting for you' : '';
    const p = proxyOn(), st = setup?.headroom;
    cards.proxy.el.hidden = !p;
    if (p) {
      cards.proxy.name.textContent = p.name; cards.proxy.sub.textContent = `${p.kind[0].toUpperCase() + p.kind.slice(1)} · ${p.host}`; 
      cards.proxy.more.replaceChildren(...(p.up === false ? [h('span', { class: 'bad' }, '✕ Not healthy')] : []), ...(st ? [h('span', {}, h('b', { class: 'num' }, k(st.removed)), ' tokens removed'), h('span', {}, h('b', { class: 'num' }, fmt((st.saved || 0) * M.rates[M.cur], 2)), ' saved')] : []));
      cards.proxy.say.textContent = busy.proxy ? 'Passing traffic through' : '';
      const home = root.querySelector({ local: '.pc', network: '.lan', cloud: '.net' }[p.where]);
      if (cards.proxy.el.parentNode !== home) (p.where === 'local' ? cards.code.el : home.querySelector('h2')).after(cards.proxy.el);
    }
    root.classList.toggle('far', p?.where === 'cloud');
    // Tools that don't carry your requests: a hook filter, or something installed but not in use.
    const others = (setup?.tools || []).filter(t => pinned(t.id) && t.via !== 'traffic');
    $('m-extra').replaceChildren(...others.map(t => h('div', { class: 'mc m-other' + (t.via === 'hook' && busy.shell ? ' on' : '') + (t.state === 'in use' ? '' : ' unused'), id: 'x-' + t.name.toLowerCase().replace(/\W+/g, '-'), 'data-from': t.state !== 'in use' ? null : t.via === 'hook' ? 'm-shell' : 'm-code', title: t.how, role: 'button', tabindex: '0', 'data-key': 'x-' + t.name }, h('div', { class: 'mt' }, h('span', { 'aria-hidden': 'true' }, '🧩'), h('b', {}, t.name)), h('small', { class: 'mw' }, t.kind[0].toUpperCase() + t.kind.slice(1)), h('small', { class: 'mw' }, { 'in use': '✓ In use', running: 'Running, not in use', installed: 'Installed, not in use' }[t.state]))));
    if (focus && document.activeElement?.dataset?.key !== focus) root.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    if (setup) { cards.claude.sub.textContent = `${setup.provider.name} · ${setup.provider.host}`; cards.hooks.sub.textContent = setup.hooks ? plural(setup.hooks, 'hook') + ' of yours' : 'None of your own'; }
    for (const [id, want] of [['cloud', ['cloud']], ['lan', ['network']], ['local', ['local', 'unknown']]]) {
      const l = data.connectors.filter(c => want.includes(c.where) && pinned('mcp-' + c.id)), names = l.map(c => ({ on: servers.has(c.id), name: c.name.replace(/^plugin_[^_]+_/, '').replace(/[-_]/g, ' ') })).sort((a, b) => b.on - a.on);
      cards[id].more.replaceChildren(...names.slice(0, 5).map(x => h('span', { class: 'mtag' + (x.on ? ' on' : '') }, x.name)), names.length > 5 ? h('span', { class: 'mtag' }, `+${names.length - 5}`) : '', names.length ? '' : h('span', { class: 'soft' }, 'None connected'));
      cards[id].el.title = l.map(c => c.name + (c.host ? ' · ' + c.host : c.where === 'unknown' ? ' · location unknown' : '')).join('\n');
    }
    cards.lan.el.hidden = !data.connectors.some(c => c.where === 'network' && pinned('mcp-' + c.id));
    root.querySelector('.lan').hidden = cards.lan.el.hidden && p?.where !== 'network'; root.classList.toggle('three', !root.querySelector('.lan').hidden);
    for (const id of ['hooks', 'files', 'shell', 'local', 'lan', 'cloud', 'web', 'claude']) { cards[id].say.textContent = say[id]?.text || ''; cards[id].el.classList.toggle('on', !!say[id]); }
    cards.code.el.classList.toggle('on', !!working); cards.proxy.el.classList.toggle('on', !!busy.proxy);
    $('mnote').textContent = sessions.some(s => s.state === 'asking') ? '✋ A session needs your permission' : working ? '' : 'Nothing is running right now. Lines light up when Claude Code is working.';
    $('now').replaceChildren(h('span', { class: 'dot' + (working ? ' on' : '') }), working ? `${plural(working, 'session')} working` : 'All quiet');
    panel(); route();
    for (const [id, l] of lines) l.path.classList.toggle('on', !!busy[id]);
  }
  async function tick() {
    clearTimeout(timer);
    if (J.view !== 'map') return;
    if (!document.hidden) {
      try {
        if (Date.now() - setupAt > 15000) { setupAt = Date.now(); await loadRig(); }
        setup = Rig.d;
        data = await get('/api/live' + (node ? '?log=1' : ''));
        if (J.view !== 'map') return;
        paint(); beat++;
        for (const s of data.sessions) {
          s.active.forEach(a => { seen.add(a.id); pulse(a, s, beat % 2); });
          s.recent.forEach((a, i) => { if (!seen.has(a.id)) { seen.add(a.id); if (!first) setTimeout(() => J.view === 'map' && pulse(a, s), i * 90); } });
        }
        first = false; if (seen.size > 4000) seen.clear();
      } catch (e) { $('now').replaceChildren(h('span', { class: 'bad' }, e.message === 'Failed to fetch' ? 'The dashboard server isn’t running' : e.message)); }
    }
    timer = setTimeout(tick, 900);
  }
  return { paint() { if (J.view === 'map' && data) { setup = Rig.d; paint(); } }, show() { build(); first = true; $('badge').textContent = 'Live'; $('badge').className = 'live'; $('sname').textContent = 'All open sessions on this computer'; $('sname').title = ''; tick(); }, state: () => ({ packets: packets.length, lines: [...lines].map(([id, l]) => id + (l.path.classList.contains('on') ? '*' : '')).join(' ') }) };
})();

// The setup panel: what was found on this computer, in plain words.
async function showSetup() {
  const box = $('setup'), body = box.querySelector('.stbody');
  body.replaceChildren(h('p', {}, 'Looking at your setup…'));
  if (!box.open) box.showModal();
  let d, live; try { d = await loadRig(true); live = await get('/api/live').catch(() => null); } catch (e) { return body.replaceChildren(h('p', { class: 'bad' }, e.message)); }
  const add = (id, name) => { const b = h('button', { class: 'pin', onclick: () => { pin(id, !pinned(id)); mark(); } }), mark = () => { const on = pinned(id); b.textContent = on ? '✓ In views' : '+ Add to views'; b.setAttribute('aria-pressed', on); b.title = on ? `Remove ${name} from the views` : `Add ${name} to the views`; }; mark(); return b; };
  const row = (name, about, state, cls = '', id) => h('div', { class: 'set' }, h('span', {}, name, h('div', { class: 'jm' }, about)), h('span', { class: 'st' }, state ? h('b', { class: cls }, state) : '', id ? add(id, name) : '')), apps = [...new Set(d.running.map(r => r.app))].map(a => [a, d.running.filter(r => r.app === a)]), linked = [...new Map([...d.mcp, ...(live?.connectors || [])].map(m => [m.id, m])).values()], none = t => h('p', { class: 'soft' }, t), p = d.proxy, st = d.headroom;
  body.replaceChildren(
    h('p', { class: 'hint' }, 'Everything found is added to the views. Use the buttons to remove something or add it back.'),
    h('h3', {}, 'You: where Claude Code is open'), ...(apps.length ? apps.map(([a, l]) => row(a, `${plural(l.length, 'session')}: ${l.map(r => r.folder).join(', ')}`, '', '', 'app-' + a)) : [none('No open sessions found.')]),
    h('h3', {}, 'How it reaches Claude'), h('p', { class: 'hops' }, ['Claude Code', p && p.name, d.provider.name].filter(Boolean).flatMap((x, i) => [i ? ' → ' : '', h('b', {}, x)])), h('p', { class: 'jm' }, p ? `${p.name} is at ${p.host} (${PLACE[p.where].toLowerCase()}), set in ${p.from}.${p.up === false ? ' It says it isn’t healthy.' : ''}` : 'Directly, with nothing in between.', d.network ? ` Your network also uses a proxy at ${d.network}.` : ''),
    h('h3', {}, 'Compression, proxies and routers'), ...(d.tools.length ? d.tools.map(t => row(t.name, `${t.about}. ${t.how}. Hosted on: ${PLACE[t.where].toLowerCase()}.`, { 'in use': 'In use', running: 'Running', installed: 'Installed' }[t.state], t.state === 'in use' ? 'good' : '', t.id)) : [none('None found. Requests are sent as Claude Code writes them.')]),
    st ? h('p', { class: 'jm' }, `Headroom’s own figures since it started: ${nf(st.requests)} requests, ${nf(st.removed)} tokens removed (${(100 * st.removed / (st.before || 1)).toFixed(1)}%), about ${fmt((st.saved || 0) * M.rates[M.cur], 2)} saved. Mode: ${st.mode}.`) : '',
    h('h3', {}, 'Connected tools (MCP)'), ...(linked.length ? linked.map(m => row(m.name.replace(/^plugin_[^_]+_/, ''), [PLACE[m.where], m.host, m.source].filter(Boolean).join(' · '), '', '', 'mcp-' + m.id)) : [none('None found.')]),
    h('h3', {}, 'This dashboard'), row('Live hooks', d.dashboard.hooks ? 'Exact timings and permission waits' : 'To add them, run: node install-hooks.js', d.dashboard.hooks ? '✓ On' : 'Off', d.dashboard.hooks ? 'good' : ''),
    row('Plan limits', d.dashboard.usage ? 'From Claude Code’s status line' : d.dashboard.statusLine ? 'You already have a status line, so this can’t be added' : (d.dashboard.plugin ? 'To add them, type /dashboard limits in Claude Code' : 'To add them, run: node install-hooks.js --usage'), d.dashboard.usage ? '✓ On' : 'Off', d.dashboard.usage ? 'good' : ''),
    h('p', { class: 'jm' }, `${d.os} · Node ${d.node.replace('v', '')}. This check reads names, addresses and states only, never keys. It contacts only programs on this computer, and a proxy on your own network if your settings use one.`));
}
$('setupb').onclick = () => { $('settings').close(); showSetup(); };
$('setupx').onclick = () => $('setup').close();
$('setup').onclick = e => { if (e.target === $('setup')) $('setup').close(); };
