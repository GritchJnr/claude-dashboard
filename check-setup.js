// node check-setup.js    shows how Claude Code is set up on this computer. Changes nothing.
const { detect } = require('./lib/detect');
detect().then(d => {
  const say = (h, l) => console.log(`\n${h}\n` + (l.length ? l.map(x => '  ' + x).join('\n') : '  None found'));
  say('Where Claude Code is open', d.running.map(r => `${r.app}${r.shell ? ' (' + r.shell + ')' : ''}: ${r.folder}, ${r.status || 'open'}`));
  say('How it reaches Claude', [`Claude Code > ${d.proxy ? `${d.proxy.name}${d.proxy.version ? ' ' + d.proxy.version : ''} at ${d.proxy.host} (${{ local: 'this computer', network: 'your network', cloud: 'internet' }[d.proxy.where]}) > ` : ''}${d.provider.name} (${d.provider.host})`]);
  say('Compression, proxies and routers', d.tools.map(t => `${t.name}, ${t.kind}: ${t.state}. ${t.how}`));
  say('Connected tools (MCP)', [...d.mcp.values()].map(m => `${m.name}: ${{ local: 'this computer', network: `your network (${m.host})`, cloud: m.host, unknown: 'location unknown' }[m.where]}`));
  say('This dashboard', [`Live hooks: ${d.dashboard.hooks ? 'installed' : 'not installed. To add them: node install-hooks.js'}`, `Plan limits: ${d.dashboard.usage ? 'connected' : d.dashboard.statusLine ? 'not connected, because you already have a status line' : 'not connected. To add them: node install-hooks.js --usage'}`]);
});
