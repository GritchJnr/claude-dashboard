// Claude Code status line: shows your plan's usage, and saves it for the dashboard in data/limits.json.
// Claude Code passes these figures to status line scripts only. Uses no tokens.
const fs = require('fs'), path = require('path');
try {
  const r = JSON.parse(fs.readFileSync(0, 'utf8')).rate_limits || {}, out = { at: Date.now() };
  for (const k of ['five_hour', 'seven_day']) if (typeof r[k]?.used_percentage === 'number') out[k] = { used: r[k].used_percentage, resets: Number(r[k].resets_at) * 1000 || null };
  if (out.five_hour || out.seven_day) {
    // The plugin keeps a copy of this file with its data, and that copy saves beside itself.
    const dir = process.env.LIFECYCLE_DATA || (path.basename(__dirname) === 'hooks' ? path.join(__dirname, '..', 'data') : __dirname), tmp = path.join(dir, `limits.${process.pid}.tmp`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(out)); fs.renameSync(tmp, path.join(dir, 'limits.json'));
    console.log([out.five_hour && `5-hour ${Math.round(out.five_hour.used)}%`, out.seven_day && `week ${Math.round(out.seven_day.used)}%`].filter(Boolean).join(' · '));
  }
} catch { /* show nothing rather than an error */ }
