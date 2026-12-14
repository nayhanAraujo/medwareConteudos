const pendingBilling = new WeakSet();
// Only SDK RunResult metadata is exported. Never serialize result/error/prompt.
const safe = (value, limit = 160) => typeof value === 'string' && value.length <= limit && !value.includes('://') && /^[A-Za-z0-9][A-Za-z0-9._:/+-]*$/.test(value) ? value : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
export function cursorUsage(result, billedUsage) {
  const u = result?.usage ?? billedUsage?.usage;
  // SDK UsageCost.chargedCents is documented USD cents actually charged, not rawCostCents.
  const cents = billedUsage?.cost?.chargedCents;
  const chargedCents = typeof cents === 'number' && Number.isFinite(cents) && cents >= 0 ? cents : null;
  return {
    model: safe(result?.model?.id, 120), providerResponseId: safe(result?.requestId ?? result?.id),
    inputTokens: count(u?.inputTokens), outputTokens: count(u?.outputTokens), totalTokens: count(u?.totalTokens),
    cachedInputTokens: count(u?.cacheReadTokens), reasoningTokens: count(u?.reasoningTokens),
    actualCost: null, chargedCents, currency: chargedCents === null ? null : 'USD',
    outcome: result?.status === 'finished' ? 'Succeeded' : result?.status === 'cancelled' ? 'Cancelled' : 'Failed'
  };
}
export async function withUsage(action, write = line => process.stderr.write(line + '\n')) {
  write('AI_USAGE_STARTED');
  let emitted = false;
  const report = async (result, dedicatedAgent) => {
    if (emitted) return;
    emitted = true;
    let billedUsage;
    // Every caller creates a fresh agent for exactly one attempt: aggregate billing cannot include other runs.
    if (typeof dedicatedAgent?.getUsage === 'function') {
      // A cancellation during the optional billing query must preserve the completed run metadata.
      write('AI_USAGE_RESULT:' + JSON.stringify(cursorUsage(result)));
      let timer;
      try {
        billedUsage = await Promise.race([dedicatedAgent.getUsage(), new Promise(resolve => { timer = setTimeout(() => { pendingBilling.add(dedicatedAgent); resolve(); }, 2000); })]);
      } catch { /* Missing/late billing must not fail the provider operation. */ }
      finally { clearTimeout(timer); }
    }
    write('AI_USAGE:' + JSON.stringify(cursorUsage(result, billedUsage)));
  };
  try { return await action(report); }
  finally { await report(null); }
}

export async function disposeUsageAgent(agent) {
  if (!agent || typeof agent[Symbol.asyncDispose] !== 'function') return;
  if (!pendingBilling.has(agent)) { await agent[Symbol.asyncDispose](); return; }
  // GetUsageOptions in SDK 1.0.40 has no AbortSignal. Bound cleanup after a timed-out billing request.
  let timer;
  try { await Promise.race([agent[Symbol.asyncDispose](), new Promise(resolve => { timer = setTimeout(resolve, 500); })]); }
  finally { clearTimeout(timer); }
}
export function finishBridge() {
  // CLI only: flush both pipes before exiting, so an SDK HTTP handle cannot retain the child process.
  process.stdout.write('', () => process.stderr.write('', () => process.exit(process.exitCode ?? 0)));
}
