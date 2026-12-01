/**
 * Platform client: REST calls made with the learner's own IDE session (same origin).
 * The token is read at call time from the IDE frame and never leaves this browser except to
 * this Vantiq server.
 */
import type { IdeFrame } from './frame';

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
    const url = new URL(`/api/v1/${path}`, location.origin);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const res = await fetch(url.toString(), {
      method,
      credentials: 'omit',
      // Same headers the IDE sends: without X-Target-Namespace the token targets the home namespace.
      headers: { Authorization: `Bearer ${token}`, 'X-Target-Namespace': ns, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const msg = Array.isArray(parsed) && parsed[0] && (parsed[0] as any).message ? (parsed[0] as any).message : `HTTP ${res.status}`;
      throw new PlatformError(msg, res.status, parsed);
    }
    return parsed;
  }

  /** One resource instance, or null when it does not exist. */
  async get(kind: string, id: string): Promise<any | null> {
    try {
      return await this.req('GET', `resources/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`);
    } catch (e) {
      if (e instanceof PlatformError && (e.status === 404 || (e.status === 400 && /not be found|not found/i.test(e.message)))) return null;
      throw e;
    }
  }

  /** Run a procedure. `namespace` pins the target (the coach lives in the Academy namespace). */
  execute(procedure: string, params: Record<string, unknown>, namespace?: string): Promise<any> {
    return this.req('POST', `resources/procedures/${procedure}`, params, undefined, namespace);
  }

  /** Delete one resource instance in the namespace the IDE is in now, and only there. */
  remove(kind: string, id: string, expectNamespace: string): Promise<any> {
    const ns = this.frame.namespace();
    if (ns !== expectNamespace) return Promise.reject(new PlatformError(`The IDE switched to ${ns}; nothing was deleted`, 409, null));
    return this.req('DELETE', `resources/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, undefined, undefined, ns);
  }
}
