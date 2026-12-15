#!/usr/bin/env node
/**
 * The weekly checks of the Vantiq Coach: one Markdown report and one exit code (1 when a check fails).
 *
 *   node tools/weekly.mjs --public                  no sign-in needed: build and tests, how much is translated, the
 *                                                   IDE anchors and Vantiq version, every video still online, the
 *                                                   live coach pages.
 *                                                   GitHub Actions runs this every Monday (.github/workflows/weekly.yml).
 *   node tools/weekly.mjs --server                  with the token in .mcp.json: the kit compiles, the knowledge base
 *                                                   and the videos' transcripts, one real AI coach answer (about $0.03),
 *                                                   and a private digest of the week (questions, ratings, progress).
 *   node tools/weekly.mjs --learndash <export.txt>  a fresh export of LearnDash (tools/learndash-export.js) against
 *                                                   content/portal/learndash.txt and the coach's courses.
 *                                                   --learndash sha256:<hex> compares only the export's fingerprint
 *                                                   (window.learndashExport.sha256): no copying when nothing changed.
 *                                                   --learndash "skip: <reason>" records why it could not be read.
 *   node tools/weekly.mjs --github                  the latest GitHub run of the public checks (needs the gh CLI).
 *
 * Options combine. --out <file> also writes the report there; with --append, after what that file already holds.
 * --server-url <url> (default the server in .mcp.json,
 * else https://dev.vantiq.com). --pages <ns,ns>: namespaces whose coach page must answer (default sm_Training_Playground).
 * Warnings (a new Vantiq version, a video host that keeps refusing us, a missing transcript) never fail the run.
 *
 * A report made with --server holds learners' questions and comments: keep it on this computer (reports/ is
 * git-ignored), never in an issue or a commit.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as v from './vantiq.mjs';
import { loadContent } from './content.mjs';
import { costOf } from './pricing.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(`--${f}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const SERVER = (opt('server-url') || v.VANTIQ_URL || 'https://dev.vantiq.com').replace(/\/$/, '');
const PAGES = (opt('pages') || 'sm_Training_Playground').split(',').map((s) => s.trim()).filter(Boolean);
const LEARNDASH = opt('learndash');
const KIT = v.PACKAGE_ROOT;
const DAY = 864e5;

if (!has('public') && !has('server') && !LEARNDASH && !has('github')) {
  console.log('usage: node tools/weekly.mjs [--public] [--server] [--learndash <export.txt>] [--github] [--out file] [--pages ns,ns] [--server-url url]');
  process.exit(2);
}

/** @type {{name: string, status: 'pass'|'warn'|'fail'|'info', summary: string, details: (string|{code: string[]})[]}[]} */
const checks = [];
const add = (name, status, summary, details = []) => checks.push({ name, status, summary, details });
const MARK = { pass: '✓', warn: '⚠', fail: '✗', info: 'ℹ' };

/** A repo script with this Node, its output and exit code. */
function node(args, timeoutMs = 600000) {
  const r = spawnSync(process.execPath, args, { cwd: v.REPO_ROOT, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`;
  const all = out.trim().split(/\r?\n/);
  const tail = (n = 10) => all.slice(-n);
  /** What went wrong: the lines marked ✗ or naming an error, then the summary line; else the end of the output. */
  const failure = () => {
    const marked = all.filter((l) => /✗|\berror\b|\bfail(ed|s)?\b/i.test(l) && !/\b0 (failed|errors?)\b/i.test(l));
    return marked.length ? [...new Set([...marked.slice(0, 30), all[all.length - 1]])] : tail(15);
  };
  return { ok: r.status === 0, code: r.status ?? 'timeout', out, tail, failure };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const k = next++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- public checks

function buildAndTests() {
  const steps = [
    // The build first: it generates shell/src/generated/content.json, which the type check reads.
    ['Build of the coach page', ['shell/build.mjs']],
    ['Type check', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit']],
    ['Engine tests', ['tools/test-engine.mjs']],
    ['Lesson order tests', ['tools/test-labs.mjs']],
    ['Callout placement tests', ['tools/test-placement.mjs']],
    ['Key screening tests', ['tools/test-keys.mjs']],
    ['Co-pilot policy tests (page side)', ['tools/test-policy.mjs', '--local']],
    ['Language tests', ['tools/test-i18n.mjs']],
    ['Courses against the saved LearnDash export', ['tools/check-portal.mjs']],
  ];
  const details = [];
  let failed = 0;
  for (const [label, args] of steps) {
    const r = node(args);
    if (r.ok) details.push(`✓ ${label}`);
    else {
      failed++;
      details.push(`✗ ${label} (exit ${r.code}):`, { code: r.failure() });
    }
  }
  add('Build and tests', failed ? 'fail' : 'pass', failed ? `${failed} of ${steps.length} failed` : `all ${steps.length} pass`, details);
}

/** How much of the coach is translated: English edited since its last translation shows in English until translated. */
function translations() {
  const r = node(['tools/translate.mjs', 'status']);
  const rows = [...r.out.matchAll(/^(\w+): page (\d+) of (\d+), training (\d+) of (\d+) texts translated; ([\d,]+) characters missing/gm)];
  if (!r.ok || !rows.length) return add('Translations', 'fail', `the status did not finish (exit ${r.code})`, [{ code: r.tail(10) }]);
  const missing = rows.filter((m) => m[2] !== m[3] || m[4] !== m[5]);
  add(
    'Translations',
    missing.length ? 'warn' : 'pass',
    rows.map((m) => `${m[1]} ${Math.floor(((+m[2] + +m[4]) / (+m[3] + +m[5])) * 100)}%`).join(', '),
    missing.length ? [...missing.map((m) => `${m[1]}: ${+m[3] - +m[2]} page texts and ${+m[5] - +m[4]} training texts show in English (${m[6]} characters).`), 'Translate them with `node tools/translate.mjs run` (it costs money: `status` estimates it), then rebuild and deploy the language packs.'] : [],
  );
}

function ideAnchors() {
  const r = node(['tools/drift.mjs', SERVER], 900000); // every IDE file is time-limited and retried, so this is a backstop
  const m = r.out.match(/\(IDE ([^,]+), map authored for ([^)]+)\)/);
  if (!m) return add('IDE anchors', 'fail', `the check did not finish (exit ${r.code})`, [{ code: r.tail(15) }]);
  const [, live, map] = m;
  const required = (r.out.match(/(\d+) required anchors missing/) || [])[1];
  const internals = r.out.match(/(\d+) of (\d+) IDE internals missing/) || [];
  const changed = live !== '?' && live !== map;
  // Files dev did not serve (after retries): what they hold looks missing, so the result is not a verdict.
  const unread = Number((r.out.match(/(\d+) IDE files could not be read/) || [])[1] || 0);
  const details = r.out
    .split(/\r?\n/)
    .filter((l) => /^\s*✗/.test(l) && !/anchors missing|internals missing|could not be read/.test(l))
    .map((l) => l.trim().replace(/^✗/, unread ? '?' : '✗'));
  if (unread)
    details.unshift(
      `${r.out.split(/\r?\n/).find((l) => /could not be read/.test(l)).trim().replace(/^✗\s*/, '')}. Run the check again; anchors marked ? may only look missing.`,
    );
  if (changed && r.ok)
    details.push(`Vantiq changed version. Every anchor is still there; walk a few labs with Do it on ${live}, then set \`ide: "${live}"\` in content/ui-map/ide.yaml.`);
  const host = SERVER.replace(/^https?:\/\//, '');
  add(
    'IDE anchors',
    unread ? 'warn' : !r.ok ? 'fail' : changed ? 'warn' : 'pass',
    `${host} runs IDE ${live}${changed ? `, the UI map was written for ${map}` : ''}; ${plural(Number(required), 'required anchor')} missing, ${internals[1]} of ${internals[2]} IDE internals missing${unread ? `; ${plural(unread, 'IDE file')} could not be read, so this is not a verdict` : ''}`,
    details,
  );
}

/** Where each video plays: "Course ▸ Lesson ▸ Topic", one entry per place. */
function placesOfVideos(c) {
  const where = new Map();
  const labs = new Map(c.labs.map((l) => [l.id, l]));
  const note = (section, text) => {
    const id = String(section || '').replace(/^v-/, '');
    if (id) where.set(id, [...(where.get(id) || []), text]);
  };
  for (const course of c.courses)
    for (const unit of course.units)
      for (const t of unit.topics) {
        if (t.kind === 'video') note(t.section, `${course.title} ▸ ${unit.title} ▸ ${t.title}`);
        else for (const s of labs.get(t.lab)?.walkthrough || []) note(s, `${course.title} ▸ ${unit.title} ▸ ${labs.get(t.lab).title} (walkthrough)`);
      }
  return where;
}

/** Is the video still there and embeddable? oEmbed: 200 yes, 404 gone, 401/403 private or not embeddable. */
async function probeVideo(video, codes) {
  const page = video.host === 'youtube' ? `https://www.youtube.com/watch?v=${video.id}` : `https://vimeo.com/${video.id}${codes[video.id] ? `/${codes[video.id]}` : ''}`;
  const url = video.host === 'youtube' ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}` : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(page)}`;
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    try {
      // The Referer is the coach's own site: Vimeo videos may be limited to embedding there.
      const r = await fetch(url, { headers: { Referer: 'https://dev.vantiq.com/' }, signal: AbortSignal.timeout(15000) });
      status = r.status;
      await r.arrayBuffer();
    } catch {
      /* no answer */
    }
    if (status === 200) return { state: 'ok' };
    if (status === 404) return { state: 'gone', why: 'not found (404): deleted, or the id is wrong' };
    if (status === 401 || status === 403) return { state: 'gone', why: `refused (${status}): private, or embedding is turned off` };
    if (attempt >= 2) return { state: 'unchecked', why: status ? `kept answering ${status}` : 'no answer' };
    await sleep(4000 * (attempt + 1));
  }
}

async function videos(content) {
  const where = placesOfVideos(content);
  const list = content.lessons.filter((l) => l.kind === 'video').map((l) => l.steps[0].video);
  const results = await pool(list, 4, async (video) => {
    const r = await probeVideo(video, content.videoCodes);
    await sleep(200);
    return { video, ...r };
  });
  const gone = results.filter((r) => r.state === 'gone');
  const unchecked = results.filter((r) => r.state === 'unchecked');
  const line = (r) =>
    `${r.state === 'gone' ? '✗' : '⚠'} ${r.video.host === 'youtube' ? 'YouTube' : 'Vimeo'} ${r.video.id} "${r.video.title}": ${r.why}. Plays in ${(where.get(r.video.id) || ['(no lesson)']).join('; ')}`;
  const yt = list.filter((x) => x.host === 'youtube').length;
  add(
    'Videos',
    gone.length ? 'fail' : unchecked.length ? 'warn' : 'pass',
    gone.length || unchecked.length
      ? `${gone.length} of ${list.length} gone or not embeddable${unchecked.length ? `, ${unchecked.length} not checked` : ''}`
      : `all ${list.length} online (${yt} YouTube, ${list.length - yt} Vimeo)`,
    [...gone.map(line), ...unchecked.map(line)],
  );
}

async function pages() {
  const details = [];
  let bad = 0;
  for (const ns of PAGES) {
    const url = `${SERVER}/ui/docs/NS/${ns}/coach/index.html`;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const body = await r.text();
      const stamp = (body.match(/\d+\.\d+\.\d+\+(\d{12})/) || [])[1];
      const csp = /http-equiv="Content-Security-Policy"/i.test(body);
      if (r.ok && csp && stamp) details.push(`✓ ${ns}: built ${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10)} UTC`);
      else {
        bad++;
        details.push(`✗ ${ns}: ${r.ok ? (csp ? 'no build stamp in the page' : 'no Content-Security-Policy in the page') : `answered ${r.status}`} (${url})`);
      }
    } catch (e) {
      bad++;
      details.push(`✗ ${ns}: ${e.message} (${url})`);
    }
  }
  add('Coach pages', bad ? 'fail' : 'pass', bad ? `${bad} of ${PAGES.length} not answering` : `${plural(PAGES.length, 'page')} answering`, details);
}

// ---------------------------------------------------------------- server checks (token in .mcp.json)

function kitCompiles() {
  const r = node(['tools/verify.mjs', 'compile'], 600000);
  const lines = r.out.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  add('Kit on the server', r.ok ? 'pass' : 'fail', r.ok ? lines.find((l) => /compile/.test(l))?.replace(/^✓\s*/, '') || 'compiles' : 'something does not compile', r.ok ? [] : [{ code: lines.slice(-20) }]);
}

async function knowledgeBase(content) {
  let subjects;
  try {
    subjects = await v.execute(`${KIT}.Kb.subjects`, {});
  } catch (e) {
    return add('Knowledge base', 'fail', `Kb.subjects failed, so the coach cannot look anything up: ${e.message.slice(0, 200)}`);
  }
  const n = Array.isArray(subjects) ? subjects.length : 0;
  if (!n) return add('Knowledge base', 'fail', 'Kb.subjects returned no subjects (is AcademyKbToken still valid?)');
  // The transcripts that the coach reads to answer questions about a video.
  const uris = [...new Set(content.lessons.filter((l) => l.kind === 'video').map((l) => String(l.steps[0].video.uri || '').split('#')[0]).filter(Boolean))];
  if (!v.KB_URL || !v.KB_TOKEN) return add('Knowledge base', 'warn', `${plural(n, 'subject')}; transcripts not checked (no "vantiqKB" entry in .mcp.json)`);
  const missing = (
    await pool(uris, 6, async (uri) => {
      try {
        return (await v.kbRead(uri)).trim() ? null : `${uri}: empty`;
      } catch (e) {
        return `${uri}: ${e.message.slice(0, 120)}`;
      }
    })
  ).filter(Boolean);
  add(
    'Knowledge base',
    missing.length ? 'warn' : 'pass',
    `${plural(n, 'subject')}; ${uris.length - missing.length} of ${uris.length} video transcripts found`,
    missing.map((m) => `⚠ ${m} (the coach cannot answer questions about that video)`),
  );
}

async function coachAnswers() {
  const t0 = Date.now();
  try {
    // sessionId "eval" marks the turn as a check in CoachTurnStats, so the digest leaves it out.
    const r = await v.execute(`${KIT}.Coach.turn`, {
      request: { message: 'Where do I create a new type?', mode: 'guide', sessionId: 'eval', history: [], snapshot: { anchors: ['nav.add'] }, lesson: null, scope: [] },
    });
    const s = ((r.latencyMs || Date.now() - t0) / 1000).toFixed(1);
    const cost = costOf(r.stats, 'claude-opus-5-5');
    const about = `${s} s${cost != null ? `, $${cost.toFixed(3)}` : ''}, ${plural(r.stats?.calls || 0, 'model call')}`;
    if (r.refused || !String(r.say || '').trim()) return add('AI coach', 'fail', `no answer (${about})`, [{ code: [JSON.stringify(r).slice(0, 400)] }]);
    const cites = (r.cite || []).length;
    add('AI coach', cites && Number(s) <= 25 ? 'pass' : 'warn', `answered in ${about}, ${plural(cites, 'source')}`, [`"${String(r.say).replace(/\s+/g, ' ').slice(0, 160)}…"`]);
  } catch (e) {
    add('AI coach', 'fail', `the turn failed (is the organization's GenAI service up? is AcademyAnthropicKey set?): ${e.message.slice(0, 300)}`);
  }
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : 0);

async function digest() {
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const details = ['Private: learners\' questions and comments. Keep this report on this computer.'];
  try {
    const turns = (await v.select(`${KIT}.CoachTurnStats`, { where: { at: { $gte: since } } })).filter((t) => t.isEval !== true);
    const ms = turns.map((t) => t.ms || 0).sort((a, b) => a - b);
    const cost = turns.reduce((n, t) => n + (costOf(t, t.model || 'claude-opus-5-5') || 0), 0);
    const learners = new Set(turns.map((t) => t.user)).size;
    const count = (f) => turns.filter(f).length;
    details.push(
      turns.length
        ? `**Questions:** ${turns.length} from ${plural(learners, 'learner')}; typical ${(pct(ms, 0.5) / 1000).toFixed(1)} s, slowest 5% ${(pct(ms, 0.95) / 1000).toFixed(1)} s; about $${cost.toFixed(2)}` +
            ` (${count((t) => t.estimated)} streamed, their tokens estimated); ${count((t) => t.refused)} declined, ${count((t) => t.lookupLimitHit)} hit the lookup limit, ${count((t) => t.coverage === 'not-covered')} not covered by the docs.`
        : '**Questions:** none this week.',
    );
  } catch (e) {
    details.push(`⚠ Questions: could not read CoachTurnStats (${e.message.slice(0, 120)})`);
  }
  try {
    const rated = await v.select(`${KIT}.CoachFeedback`, { where: { at: { $gte: since } }, sort: { at: -1 } });
    const down = rated.filter((f) => f.rating === 'down');
    details.push(`**Ratings:** ${rated.length - down.length} 👍, ${down.length} 👎.`);
    for (const f of down.slice(0, 15))
      details.push(`👎 "${String(f.question || '').replace(/\s+/g, ' ').slice(0, 140)}"${f.comment ? `: ${String(f.comment).replace(/\s+/g, ' ').slice(0, 300)}` : ''}${f.lessonId ? ` (${f.lessonId})` : ''}`);
    if (down.length) details.push('Turn them into eval cases with `node tools/feedback.mjs --days 7 --down --yaml`.');
  } catch (e) {
    details.push(`⚠ Ratings: could not read CoachFeedback (${e.message.slice(0, 120)})`);
  }
  const r = node(['tools/report.mjs', '--days', '7'], 300000);
  details.push('**Progress** (`node tools/report.mjs --days 7`):', { code: r.out.trim().split(/\r?\n/).slice(0, 80) });
  add('Digest of the week', 'info', 'questions, ratings and progress below (private)', details);
}

// ---------------------------------------------------------------- LearnDash and GitHub

/**
 * What the coach mirrors of an export, and what its sha256 fingerprint covers: the course, lesson and topic lines with
 * their video ids. Not the videos' frame titles (labels of the embedded player), blank lines or the "//" export date.
 * tools/learndash-export.js computes the fingerprint the same way.
 */
const courseLines = (t) =>
  t
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('//'))
    .map((l) => l.replace(/~.*?(?= ; [VY][\w-]+~|$)/g, ''));

function learndash(file) {
  if (/^skip\b/i.test(file)) return add('LearnDash', 'warn', `not checked: ${file.replace(/^skip:?\s*/i, '') || 'no export'}`);
  const savedFile = path.join(v.REPO_ROOT, 'content', 'portal', 'learndash.txt');
  const hash = file.match(/^sha256:([0-9a-f]{64})$/i);
  if (hash) {
    const saved = fs.readFileSync(savedFile, 'utf8');
    const mine = crypto.createHash('sha256').update(courseLines(saved).join('\n'), 'utf8').digest('hex');
    const savedOn = (saved.match(/exported on (\d{4}-\d{2}-\d{2})/) || [])[1] || '?';
    return mine === hash[1].toLowerCase()
      ? add('LearnDash', 'pass', `unchanged since the saved export of ${savedOn}`)
      : add('LearnDash', 'warn', `changed since the saved export of ${savedOn}: run the check with the whole export to see what changed`);
  }
  let fresh;
  try {
    fresh = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return add('LearnDash', 'fail', `could not read the export: ${e.message}`);
  }
  const saved = fs.readFileSync(savedFile, 'utf8');
  const a = courseLines(saved);
  const b = courseLines(fresh);
  // Whoever copied the export out of the browser compares this with window.learndashExport.sha256.
  const print = `Fingerprint of this export: sha256 ${crypto.createHash('sha256').update(b.join('\n'), 'utf8').digest('hex')}`;
  const savedOn = (saved.match(/exported on (\d{4}-\d{2}-\d{2})/) || [])[1] || '?';
  if (b.filter((l) => l.startsWith('# ')).length < 10) return add('LearnDash', 'fail', `the export looks incomplete (${plural(b.length, 'line')}); export it again`);
  if (a.join('\n') === b.join('\n')) return add('LearnDash', 'pass', `unchanged since the saved export of ${savedOn}`, [print]);
  const gone = a.filter((l) => !b.includes(l));
  const added = b.filter((l) => !a.includes(l));
  const r = node(['tools/check-portal.mjs', '--file', file]);
  add(
    'LearnDash',
    r.ok ? 'warn' : 'fail',
    `changed since the saved export of ${savedOn} (${plural(added.length, 'line')} new or changed, ${gone.length} gone)${r.ok ? '; the coach still matches it' : '; the coach no longer matches it'}`,
    [
      { code: [...gone.slice(0, 30).map((l) => `- ${l}`), ...added.slice(0, 30).map((l) => `+ ${l}`)] },
      ...(r.ok ? [] : ['Differences from the coach (`node tools/check-portal.mjs --file <export>`):', { code: r.failure() }]),
      'To follow LearnDash: save the export as content/portal/learndash.txt, change content/courses/ to match, then run `node tools/check-portal.mjs`.',
      print,
    ],
  );
}

function github() {
  const gh = (args) => spawnSync('gh', args, { cwd: v.REPO_ROOT, encoding: 'utf8', timeout: 60000 });
  const r = gh(['run', 'list', '--workflow', 'weekly.yml', '--limit', '1', '--json', 'conclusion,status,createdAt,url,event']);
  if (r.status !== 0) return add('Public checks on GitHub', 'warn', `could not read the latest run: ${String(r.stderr || r.error?.message || '').trim().slice(0, 160)}`);
  const [run] = JSON.parse(r.stdout || '[]');
  if (!run) return add('Public checks on GitHub', 'warn', 'no run yet');
  const days = Math.floor((Date.now() - Date.parse(run.createdAt)) / DAY);
  const issues = gh(['issue', 'list', '--label', 'weekly-check', '--state', 'open', '--json', 'url', '--jq', '.[].url']);
  const openIssue = String(issues.stdout || '').trim().split('\n').filter(Boolean)[0];
  const status = run.status !== 'completed' ? 'info' : run.conclusion !== 'success' ? 'fail' : days > 8 ? 'warn' : 'pass';
  add(
    'Public checks on GitHub',
    status,
    `${run.status === 'completed' ? run.conclusion : run.status} on ${run.createdAt.slice(0, 10)} (${days === 0 ? 'today' : `${plural(days, 'day')} ago`})`,
    [
      `Run: ${run.url}`,
      ...(openIssue ? [`Open issue: ${openIssue}`] : []),
      ...(days > 8 ? ['GitHub turns scheduled runs off after 60 days without a commit: re-enable the workflow under Actions if so.'] : []),
    ],
  );
}

// ---------------------------------------------------------------- run and report

const groups = [];
if (has('public')) {
  groups.push('public');
  const content = loadContent((where, msg) => console.error(`${where}: ${msg}`));
  buildAndTests();
  translations();
  ideAnchors();
  await videos(content);
  await pages();
}
if (has('server')) {
  groups.push('server');
  if (!v.VANTIQ_TOKEN) add('Kit on the server', 'fail', 'no Vantiq token (the "vantiq" entry of .mcp.json, or VANTIQ_TOKEN)');
  else {
    const content = loadContent(() => undefined);
    kitCompiles();
    await knowledgeBase(content);
    await coachAnswers();
    await digest();
  }
}
if (LEARNDASH) {
  groups.push('LearnDash');
  learndash(LEARNDASH);
}
if (has('github')) {
  groups.push('GitHub');
  github();
}

const fails = checks.filter((c) => c.status === 'fail').length;
const warns = checks.filter((c) => c.status === 'warn').length;
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const lines = [
  `# Vantiq Coach weekly check, ${new Date().toLocaleDateString('en-CA')} (${groups.join(', ')})`, // local date, as in the report's file name
  '',
  fails ? `**${plural(fails, 'problem')}**${warns ? `, ${plural(warns, 'warning')}` : ''}.` : `**All checks pass**${warns ? `, ${plural(warns, 'warning')}` : ''}.`,
  '',
  '| | Check | Result |',
  '|---|---|---|',
  ...checks.map((c) => `| ${MARK[c.status]} | ${cell(c.name)} | ${cell(c.summary)} |`),
];
for (const c of checks.filter((x) => x.details.length)) {
  lines.push('', `## ${MARK[c.status]} ${c.name}`, '');
  for (const d of c.details) {
    if (typeof d === 'string') lines.push(`- ${d}`);
    else lines.push('', '```text', ...d.code, '```', '');
  }
}
const report = `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
console.log(report);
const out = opt('out');
if (out) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (has('append') && fs.existsSync(out)) fs.appendFileSync(out, `\n---\n\n${report}`);
  else fs.writeFileSync(out, report);
}
process.exitCode = fails ? 1 : 0;
