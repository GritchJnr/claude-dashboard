// Opens a file from the journey, or shows it in its folder.
// Text opens in an editor and pictures and documents in their usual app. Nothing is ever run:
// double-clicking a script in Windows would start it, so anything else is only shown in its folder.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const { isNetwork } = require('./setup');
const VIEW = /\.(png|jpe?g|gif|webp|bmp|pdf|docx|xlsx|pptx)$/i;
const WIN = process.platform === 'win32';

// A logged path as a real one on this computer, or null. Patterns and network paths are never touched.
function locate(cwd, p) {
  if (typeof p !== 'string' || !p || /[*?"<>|\0]/.test(p) || isNetwork(p)) return null;
  const home = p.replace(/^~(?=[\\/]|$)/, () => os.homedir()), full = WIN ? home.replace(/^\/([a-z])\//i, '$1:/') : home;
  if (!cwd && !path.isAbsolute(full)) return null;
  const file = path.resolve(cwd || '.', full);
  return isNetwork(file) ? null : file;
}
const seen = new Map();                       // checking the disk for every path on every refresh would be slow
function kindOf(cwd, p) {
  const file = locate(cwd, p), old = file && seen.get(file);
  if (!file) return null;
  if (old && Date.now() - old.at < 5000) return old.kind;
  let kind = null;
  try { const s = fs.statSync(file); kind = s.isDirectory() ? 'folder' : s.isFile() ? 'file' : null; } catch { /* gone, or never existed */ }
  if (seen.size > 5000) seen.clear();
  seen.set(file, { at: Date.now(), kind });
  return kind;
}
function isText(file) {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(8192); return !b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).includes(0); } finally { fs.closeSync(fd); }
}
const CODE = [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'), path.join(process.env.ProgramFiles || '', 'Microsoft VS Code', 'Code.exe')];
// What would be started, and what to tell the person.
function plan(file, how) {
  const dir = fs.statSync(file).isDirectory(), name = path.basename(file);
  if (!WIN) return { cmd: process.platform === 'darwin' ? 'open' : 'xdg-open', args: [dir ? file : path.dirname(file)], said: 'Opened the folder' };
  const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  if (dir) return { cmd: explorer, args: [`"${file}"`], raw: true, said: `Opened the folder ${name}` };
  const show = said => ({ cmd: explorer, args: [`/select,"${file}"`], raw: true, said });
  if (how === 'folder') return show(`Showing ${name} in its folder`);
  if (VIEW.test(file)) return { cmd: explorer, args: [`"${file}"`], raw: true, said: `Opened ${name}` };
  if (!isText(file)) return show(`${name} could be a program, so it’s shown in its folder instead`);
  const code = CODE.find(f => fs.existsSync(f));
  return code ? { cmd: code, args: [file], said: `Opened ${name} in VS Code` } : { cmd: path.join(process.env.SystemRoot || 'C:\\Windows', 'notepad.exe'), args: [file], said: `Opened ${name} in Notepad` };
}
function start(p) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((ok, no) => {
    const c = spawn(p.cmd, p.args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: !!p.raw, env });
    c.on('error', no); c.on('spawn', () => { c.unref(); ok(p.said); });
  });
}
module.exports = { locate, kindOf, plan, start };
