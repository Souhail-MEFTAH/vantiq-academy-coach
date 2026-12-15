/**
 * What a coach turn costs, from the token counts in its stats (Coach.turn's `stats`, or a CoachTurnStats record).
 * Used by tools/verify.mjs (evals) and tools/weekly.mjs (the week's digest).
 */

// USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing.md (read 2026-12-14).
// cacheWrite is the 5-minute rate; Haiku 5.5 prompts over 100,000 tokens cost more (not modelled).
export const PRICES = {
  'claude-opus-5-5': { in: 4, cacheWrite: 5, cacheRead: 0.2, out: 20 },
  'claude-sonnet-5-5': { in: 2, cacheWrite: 2.5, cacheRead: 0.1, out: 10 },
  'claude-haiku-5-5': { in: 0.1, cacheWrite: 0.125, cacheRead: 0.01, out: 0.5 },
};

/**
 * Dollars for a turn's stats: uncached input at the input rate, cache writes and reads at theirs, output (thinking
 * included). `model` may carry the LLM resource's provider prefix ("anthropic/claude-opus-5-5"). Null when unknown.
 */
export function costOf(stats, model) {
  const p = PRICES[String(model || '').replace(/^anthropic\//, '')];
  if (!stats || !p) return null;
  const uncached = Math.max(0, (stats.inputTokens || 0) - (stats.cacheRead || 0) - (stats.cacheWrite || 0));
  return (uncached * p.in + (stats.cacheWrite || 0) * p.cacheWrite + (stats.cacheRead || 0) * p.cacheRead + (stats.outputTokens || 0) * p.out) / 1e6;
}
