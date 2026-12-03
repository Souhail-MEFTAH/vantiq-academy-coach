#!/usr/bin/env node
/**
 * Deploy the coach's resources from the VantiqAcademy/ tree to the Vantiq namespace.
 *
 *   node tools/deploy.mjs proc <file.vail> [...]     upsert VAIL procedures, report vailErrors
 *   node tools/deploy.mjs res <resource> <file.json>  upsert any metadata resource from JSON
 *   node tools/deploy.mjs iface <ServiceName>         rebuild a service's interface from its public procedures
 *   node tools/deploy.mjs doc <docName> <file> [mime] upload a document (multipart; filename sets the name)
 *
 * Every write prints a one-line result; compile errors are printed in full and
 * make the process exit non-zero.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as v from './vantiq.mjs';

const [cmd, ...args] = process.argv.slice(2);
let failed = false;

function errorsOf(obj) {
  const errs = (obj && obj.vailErrors) || [];
  return errs.filter((e) => (e.severity || 'ERROR') === 'ERROR');
}

function printErrors(label, script, errs) {
  failed = true;
  console.log(`  ✗ ${label}: ${errs.length} compile error(s)`);
  for (const e of errs) {
    const start = e.location?.start ?? null;
    // startPosition.line is 0-based; print 1-based lines like the IDE.
    const zero = e.location?.startPosition?.line;
    const line = typeof zero === 'number' ? zero + 1 : script && start !== null ? script.slice(0, start).split('\n').length : '?';
    const msg = typeof e.error === 'object' && e.error ? e.error.message : e.error || e.message || JSON.stringify(e);
    console.log(`    line ${line}: ${msg}`);
  }
}

async function deployProc(file) {
  const script = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  let res;
  try {
    res = await v.request('POST', 'resources/procedures', { body: script, query: { upsert: 'true' } });
  } catch (e) {
    failed = true;
    console.log(`  ✗ ${path.basename(file)}: ${e.message}`);
    return;
  }
  const name = res?.serviceName ? `${res.serviceName}.${res.name}` : res?.name || path.basename(file);
  // vailErrors on the write response can lag; re-read the stored procedure.
  const stored = await v.selectOne('procedures', name);
  const errs = errorsOf(stored || res);
  if (errs.length) printErrors(name, script, errs);
  else console.log(`  ✓ ${name} (v${stored?.ars_version ?? res?.ars_version})`);
}

async function deployRes(resource, file) {
  const body = JSON.parse(fs.readFileSync(file, 'utf8'));
  try {
    const res = await v.upsert(resource, body);
    const errs = errorsOf(res);
    if (errs.length) printErrors(body.name, null, errs);
    else console.log(`  ✓ ${resource} ${body.name} (v${res?.ars_version})`);
    return res;
  } catch (e) {
    failed = true;
    console.log(`  ✗ ${resource} ${body.name}: ${e.message}`);
    return null;
  }
}

/**
 * The service interface must list every public procedure, or the whole
 * service fails to bind (and GenAI tools cannot resolve the procedure).
 */
async function rebuildInterface(serviceName) {
  const procs = await v.select('procedures', { where: { serviceName } });
  const svc = (await v.selectOne('services', serviceName)) || { name: serviceName };
  const publicProcs = procs.filter((p) => !p.isPrivate && !(p.ars_properties && p.ars_properties.isGenerated && p.isPrivate));
  const iface = publicProcs
    .map((p) => ({
      name: p.name,
      description: p.description || '',
      parameters: (p.parameters || []).map((q) => ({
        name: q.name,
        type: q.type,
        multi: !!q.multi,
        required: !!q.required,
        description: q.description || '',
      })),
      returnType: p.returnType ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const next = { ...svc, interface: iface };
  for (const k of ['_id', 'ars_createdAt', 'ars_createdBy', 'ars_modifiedAt', 'ars_modifiedBy', 'vailErrors']) delete next[k];
  const res = await v.upsert('services', next);
  const stored = await v.selectOne('services', serviceName);
  const errs = errorsOf(stored);
  if (errs.length) printErrors(serviceName, null, errs);
  else console.log(`  ✓ ${serviceName} interface: ${iface.map((i) => i.name).join(', ')} (v${res?.ars_version})`);
}

async function deployDoc(docName, file, mime) {
  const content = fs.readFileSync(file);
  const type = mime || (file.endsWith('.html') ? 'text/html' : file.endsWith('.json') ? 'application/json' : file.endsWith('.md') ? 'text/markdown' : 'text/plain');
  const res = await v.uploadDocument(docName, content, type);
  const local = content.toString('utf8').length;
  console.log(`  ✓ document ${docName} (${res.contentSize} chars on server, ${local} local, v${res.ars_version})`);
}

try {
  if (cmd === 'proc') for (const f of args) await deployProc(f);
  else if (cmd === 'res') await deployRes(args[0], args[1]);
  else if (cmd === 'iface') for (const s of args) await rebuildInterface(s);
  else if (cmd === 'doc') await deployDoc(args[0], args[1], args[2]);
  else {
    console.log('usage: deploy.mjs proc <file.vail>... | res <resource> <file.json> | iface <Service>... | doc <name> <file> [mime]');
    process.exit(2);
  }
} catch (e) {
  console.error(e.message);
  failed = true;
}
// Set the code rather than calling process.exit(): an abrupt exit with open
// fetch sockets trips a libuv assertion on Windows.
process.exitCode = failed ? 1 : 0;
