/**
 * Minimal Vantiq REST + MCP helper for the Vantiq Coach tooling (adapted from the
 * Logistics build's tools/vantiq.mjs).
 *
 * Credentials come from, in order: process.env (VANTIQ_URL, VANTIQ_TOKEN,
 * KB_URL, KB_TOKEN), tools/.env, then the project's .mcp.json (servers
 * "vantiq" and "vantiqKB"). Tokens are never printed.
 *
 * The module-level functions use that default server; createClient() builds a
 * client for any other server and token (tools/install.mjs uses it).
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

// Reserved system resources are addressed as /resources/<name>; other system
// resources as /resources/system.<name> -> /resources/<name>; user types under
// /resources/custom/<type>.
const SYSTEM_RESOURCES = new Set([
  'types', 'services', 'collaborationtypes', 'rules', 'topics', 'sources',
  'procedures', 'projects', 'namespaces', 'users', 'profiles', 'tokens',
  'documents', 'debugconfigs', 'scheduledevents', 'llms', 'secrets', 'errors',
  'genaiflows', 'semanticindexes', 'clients', 'audits', 'logs', 'designmodels', 'systemmodels', 'mcpservers',
  'tests', 'testsuites', 'testreports', 'eventgenerators',
]);
export function resourcePath(resource) {
  const r = resource.startsWith('system.') ? resource.slice('system.'.length) : resource;
  if (SYSTEM_RESOURCES.has(r) || resource.startsWith('system.')) return r;
  return `custom/${resource}`;
}

/** A REST client for one Vantiq server and access token. The token is never printed. */
export function createClient(baseUrl, token) {
  const base = String(baseUrl || '').replace(/\/$/, '');
  const check = () => {
    if (!base || !token) {
      console.error('Missing Vantiq URL/token. Set VANTIQ_URL/VANTIQ_TOKEN, tools/.env, or the "vantiq" entry in .mcp.json.');
      process.exit(1);
    }
  };

  async function request(method, urlPath, { body, query, headers, raw } = {}) {
    check();
    const url = new URL(`${base}/api/v1/${urlPath.replace(/^\//, '')}`);
    for (const [k, v] of Object.entries(query || {})) {
      url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
    const isText = typeof body === 'string';
    const send = () =>
      fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': isText ? 'text/plain' : 'application/json',
          ...(headers || {}),
        },
        body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
      });
    let res = await send();
    // A server that is restarting (dev after the 1.45 upgrade) answers a read with a 5xx now and then (a gateway
    // timeout, or 500 "Timed out after waiting 30000(ms) for a reply"). Reads are tried twice more; writes never, since
    // one may have arrived.
    for (let i = 0; i < 2 && method === 'GET' && res.status >= 500; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      res = await send();
    }
    // 429 "Could not obtain the credit necessary to execute the operation": the namespace's quota is used up for the
    // moment and nothing was done, so any request may wait and go again.
    for (let i = 0; i < 4 && res.status === 429; i++) {
      await new Promise((r) => setTimeout(r, 15000 * (i + 1)));
      res = await send();
    }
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

  return {
    url: base,
    request,
    select(resource, { where, props, sort, limit } = {}) {
      const query = {};
      if (where) query.where = where;
      if (props) query.props = props;
      if (sort) query.sort = sort;
      if (limit) query.limit = String(limit);
      return request('GET', `resources/${resourcePath(resource)}`, { query });
    },
    selectOne(resource, id) {
      return request('GET', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`).catch((e) => {
        const notFound = e.status === 404 || (Array.isArray(e.body) && e.body.some((x) => /not\.found/.test(x.code || '')));
        if (notFound) return null;
        throw e;
      });
    },
    insert: (resource, body) => request('POST', `resources/${resourcePath(resource)}`, { body }),
    upsert: (resource, body) => request('POST', `resources/${resourcePath(resource)}`, { body, query: { upsert: 'true' } }),
    update: (resource, id, body) => request('PUT', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`, { body }),
    remove: (resource, where) => request('DELETE', `resources/${resourcePath(resource)}`, { query: { where } }),
    removeOne: (resource, id) => request('DELETE', `resources/${resourcePath(resource)}/${encodeURIComponent(id)}`),
    execute: (procedureName, params = {}) => request('POST', `resources/procedures/${procedureName}`, { body: params }),
    /**
     * Upload a document's bytes. The multipart file part's *filename* sets the
     * document name (a separate path= field is ignored and creates a stray copy).
     */
    async uploadDocument(docName, content, fileType) {
      check();
      const form = new FormData();
      form.append('file', new Blob([content], { type: fileType }), docName);
      const res = await fetch(`${base}/api/v1/resources/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`upload ${docName} -> ${res.status} ${text.slice(0, 400)}`);
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
  };
}

const DEFAULT = createClient(VANTIQ_URL, VANTIQ_TOKEN);
export const request = DEFAULT.request;
export const select = DEFAULT.select;
export const selectOne = DEFAULT.selectOne;
export const insert = DEFAULT.insert;
export const upsert = DEFAULT.upsert;
export const update = DEFAULT.update;
export const remove = DEFAULT.remove;
export const removeOne = DEFAULT.removeOne;
export const execute = DEFAULT.execute;
export const uploadDocument = DEFAULT.uploadDocument;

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
