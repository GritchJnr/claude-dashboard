'use strict';
// The chat panel: talk to Claude Code from the page, and watch the same prompt travel through the journey.
const Chat = { id: '', session: '', es: null, busy: false, last: 0, live: null, info: null };
const chatPost = async (what, o) => { const r = await fetch('/api/chat/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) }), j = await r.json(); if (!r.ok) throw Error(j.error); return j; };
// Text with ``` blocks shown as code. Everything is added as plain text.
const prose = text => text.split(/```/).map((p, i) => (i % 2 ? h('pre', {}, p.replace(/^[\w-]*\n/, '')) : p.trim() ? h('div', { class: 'cht' }, p.trim()) : null)).filter(Boolean);
function chatAdd(el) { const box = $('chlog'), low = box.scrollHeight - box.scrollTop - box.clientHeight < 80; $('chempty')?.remove(); box.append(el); if (low) box.scrollTop = box.scrollHeight; return el; }
function chatBusy(on) { Chat.busy = on; $('chstop').hidden = !on; $('chsend').disabled = on; $('chwait').hidden = !on; }

async function chatInfo() {
  let d; try { d = await get('/api/chat/info?session=' + encodeURIComponent(S.session || '')); } catch (e) { $('chnote').textContent = e.message; $('chsend').disabled = true; return; }
  Chat.info = d; const w = $('chwhere'), was = w.value, s = d.session;
  w.replaceChildren(...(s ? [h('option', { value: 'session' }, `Continue: ${s.title || 'this session'}`)] : []), ...d.folders.map(f => h('option', { value: f.path }, `New chat in ${f.name}`)));
  if ([...w.options].some(o => o.value === was)) w.value = was; else if (d.folders[0]) w.value = (d.folders.find(f => f.path === s?.cwd) || d.folders[0]).path;
  $('chsend').disabled = Chat.busy || !d.ready; chatNote();
}
function chatNote() {
  const s = Chat.info?.session, n = $('chnote'); $('chnew').hidden = !Chat.id; $('chopts').hidden = !!Chat.id;
  if (Chat.id) return n.replaceChildren('');
  if (Chat.info && !Chat.info.ready) return n.replaceChildren(Chat.info.why);
  if ($('chwhere').value !== 'session' || !s) return n.replaceChildren('Uses your Claude plan or API credit, like any Claude Code session.');
  n.replaceChildren(s.open ? 'This session is open in a terminal, so you’ll continue in a copy of it. ' : '', s.tokens ? `It holds ${k(s.tokens)} tokens. ` : '', s.expired && s.cost ? `Its cache has probably expired, so the first message costs about ${money(s.cost)} extra. A new chat is cheaper.` : '');
}
function chatAsk(e) {
  const done = (allow, more = {}) => chatPost('answer', { chat: Chat.id, id: e.id, allow, ...more }).catch(x => { card.append(h('p', { class: 'bad' }, x.message)); });
  let card;
  if (e.questions) {
    const pick = e.questions.map(q => ({ q, got: new Set(), own: h('input', { type: 'text', placeholder: 'Or type your own answer', 'aria-label': 'Your own answer to: ' + q.question }) }));
    card = h('form', { class: 'chask', onsubmit: v => { v.preventDefault(); const answers = {}; for (const p of pick) { const a = [...p.got, p.own.value.trim()].filter(Boolean); if (!a.length) return p.own.focus(); answers[p.q.question] = (p.q.multiSelect ? a : a.slice(-1)).join(', '); } done(true, { answers }); } },
      ...pick.map(p => h('fieldset', {}, h('legend', {}, p.q.question), ...(p.q.options || []).map(o => { const b = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { const on = p.got.has(o.label); if (!p.q.multiSelect) { p.got.clear(); b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', 'false')); } on ? p.got.delete(o.label) : p.got.add(o.label); b.setAttribute('aria-pressed', String(!on)); } }, h('b', {}, o.label), o.description && o.description !== o.label ? h('small', {}, o.description) : null); return b; }), p.own)),
      h('div', { class: 'chbtns' }, h('button', { class: 'yes' }, 'Answer'), h('button', { type: 'button', onclick: () => done(false) }, 'Skip')));
  } else {
    card = h('div', { class: 'chask', role: 'group', 'aria-label': 'Permission needed' }, h('b', {}, e.tool === 'ExitPlanMode' ? 'Claude’s plan. Go ahead?' : `✋ Allow ${toolName(e.tool)}?`), e.detail ? h('pre', {}, e.detail) : null, e.rest ? h('pre', { 'aria-label': 'Other details' }, e.rest) : null,
      e.old ? h('details', {}, h('summary', {}, 'What it replaces'), h('pre', {}, e.old)) : null, e.text ? h('details', e.tool === 'ExitPlanMode' ? { open: '' } : {}, h('summary', {}, e.tool === 'ExitPlanMode' ? 'The plan' : 'What it writes'), h('pre', {}, e.text)) : null,
      h('div', { class: 'chbtns' }, h('button', { class: 'yes', onclick: () => done(true) }, 'Allow once'), h('button', { onclick: () => done(false) }, 'Don’t allow')));
  }
  card.dataset.ask = e.id; chatAdd(card); card.scrollIntoView({ block: 'nearest' });
}
async function chatWatch(session) {
  // The session's log appears a moment after it starts.
  for (let i = 0; i < 20 && Chat.id; i++) { try { await get('/api/view?turn=0&session=' + encodeURIComponent(session)); break; } catch { await new Promise(r => setTimeout(r, 500)); } }
  if (!Chat.id || $('chat').hidden) return; S.pin = session; setFollow(true); if (S.session !== session) await open(session);
}
function chatEvent(e) {
  if (e.n && e.n <= Chat.last) return; Chat.last = e.n || Chat.last;
  if (e.t === 'user') { chatBusy(true); return chatAdd(h('div', { class: 'chme' }, e.text)); }
  if (e.t === 'start') { Chat.session = e.session; loadRig().catch(() => {}); chatAdd(h('p', { class: 'jm' }, `Connected · ${e.model}`)); return chatWatch(e.session); }
  if (e.t === 'delta') { Chat.live ??= chatAdd(h('div', { class: 'chai' }, h('div', { class: 'cht' }))); Chat.live.firstChild.textContent += e.text; const b = $('chlog'); if (b.scrollHeight - b.scrollTop - b.clientHeight < 160) b.scrollTop = b.scrollHeight; return; }
  if (e.t === 'text') { const el = Chat.live || chatAdd(h('div', { class: 'chai' })); el.replaceChildren(...prose(e.text)); Chat.live = null; return; }
  if (e.t === 'tool') return chatAdd(h('div', { class: 'chtool', 'data-tool': e.id }, '🔧 ', h('b', {}, toolName(e.tool)), ' ', e.detail));
  if (e.t === 'result') { const el = document.querySelector(`[data-tool="${CSS.escape(e.id)}"]`); if (el) el.prepend(e.bad ? '✕ ' : '✓ '); return; }
  if (e.t === 'ask') return chatAsk(e);
  if (e.t === 'answered') { const c = document.querySelector(`[data-ask="${CSS.escape(e.id)}"]`); if (c) { c.querySelectorAll('button, input').forEach(b => { b.disabled = true; }); c.querySelector('.chbtns')?.replaceChildren(h('b', {}, e.allow ? '✓ Sent' : '✕ Not allowed')); } return; }
  if (e.t === 'done') { Chat.live = null; chatBusy(false); if (e.problem) chatAdd(h('p', { class: 'bad' }, e.problem)); chatAdd(h('p', { class: 'jm' }, `${e.stopped ? 'Stopped · ' : ''}${dur(e.ms)}${e.cost ? ' · ' + money(e.cost) : ''}`)); $('chtext').focus({ preventScroll: true }); return; }
  if (e.t === 'end') { Chat.live = null; chatBusy(false); Chat.es?.close(); Chat.gone = true; loadRig().catch(() => {}); if (e.text) chatAdd(h('p', { class: e.bad ? 'bad' : 'jm' }, e.text)); }
}
function chatListen(id) {
  sessionStorage.setItem('chat', id);
  Chat.es?.close(); Chat.es = new EventSource('/api/chat/stream?chat=' + id);
  Chat.es.onmessage = m => chatEvent(JSON.parse(m.data));
  Chat.es.addEventListener('gone', () => { Chat.es.close(); Chat.gone = true; chatBusy(false); chatAdd(h('p', { class: 'jm' }, 'This chat has closed. Send a message to carry on.')); });
}
async function chatSend() {
  const box = $('chtext'), text = box.value.trim(); if (!text || Chat.busy || $('chsend').disabled) return;
  chatBusy(true);
  try {
    if (!Chat.id || Chat.gone) {
      const where = $('chwhere').value, on = Chat.gone && Chat.session ? { session: Chat.session } : where === 'session' ? { session: Chat.info.session.id } : { folder: where };
      const r = await chatPost('start', { ...on, text, model: $('chmodel').value, mode: $('chmode').value });
      Object.assign(Chat, { id: r.chat, gone: false, last: 0, live: null }); chatListen(r.chat);
    } else await chatPost('send', { chat: Chat.id, text });
    box.value = '';
  } catch (e) { chatBusy(false); chatAdd(h('p', { class: 'bad' }, e.message)); }
  chatNote();
}
function chatNew() {
  if (Chat.id && !Chat.gone) chatPost('close', { chat: Chat.id }).catch(() => {});
  Chat.es?.close(); sessionStorage.removeItem('chat'); Object.assign(Chat, { id: '', session: '', es: null, gone: false, last: 0, live: null }); S.pin = '';
  $('chlog').replaceChildren(h('p', { id: 'chempty', class: 'soft' }, 'Ask Claude something and watch it travel through the journey.')); chatBusy(false); chatInfo();
}
function chatShow(on) {
  $('chat').hidden = !on; document.body.classList.toggle('chatting', on); $('chatb').setAttribute('aria-pressed', String(on));
  if (on) { $('chat').style.top = document.querySelector('main').getBoundingClientRect().top + 'px'; if (!Chat.id) chatInfo(); else if (Chat.session) S.pin = Chat.session; $('chtext').focus(); } else { S.pin = ''; $('chatb').focus(); }
  dispatchEvent(new Event('resize'));
}
// A reload picks the running chat back up, along with anything it is waiting to be asked.
if (sessionStorage.getItem('chat')) { Chat.id = sessionStorage.getItem('chat'); chatShow(true); chatNote(); chatListen(Chat.id); }
$('chatb').onclick = () => chatShow($('chat').hidden); $('chx').onclick = () => chatShow(false); $('chnew').onclick = chatNew; $('chsend').onclick = chatSend; $('chwhere').onchange = chatNote;
$('chstop').onclick = () => chatPost('stop', { chat: Chat.id }).catch(e => chatAdd(h('p', { class: 'bad' }, e.message)));
$('chtext').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); chatSend(); } };
const chatFit = new ResizeObserver(() => { if (!$('chat').hidden) $('chat').style.top = document.querySelector('main').getBoundingClientRect().top + 'px'; }); for (const el of [document.body, document.querySelector('main')]) chatFit.observe(el);
