/*
 * Export LearnDash's published Vantiq Academy courses as the ground truth of tools/check-portal.mjs.
 *
 * Run it in the browser's developer console on https://community.vantiq.com/ while signed in with a role that may read
 * LearnDash's REST API (an administrator or a course editor). It only reads (GET requests with the session's REST nonce).
 * It prints the text and, where the console has copy(), puts it on the clipboard: save it as content/portal/learndash.txt.
 * It also keeps {text, sha256} in window.learndashExport. The SHA-256 covers what the coach mirrors: the course, lesson
 * and topic lines with their video ids, not the videos' frame titles, blank lines or the "//" line with the export date.
 * tools/weekly.mjs --learndash sha256:<hex> compares it with the saved export.
 *
 * Per course ("# slug | title | category"): its lessons ("L | title") and topics ("T | title") in builder order, with
 * their embedded videos (" | V<vimeo id>~<frame title> ; Y<youtube id>~<frame title>"). Quizzes, unpublished steps,
 * unpublished courses and the courses in SKIP are left out.
 */
(async () => {
  const SKIP = /security-training|-(jp|ko)$/; // employee training; the Japanese and Korean copies of English courses
  const nonce = (await (await fetch('/wp-admin/admin-ajax.php?action=rest-nonce', { credentials: 'include' })).text()).trim();
  if (!/^[0-9a-f]{10}$/.test(nonce)) throw new Error('No REST nonce: sign in to the portal first.');
  const get = async (u) => {
    const r = await fetch(u, { credentials: 'include', headers: { 'X-WP-Nonce': nonce } });
    if (!r.ok) throw new Error(`${r.status} ${u}`);
    return r.json();
  };
  // The catalog's category of each course (the card's first label).
  const catalog = new DOMParser().parseFromString(await (await fetch('/academy-courses/?x=1', { credentials: 'include' })).text(), 'text/html');
  const category = Object.fromEntries([...catalog.querySelectorAll('a[href*="/courses/"]')].map((a) => [a.href.split('/courses/')[1].replace(/\/$/, ''), [...a.querySelectorAll('*')].filter((e) => !e.children.length).map((e) => e.textContent.trim()).filter(Boolean)[0] || '']));
  const order = Object.keys(category);
  const videos = (html) => {
    const out = [];
    for (const m of html.matchAll(/<iframe[^>]*>/gi)) {
      const src = (m[0].match(/src="([^"]+)"/) || [])[1] || '';
      const title = ((m[0].match(/title="([^"]*)"/) || [])[1] || '').replace(/&amp;/g, '&');
      const v = src.match(/player\.vimeo\.com\/video\/(\d+)/);
      const y = src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/);
      if (v) out.push(`V${v[1]}~${title}`);
      else if (y) out.push(`Y${y[1]}~${title}`);
    }
    return out;
  };
  const courses = (await get('/wp-json/ldlms/v2/sfwd-courses?per_page=100&context=edit&_fields=id,slug,status,title')).filter((c) => c.status === 'publish' && !SKIP.test(c.slug));
  courses.sort((a, b) => (order.indexOf(a.slug) + 1 || 999) - (order.indexOf(b.slug) + 1 || 999));
  const lines = [`// LearnDash's published Vantiq Academy courses, exported on ${new Date().toISOString().slice(0, 10)} with tools/learndash-export.js (read-only). Checked by tools/check-portal.mjs.`];
  for (const c of courses) {
    const steps = (await get(`/wp-json/ldlms/v2/sfwd-courses/${c.id}/steps?type=l`)).filter((s) => /^sfwd-(lessons|topic):/.test(s));
    const posts = {};
    for (const type of ['sfwd-lessons', 'sfwd-topic']) {
      const ids = steps.filter((s) => s.startsWith(`${type}:`)).map((s) => s.split(':')[1]);
      for (let i = 0; i < ids.length; i += 50)
        for (const p of await get(`/wp-json/ldlms/v2/${type}?include=${ids.slice(i, i + 50).join(',')}&per_page=100&status=any&context=edit&_fields=id,status,title,content`)) posts[p.id] = p;
    }
    lines.push(`# ${c.slug} | ${(c.title?.raw || '').replace(/&amp;/g, '&')} | ${category[c.slug] || ''}`);
    for (const s of steps) {
      const [type, id] = s.split(':');
      const p = posts[id];
      if (!p || p.status !== 'publish') continue;
      const refs = videos(p.content?.raw || '');
      lines.push(`${type === 'sfwd-topic' ? 'T' : 'L'} | ${(p.title?.raw || '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()}${refs.length ? ` | ${refs.join(' ; ')}` : ''}`);
    }
  }
  const text = lines.join('\n') + '\n';
  const body = text
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('//'))
    .map((l) => l.replace(/~.*?(?= ; [VY][\w-]+~|$)/g, ''))
    .join('\n');
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  window.learndashExport = { text, sha256 };
  if (typeof copy === 'function') copy(text);
  console.log(text);
  return `${courses.length} courses, ${lines.length - 1} lines, sha256 ${sha256}${typeof copy === 'function' ? ' (copied to the clipboard)' : ''}`;
})();
