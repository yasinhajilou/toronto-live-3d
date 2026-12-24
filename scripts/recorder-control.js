// npm run recorder -- start | stop | pause | resume | status | learn
// start: runs in the background now and at every login. stop: ends it and removes it from login. Recordings are kept.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const LABEL = 'toronto-live.recorder', PLIST = `${homedir()}/Library/LaunchAgents/${LABEL}.plist`, URL_ = `http://localhost:${process.env.RECORDER_PORT || 5181}`, root = resolve(import.meta.dirname, '..'), cmd = process.argv[2] || 'status', domain = `gui/${process.getuid()}`;
const launchctl = (...a) => { try { execFileSync('/bin/launchctl', a, { stdio: 'pipe' }); return true; } catch { return false; } };
const loaded = () => launchctl('print', `${domain}/${LABEL}`), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (path, post) => { try { return await (await fetch(`${URL_}/${path}`, post ? { method: 'POST', headers: { 'x-recorder': '1' } } : {})).json(); } catch { return null; } };
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

if (cmd === 'start') {
  mkdirSync(`${homedir()}/Library/LaunchAgents`, { recursive: true }); mkdirSync(`${root}/data`, { recursive: true });
  const node = existsSync('/opt/homebrew/opt/node@22/bin/node') ? '/opt/homebrew/opt/node@22/bin/node' : process.execPath; // a path that survives Homebrew updates
  writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>scripts/recorder.js</string></array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>20</integer>
  <key>StandardOutPath</key><string>${xml(root)}/data/recorder.log</string><key>StandardErrorPath</key><string>${xml(root)}/data/recorder.log</string>
</dict></plist>
`);
  if (!loaded()) for (let i = 0; i < 5 && !launchctl('bootstrap', domain, PLIST); i++) await wait(1000);
  let s = null; for (let i = 0; i < 20 && !s; i++) { await wait(500); s = await call('status'); } console.log(s ? `Running in the background${s.state === 'paused' ? ' (paused)' : ''}. ${URL_}` : 'It did not start. See data/recorder.log.'); if (!s) process.exitCode = 1;
} else if (cmd === 'stop') { launchctl('bootout', `${domain}/${LABEL}`); rmSync(PLIST, { force: true }); console.log('Stopped, and removed from login. Your recordings are kept.');
} else if (['pause', 'resume', 'learn', 'status'].includes(cmd)) {
  const s = await call(cmd, cmd !== 'status'); const last = s?.progress.at(-1);
  console.log(!s ? 'Not running. Start it with: npm run recorder -- start' : [`${{ recording: 'Recording', paused: 'Paused', problem: 'Problem' }[s.state]}${s.state === 'problem' ? `: ${s.problem}` : ''}`, `${s.hours} hourly files, ${(s.bytes / 1e6).toFixed(0)} MB`, s.learning ? 'learning now' : last ? `typical error ${last.inUse} m (${last.withoutLearning} m without learning)` : 'no nightly learning yet', URL_].join(' | '));
} else { console.log('Use: npm run recorder -- start | stop | pause | resume | status | learn'); process.exitCode = 1; }
