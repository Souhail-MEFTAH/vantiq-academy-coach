#!/usr/bin/env node
/**
 * Sync the VantiqAcademy project between the namespace and disk.
 *
 *   node tools/sync.mjs pull            write every project resource to VantiqAcademy/<resource>/... (shallow, one file each)
 *   node tools/sync.mjs project         upsert the project definition from tools/project-manifest.json
 *
 * File layout follows the VIA project-files rules: the package becomes folders,
 * procedures are .vail files named <Service>_<proc>.vail, compound ids append _<part>.
 * Generated resources (GenAI bridge procedures) are not written.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as v from './vantiq.mjs';

const ROOT = path.join(v.REPO_ROOT, v.PROJECT_NAME);
const MANIFEST = path.join(v.REPO_ROOT, 'tools', 'project-manifest.json');

const STRIP = ['_id', 'ars_createdAt', 'ars_createdBy', 'ars_modifiedAt', 'ars_modifiedBy', 'ars_namespace', 'compilerOCC', 'resourceBinding', 'storageName', 'events', 'namespace'];

function splitPkg(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? ['', name] : [name.slice(0, i), name.slice(i + 1)];
}

function fileFor(resource, id, obj) {
  if (resource === 'procedures') {
    const svc = obj.serviceName;
    const [pkg, simple] = splitPkg(svc || obj.name);
    const base = svc ? `${simple}_${obj.name}` : simple;
    return path.join(ROOT, 'procedures', ...pkg.split('.'), `${base}.vail`);
  }
  if (resource === 'genaiflows') {
    const [pkg, simple] = splitPkg(obj.serviceName || obj.name);
    const base = obj.serviceName ? `${simple}_${obj.name}` : simple;
    return path.join(ROOT, 'genaiflows', ...pkg.split('.'), `${base}.json`);
  }
  if (resource === 'documents') return path.join(ROOT, 'documents', ...id.split('/'));
  if (resource === 'secrets') return path.join(ROOT, 'secrets', `${id}.json`);
  const [pkg, simple] = splitPkg(id);
  return path.join(ROOT, resource, ...pkg.split('.').filter(Boolean), `${simple}.json`);
}

// GenAI flows: the platform compiles these from `assembly`; never author them.
const STRIP_FLOW = ['runtimeVersion', 'vailErrors', 'script', 'imports', 'referencedComponentVersions', 'computedTaskTypes'];

function clean(obj) {
  const o = { ...obj };
  for (const k of STRIP) delete o[k];
  if (o.assembly) for (const k of STRIP_FLOW) delete o[k];
  if (o.properties) {
    o.properties = Object.fromEntries(Object.entries(o.properties).filter(([, p]) => !p.system));
  }
  return o;
}

async function pull() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  let n = 0;
  for (const ref of manifest.resources) {
    const [, resource, ...rest] = ref.split('/');
    const id = rest.join('/');
    const r = resource.replace(/^system\./, '');
    const obj = await v.selectOne(r, id);
    if (!obj) {
      console.log(`  ✗ missing on server: ${ref}`);
      continue;
    }
    if (obj.ars_properties?.isGenerated) continue;
    const file = fileFor(r, id, obj);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (r === 'procedures') {
      fs.writeFileSync(file, obj.script.endsWith('\n') ? obj.script : obj.script + '\n');
    } else if (r === 'secrets') {
      const s = clean(obj);
      delete s.secret; // never write secret values to disk
      fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
    } else if (r === 'documents') {
      continue; // document bytes are authored locally and uploaded; nothing to pull
    } else {
      fs.writeFileSync(file, JSON.stringify(clean(obj), null, 2) + '\n');
    }
    n++;
  }
  console.log(`  ✓ wrote ${n} resource files under ${path.relative(v.REPO_ROOT, ROOT)}/`);
}

async function upsertProject() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const existing = await v.selectOne('projects', v.PROJECT_NAME);
  // Arrays and nested objects are replaced, not merged: carry over IDE-added entry fields.
  const prior = new Map((existing?.resources || []).map((e) => [e.resourceReference, e]));
  const resources = manifest.resources.map((ref) => prior.get(ref) || { resourceReference: ref });
  const body = {
    name: v.PROJECT_NAME,
    type: 'dev',
    options: { ...(existing?.options || {}), description: manifest.description },
    resources,
    ars_properties: { ...(existing?.ars_properties || {}), importedProject: true },
  };
  const res = await v.upsert('projects', body);
  const stored = await v.selectOne('projects', v.PROJECT_NAME);
  const file = path.join(ROOT, 'projects', `${v.PROJECT_NAME}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(clean(stored), null, 2) + '\n');
  console.log(`  ✓ project ${v.PROJECT_NAME}: ${resources.length} resources (v${res?.ars_version ?? stored?.ars_version})`);
}

const cmd = process.argv[2];
try {
  if (cmd === 'pull') await pull();
  else if (cmd === 'project') await upsertProject();
  else console.log('usage: sync.mjs pull | project');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
