/**
 * Minimal Vantiq REST + MCP helper for the Academy tooling (adapted from the
 * Logistics build's tools/vantiq.mjs).
 *
 * Credentials come from, in order: process.env (VANTIQ_URL, VANTIQ_TOKEN,
 * KB_URL, KB_TOKEN), tools/.env, then the project's .mcp.json (servers
 * "vantiq" and "vantiqKB"). Tokens are never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');

function loadEnvFile() {
  const envPath = path.join(HERE, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

function loadMcpJson() {
  const p = path.join(REPO_ROOT, '.mcp.json');
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')).mcpServers || {};
  } catch {
    return {};
  }
}

function fromMcp(server) {
  if (!server) return {};
  const auth = server.headers?.Authorization || server.headers?.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  return { url: server.url, token };
}

loadEnvFile();
const MCP = loadMcpJson();
const viaCfg = fromMcp(MCP.vantiq);
const kbCfg = fromMcp(MCP.vantiqKB);

export const VANTIQ_URL = (process.env.VANTIQ_URL || (viaCfg.url ? new URL(viaCfg.url).origin : '')).replace(/\/$/, '');
export const VANTIQ_TOKEN = process.env.VANTIQ_TOKEN || viaCfg.token || '';
export const KB_URL = process.env.KB_URL || kbCfg.url || '';
export const KB_TOKEN = process.env.KB_TOKEN || kbCfg.token || '';
export const PACKAGE_ROOT = process.env.ACADEMY_PACKAGE || 'com.vantiq.academy';
export const PROJECT_NAME = process.env.ACADEMY_PROJECT || 'VantiqAcademy';

function requireConfig() {
  if (!VANTIQ_URL || !VANTIQ_TOKEN) {
    console.error('Missing Vantiq URL/token. Set VANTIQ_URL/VANTIQ_TOKEN, tools/.env, or the "vantiq" entry in .mcp.json.');
    process.exit(1);
  }
}

export async function request(method, urlPath, { body, query, headers, raw } = {}) {
  requireConfig();
  const url = new URL(`${VANTIQ_URL}/api/v1/${urlPath.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query || {})) {
    url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const isText = typeof body === 'string';
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${VANTIQ_TOKEN}`,
      'Content-Type': isText ? 'text/plain' : 'application/json',
      ...(headers || {}),
    },
    body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
  });
  if (raw) return res;
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!res.ok) {
    const err = new Error(`${method} ${url.pathname} -> ${res.status} ${typeof parsed === 'string' ? parsed.slice(0, 300) : JSON.stringify(parsed).slice(0, 600)}`);
    err.status = res.status;
    err.body = parsed;
    throw err;
  }
  return parsed;
}

// Reserved system resources are addressed as /resources/<name>; other system
// resources as /resources/system.<name> -> /resources/<name>; user types under
// /resources/custom/<type>.
const SYSTEM_RESOURCES = new Set([
  'types', 'services', 'collaborationtypes', 'rules', 'topics', 'sources',
  'procedures', 'projects', 'namespaces', 'users', 'profiles', 'tokens',
  'documents', 'debugconfigs', 'scheduledevents', 'llms', 'secrets', 'errors',
  'genaiflows', 'semanticindexes', 'clients', 'audits', 'logs', 'designmodels', 'systemmodels', 'mcpservers',
]);
export function resourcePath(resource) {
  const r = resource.startsWith('system.') ? resource.slice('system.'.length) : resource;
  if (SYSTEM_RESOURCES.has(r) || resource.startsWith('system.')) return r;
  return `custom/${resource}`;
}

export function select(resource, { where, props, sort, limit } = {}) {
  const query = {};
  if (where) query.where = where;
  if (props) query.props = props;
  if (sort) query.sort = sort;
  if (limit) query.limit = String(limit);
  return request('GET', `resources/${resourcePath(resource)}`, { query });
}

export function selectOne(resource, id) {
  return request('GET', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`).catch((e) => {
    const notFound = e.status === 404 || (Array.isArray(e.body) && e.body.some((x) => /not\.found/.test(x.code || '')));
    if (notFound) return null;
    throw e;
  });
}

export function insert(resource, body) {
  return request('POST', `resources/${resourcePath(resource)}`, { body });
}

export function upsert(resource, body) {
  return request('POST', `resources/${resourcePath(resource)}`, { body, query: { upsert: 'true' } });
}

export function update(resource, id, body) {
  return request('PUT', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`, { body });
}

export function remove(resource, where) {
  return request('DELETE', `resources/${resourcePath(resource)}`, { query: { where } });
}

export function removeOne(resource, id) {
  return request('DELETE', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`);
}

export function execute(procedureName, params = {}) {
  return request('POST', `resources/procedures/${procedureName}`, { body: params });
}

/**
 * Upload a document's bytes. The multipart file part's *filename* sets the
 * document name (a separate path= field is ignored and creates a stray copy).
 */
export async function uploadDocument(docName, content, fileType) {
  requireConfig();
  const form = new FormData();
  form.append('file', new Blob([content], { type: fileType }), docName);
  const res = await fetch(`${VANTIQ_URL}/api/v1/resources/documents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${VANTIQ_TOKEN}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`upload ${docName} -> ${res.status} ${text.slice(0, 400)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** One JSON-RPC call to the KB MCP server (stateless HTTP transport). */
export async function kbRpc(method, params = {}) {
  if (!KB_URL || !KB_TOKEN) throw new Error('Missing KB URL/token (KB_URL/KB_TOKEN or "vantiqKB" in .mcp.json).');
  const res = await fetch(KB_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KB_TOKEN}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`KB ${method} -> ${res.status} ${text.slice(0, 300)}`);
  const msg = JSON.parse(text);
  if (msg.error) throw new Error(`KB ${method} error: ${JSON.stringify(msg.error)}`);
  return msg.result;
}

export async function kbRead(uri) {
  const r = await kbRpc('resources/read', { uri });
  return r.contents.map((c) => c.text || '').join('\n');
}
