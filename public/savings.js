'use strict';
// The savings page: where tokens and money could be saved, the evidence, and what to do about it.
const SAVE = {
  long: ['📏', 'Long conversations', 'The whole conversation is sent with every request, so the longer it gets, the more each step costs. These went past 150k tokens.', ['Use /clear when you start something unrelated.', 'Use /compact at a natural stopping point, instead of waiting for it to happen by itself.'], 'if they had stayed near 100k tokens. It doesn’t count the cost of writing a summary.'],
  agents: ['🤖', 'Subagents on an expensive model', 'These subagents ran on Opus or Fable. A subagent has its own conversation, so it can use a different model from yours.', ['For simple jobs like searching or paperwork, set model: sonnet in the agent’s file, or ask Claude to use Sonnet for it.', 'Keep the stronger model for hard work. This page can’t tell whether Sonnet would have done as well.'], 'at Sonnet prices for the same tokens.'],
  output: ['⌨️', 'Long command output', 'What a command prints stays in the conversation and is read again with every later request.', ['Ask Claude to show only failures or the last lines, for example in your CLAUDE.md.', 'Have a subagent do noisy work, so only its answer comes back.'], 'if each had been 2,000 tokens or less.'],
  files: ['📄', 'Large files read in full', 'A file Claude reads stays in the conversation and is read again with every later request.', ['Name the function or section you mean, so Claude can read just that part.', 'Split very large files.'], 'if each read had been 2,000 tokens or less.'],
  results: ['🔗', 'Large results from other tools', 'Web pages, searches, subagents and connected tools can return a lot of text, which then stays in the conversation.', ['Ask for the specific fact you need instead of the whole page or record.'], 'if each had been 2,000 tokens or less.'],
  breaks: ['⏰', 'Coming back after a break', 'Claude’s cache is kept for a limited time, usually an hour for your sessions and 5 minutes for subagents. After that, the whole conversation is saved again at a higher price.', ['If you’re finished with a topic, use /clear when you come back.', 'If you’re taking a long break in a big conversation, use /compact before you go.'], 'if the cache had still been there.'],
  lost: ['♻️', 'Cache lost while working', 'Something near the start of the conversation changed, so everything after it had to be saved again.', ['Avoid changing model or connected tools in the middle of a long session.'], 'if the cache had been kept.'],
  tools: ['🔌', 'Connected tools you didn’t use', 'The instructions for these tools were sent with every request, in conversations that never used them.', ['Turn off the ones you don’t need with /mcp, or in your Claude account’s connectors.'], 'without them in those conversations.'],
  plugins: ['🧩', 'Plugins you didn’t use', 'Each plugin adds its skills and subagents to a list sent with every request. You used nothing from these in this period.', ['Turn off the ones you don’t need with /plugin.'], 'without them in the list.'],
  guide: ['📚', 'Long instruction files', 'CLAUDE.md files and rules are included in every conversation.', ['Keep them short, and move rarely needed parts into a skill, which loads only when used.'], 'if they came to 2,000 tokens or less.'],
  repeat: ['🔁', 'Reading the same thing again', 'Claude read the same part of a file again, although it hadn’t edited it and the earlier copy was still in the conversation.', ['Usually small. Shorter conversations help.'], 'without the repeats.'],
};
let saveDays = 30, saveAsk = 0;
async function showSavings() {
  const box = $('savings'), mine = ++saveAsk;
  const top = () => h('div', { class: 'sthead' }, h('h2', {}, '💡 Savings'), h('div', { class: 'jl' }, h('span', { class: 'seg' }, ...[7, 30].map(d => h('button', { 'aria-pressed': String(d === saveDays), onclick: () => { saveDays = d; showSavings(); } }, `${d} days`))), h('button', { onclick: () => box.close() }, '✕ Close')));
  box.replaceChildren(top(), h('p', { class: 'stbody', role: 'status' }, 'Looking through your sessions. This can take a few seconds…')); if (!box.open) box.showModal();
  let d; try { d = await get('/api/savings?days=' + saveDays); } catch (e) { if (mine === saveAsk) box.replaceChildren(top(), h('p', { class: 'stbody bad' }, e.message)); return; }
  if (mine !== saveAsk) return;
  const list = d.findings.filter(f => SAVE[f.kind]), most = list[0]?.saving || 1, share = v => { const p = 100 * v / (d.cost || 1); return p < 1 ? 'under 1%' : Math.round(p) + '%'; };
  const item = (f, i) => {
    const go = i.session && i.step, small = [i.title, i.tokens ? k(i.tokens) + ' tokens' : '', i.times ? `in ${plural(i.times, f.kind === 'tools' ? 'conversation' : 'list')}` : ''].filter(Boolean).join(' · ');
    return h(go ? 'button' : 'div', { class: 'svi', title: go ? 'Open this step in the journey' : null, onclick: go ? () => { box.close(); goStep(i.session, i); } : null }, h('span', {}, h('b', {}, i.label), small ? h('small', {}, small) : null), h('span', { class: 'num' }, '~' + money(i.saving)));
  };
  box.replaceChildren(top(), h('div', { class: 'stbody' },
    h('div', { class: 'tiles' }, tile(money(d.cost), `${M.mode === 'plan' ? 'share of subscription' : 'at API prices'}, last ${d.days} days`, `${nf(d.requests)} requests in ${plural(d.sessions, 'session')}, subagents included`), tile(share(d.write), 'went on saving new text', money(d.write)), tile(share(d.read), 'went on reading it again', money(d.read)), tile(share(d.output), 'went on what Claude wrote', money(d.output))),
    h('p', { class: 'hint' }, 'Biggest first. These are estimates and they overlap, so don’t add them together.', M.mode === 'plan' ? '' : ' With a subscription, savings make your limits last longer instead of lowering your bill.'),
    ...list.map((f, n) => { const [ico, name, why, how, basis] = SAVE[f.kind], bar = h('i'); bar.style.width = 100 * f.saving / most + '%';
      return h('details', { class: 'sv', ...(n ? {} : { open: '' }) }, h('summary', {}, h('span', { 'aria-hidden': 'true' }, ico), h('b', {}, name), h('span', { class: 'meterbar', 'aria-hidden': 'true' }, bar), h('span', { class: 'num' }, 'up to ', h('b', {}, money(f.saving))), h('span', { class: 'soft' }, share(f.saving))),
        h('div', { class: 'svb' }, h('p', {}, why), h('h3', {}, 'What to do'), h('ul', {}, ...how.map(x => h('li', {}, x))), h('h3', {}, f.count > f.items.length ? `Biggest ${f.items.length} of ${nf(f.count)}` : 'What was found'), ...f.items.map(i => item(f, i)), h('p', { class: 'jm' }, `The saving is what you’d have avoided ${basis}`))); }),
    list.length ? '' : h('p', {}, d.requests ? 'Nothing stands out in this period.' : 'No requests in this period.'),
    h('p', { class: 'jm' }, 'Worked out on this computer with fixed rules, so it uses no tokens. It can see what something cost, but not whether it was worth it.')));
}
$('savingsb').onclick = showSavings;
$('savings').onclick = e => { if (e.target === $('savings')) $('savings').close(); };
