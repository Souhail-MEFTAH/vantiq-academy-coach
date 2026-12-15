/**
 * Platform client: REST calls made with the learner's own IDE session (same origin).
 * The token is read at call time from the IDE frame and never leaves this browser except to
 * this Vantiq server.
 */
import type { IdeFrame } from './frame';
import { tr } from '../i18n';

export class PlatformError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
  }
}

export class Platform {
  constructor(private frame: IdeFrame) {}

  private async req(method: string, path: string, body?: unknown, query?: Record<string, string>, namespace?: string): Promise<any> {
    const token = this.frame.token();
    if (!token) throw new PlatformError('Not signed in to Vantiq', 401, null);
    const ns = namespace || this.frame.namespace();
    if (!ns) throw new PlatformError('The IDE has no current namespace yet', 409, null);
    const url = new URL(path.startsWith('/') ? path : `/api/v1/${path}`, location.origin);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const isText = typeof body === 'string';
    const res = await fetch(url.toString(), {
      method,
      credentials: 'omit',
      // Same headers the IDE sends: without X-Target-Namespace the token targets the home namespace.
      headers: { Authorization: `Bearer ${token}`, 'X-Target-Namespace': ns, 'Content-Type': isText ? 'text/plain' : 'application/json' },
      body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const msg = Array.isArray(parsed) && parsed[0] && (parsed[0] as any).message ? (parsed[0] as any).message : tr('HTTP {status}', { status: res.status });
      throw new PlatformError(msg, res.status, parsed);
    }
    return parsed;
  }

  /** One resource instance, or null when it does not exist. */
  async get(kind: string, id: string, namespace?: string): Promise<any | null> {
    try {
      return await this.req('GET', `resources/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, undefined, undefined, namespace);
    } catch (e) {
      if (e instanceof PlatformError && (e.status === 404 || (e.status === 400 && /not be found|not found/i.test(e.message)))) return null;
      throw e;
    }
  }

  /** Run a procedure. `namespace` pins the target (the coach lives in COACH_NS). */
  execute(procedure: string, params: Record<string, unknown>, namespace?: string): Promise<any> {
    return this.req('POST', `resources/procedures/${procedure}`, params, undefined, namespace);
  }

  /** Writes target `ns` explicitly, and only while the IDE is still in `ns`. */
  private guard(ns: string, verb: string): void {
    const now = this.frame.namespace();
    if (!ns || now !== ns) throw new PlatformError(`The IDE switched to ${now || 'another namespace'}; nothing was ${verb}`, 409, null);
  }

  /** Delete one resource instance in the namespace the IDE is in now, and only there. */
  async remove(kind: string, id: string, expectNamespace: string): Promise<any> {
    this.guard(expectNamespace, 'deleted');
    return this.req('DELETE', `resources/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, undefined, undefined, expectNamespace);
  }

  /** Names of the resources of one kind inside a package (`<pkg>.*`). */
  async listPackage(kind: string, pkg: string, namespace: string): Promise<string[]> {
    const where = JSON.stringify({ name: { $regex: `^${pkg.replace(/\./g, '\\.')}\\.` } });
    const rows = (await this.req('GET', `resources/${encodeURIComponent(kind)}`, undefined, { where, props: '["name"]', limit: '1000' }, namespace)) as { name?: string }[];
    return (Array.isArray(rows) ? rows : []).map((r) => r.name || '').filter((n) => n.startsWith(`${pkg}.`));
  }

  /** Up to `limit` records of a type the learners' own code can read, those that match `where` (REST query syntax). `system.testreports`
   *  and the like are Vantiq's own. */
  /** Records of a type (`system.<name>` for Vantiq's own). `props` limits what comes back (a check only counts rows, and
   * some system records carry keys: namespaces have their encryption key). */
  async records(type: string, limit: number, namespace?: string, where?: unknown, props?: string[]): Promise<any[]> {
    const path = type.startsWith('system.') ? encodeURIComponent(type.slice(7)) : `custom/${encodeURIComponent(type)}`;
    const rows = await this.req('GET', `resources/${path}`, undefined, { limit: String(limit), ...(where ? { where: JSON.stringify(where) } : {}), ...(props ? { props: JSON.stringify(props) } : {}) }, namespace);
    return Array.isArray(rows) ? rows : [];
  }

  /** The entries of a semantic index (records of ArsSemanticIndexEntry). */
  entries(index: string, namespace?: string): Promise<any[]> {
    return this.records('ArsSemanticIndexEntry', 50, namespace, { indexName: index });
  }

  /** Add entries to a semantic index: `{ id, resource: '/documents/<name>' }`. The server loads them in the background. */
  async addEntries(index: string, rows: unknown[], expectNamespace: string): Promise<void> {
    this.guard(expectNamespace, 'changed');
    if (rows.length) await this.req('POST', `resources/semanticindexes/${encodeURIComponent(index)}`, { op: 'addEntries', data: rows }, undefined, expectNamespace);
  }

  async addRecords(type: string, rows: unknown[], expectNamespace: string): Promise<void> {
    this.guard(expectNamespace, 'changed');
    if (rows.length) await this.req('POST', `resources/custom/${encodeURIComponent(type)}`, rows, undefined, expectNamespace);
  }

  /** A JSON document of the namespace that only signed-in users can read. */
  document(name: string, namespace: string): Promise<any> {
    return this.req('GET', `/docs/${name.split('/').map(encodeURIComponent).join('/')}`, undefined, undefined, namespace);
  }

  /** Create or replace a resource from its JSON definition. */
  async upsert(kind: string, definition: unknown, expectNamespace: string): Promise<any> {
    this.guard(expectNamespace, 'changed');
    return this.req('POST', `resources/${encodeURIComponent(kind)}`, definition, { upsert: 'true' }, expectNamespace);
  }

  /** Create or replace a procedure from its VAIL source (the server compiles it and records vailErrors). */
  async saveProcedure(script: string, expectNamespace: string): Promise<any> {
    this.guard(expectNamespace, 'changed');
    return this.req('POST', 'resources/procedures', script, { upsert: 'true' }, expectNamespace);
  }

  /** Create or replace a rule from its VAIL source, as the rule pane saves it. */
  async saveRule(script: string, expectNamespace: string): Promise<any> {
    this.guard(expectNamespace, 'changed');
    return this.req('POST', 'resources/rules', script, { upsert: 'true' }, expectNamespace);
  }
}
