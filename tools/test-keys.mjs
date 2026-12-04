// Checks what the coach keeps out of its model's sight (shell/src/coach/keys.ts). Made-up keys only: node tools/test-keys.mjs
import { hasKey, hideKeys } from '../shell/src/coach/keys.ts';

const A = 'aB3'.repeat(20);
let failed = 0;
const test = (name, ok) => {
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
};
for (const [name, key] of Object.entries({ OpenAI: `sk-proj-${A}`, 'old OpenAI': `sk-${A.slice(0, 48)}`, Anthropic: `sk-ant-api03-${A}_x-y`, Tavily: `tvly-dev-${A.slice(0, 32)}`, 'Vantiq token': `${A.slice(0, 41)}_-=`, AWS: 'AKIAABCDEFGHIJKLMNOP', GitHub: `ghp_${A.slice(0, 36)}`, JWT: `eyJ${A.slice(0, 20)}.${A.slice(0, 30)}.${A.slice(0, 30)}` })) {
  test(`${name}: noticed in a sentence`, hasKey(`my key is ${key}, is that right?`) && hideKeys(`my key is ${key}, is that right?`) === 'my key is (hidden), is that right?');
  test(`${name}: at the start of a line in JSON`, !hideKeys(JSON.stringify({ a: `key:\n${key}` })).includes(key));
  test(`${name}: JSON stays JSON`, JSON.parse(hideKeys(JSON.stringify({ a: `var k = "${key}"\n`, b: 1 }))).a === 'var k = "(hidden)"\n');
}
for (const text of ['Why does my.souhail.averageOf not compile?', 'var ref = "@secrets(my.souhail.OpenAIKey)"', 'openai/gpt-5.4-mini', crypto.randomUUID(), 'a task-force-that-sk-ips', 'https://dev.vantiq.com/ui/docs/NS/sm_Training_Playground/coach/index.html', 'sk-…'])
  test(`left alone: ${text.slice(0, 60)}`, !hasKey(text));
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
