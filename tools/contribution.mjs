#!/usr/bin/env node
/**
 * The Vantiq Coach as a Vantiq contribution: one project zip that the IDE imports (Import ▸ Projects by dropping it,
 * Import ▸ Project URL with its GitHub address, or Import ▸ Contributions once it is in Vantiq/vantiq-contributions).
 *
 *   npm run build && node tools/contribution.mjs        writes contribution/VantiqCoach.zip
 *
 * The zip holds the kit as the installer writes it (types, services with their interfaces, procedures, the GenAI flow,
 * the LLM resource, the knowledge-base source), the project VantiqAcademy, the documents (the page, its language packs,
 * the old address's redirect, the codes of unlisted videos) and a README that the import dialog shows.
 *
 * Secrets: the Anthropic key never ships; the learner adds AcademyAnthropicKey and the page's setup card says how.
 * The knowledge-base token is baked in when tools/.env (or the environment) has COACH_KB_TOKEN: it then ships as the
 * secret AcademyKbToken, readable by anyone who has the zip (the product owner's decision, 2026-12-16). KbSource ships
 * switched off; the page switches it on once its secret is there (the import may create the source before the secret).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const KIT_DIR = path.join(ROOT, 'VantiqAcademy');
const KIT = 'com.vantiq.academy';
const NAME = 'VantiqCoach';
const OUT = path.join(ROOT, 'contribution', `${NAME}.zip`);
const MANIFEST = JSON.parse(fs.readFileSync(path.join(HERE, 'project-manifest.json'), 'utf8'));
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// The knowledge-base token, from the environment or tools/.env; never printed.
const envFile = path.join(HERE, '.env');
const env = fs.existsSync(envFile)
  ? Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]))
  : {};
const rawToken = process.env.COACH_KB_TOKEN || env.COACH_KB_TOKEN || '';
const kbToken = rawToken ? (/^Bearer /i.test(rawToken) ? rawToken : `Bearer ${rawToken}`) : '';

/** Server bookkeeping is not part of a definition: the importing namespace assigns its own (as install.mjs does). */
const portable = (def) => Object.fromEntries(Object.entries(def).filter(([k]) => k === 'ars_properties' || (!k.startsWith('ars_') && k !== '_id')));

const files = []; // [path in the zip, Buffer]
const add = (name, data) => files.push([`${NAME}/${name}`, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')]);
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), r));
    else out.push(r);
  }
  return out.sort();
}

// The kit, as the installer reads it.
for (const kind of ['types', 'services', 'procedures', 'genaiflows', 'llms', 'sources']) {
  const dir = path.join(KIT_DIR, kind);
  if (!fs.existsSync(dir)) continue;
  for (const rel of walk(dir)) {
    const file = path.join(dir, rel);
    if (rel.endsWith('.vail')) add(`${kind}/${rel}`, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    else if (rel.endsWith('.json')) {
      const def = portable(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (kind === 'sources' && def.name === `${KIT}.KbSource`) def.active = false;
      add(`${kind}/${rel}`, json(def));
    }
  }
}
if (kbToken) add('secrets/AcademyKbToken.json', json({ name: 'AcademyKbToken', description: portable(JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'secrets', 'AcademyKbToken.json'), 'utf8'))).description, secret: kbToken }));

// The page and what it loads.
const dist = (f) => {
  const p = path.join(ROOT, 'dist', f);
  if (!fs.existsSync(p)) {
    console.error(`dist/${f} is missing: run npm run build first.`);
    process.exit(2);
  }
  return fs.readFileSync(p);
};
const documents = [
  ['public/coach/index.html', dist('coach.html')],
  ['public/coach/lang-ja.json', dist('lang-ja.json')],
  ['public/coach/lang-ko.json', dist('lang-ko.json')],
  ['public/academy/coach/index.html', fs.readFileSync(path.join(ROOT, 'shell', 'redirect.html'))],
  ['coach/video-codes.json', dist('video-codes.json')],
];
for (const [name, data] of documents) add(`documents/${name}`, data);

// The project: the manifest's resources, without the secrets that do not ship, plus the page's other documents.
const resources = [
  ...MANIFEST.resources.filter((r) => r !== '/system.secrets/AcademyAnthropicKey' && (kbToken || r !== '/system.secrets/AcademyKbToken')),
  ...documents.map(([name]) => `/documents/${name}`).filter((r) => !MANIFEST.resources.includes(r)),
];
add(`projects/VantiqAcademy.json`, json({ name: 'VantiqAcademy', type: 'dev', options: { description: `${MANIFEST.description}\n\nKit ${PKG.version}, contribution built ${new Date().toISOString().slice(0, 10)}.` }, resources: resources.map((r) => ({ resourceReference: r })) }));

// What the import dialog shows.
add(
  'README.md',
  [
    '# Vantiq Coach',
    '',
    'Hands-on Vantiq training inside the real IDE: labs that point at each control and check your work, the courses of the Vantiq Academy in their LearnDash order, Vantiq\'s documentation tutorials, and an AI coach that answers from the Vantiq documentation. In English, Japanese and Korean.',
    '',
    '## After the import',
    '',
    '1. Open the coach at **https://&lt;your Vantiq server&gt;/ui/docs/NS/&lt;this namespace&gt;/coach/index.html** (for example `https://dev.vantiq.com/ui/docs/NS/my_namespace/coach/index.html`). It frames this IDE; sign in there if it asks.',
    '2. The labs work right away. To turn on the AI coach, add your Anthropic API key as a secret named `AcademyAnthropicKey` (Administer ▸ Advanced ▸ Secrets). The coach\'s chat shows a card that does this with you.',
    kbToken ? '3. The token for Vantiq\'s documentation server comes with this contribution (secret `AcademyKbToken`); the coach switches its source on by itself.' : '3. The AI coach also needs the token for Vantiq\'s documentation server as the secret `AcademyKbToken` (`Bearer <token>`, from Vantiq).',
    '',
    'Use one namespace per learner: several labs build one application step by step, and learners sharing a namespace would work in each other\'s projects.',
    '',
    'Everything the coach installs is in the package `com.vantiq.academy` and the project `VantiqAcademy`; leave them as they are. More: https://github.com/Souhail-MEFTAH/vantiq-academy-coach (docs/ADMIN.md).',
    '',
  ].join('\n'),
);

// ---- a zip, written with zlib (deflate; CRC-32 from zlib.crc32) ----
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, deflated);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + deflated.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const buf = zip(files);
fs.writeFileSync(OUT, buf);
const count = (prefix) => files.filter(([n]) => n.startsWith(`${NAME}/${prefix}`)).length;
console.log(
  `✓ ${path.relative(ROOT, OUT)}: ${(buf.length / 1024 / 1024).toFixed(1)} MB, ${files.length} files (${count('types')} types, ${count('services')} services, ${count('procedures')} procedures, ${count('genaiflows')} flow, ${count('llms')} LLM, ${count('sources')} source, ${count('documents')} documents, the project and README)`,
);
console.log(kbToken ? '  the knowledge-base token is baked in as the secret AcademyKbToken: anyone with this zip can read it' : '  no knowledge-base token (COACH_KB_TOKEN is not set): importers add AcademyKbToken themselves');
