const gateway = 'https://ai-gateway.vercel.sh/v1';
const model = 'reflection/beam-free';
let priceCheck;

async function verifyFreeModel() {
  if (priceCheck && Date.now() < priceCheck.until) return priceCheck.result;
  const result = (async () => {
    const response = await fetch(`${gateway}/models`, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return false;
    const list = await response.json();
    const pricing = list.data?.find((item) => item.id === model && item.type === 'language')?.pricing;
    return pricing?.input === '0' && pricing.output === '0' && !pricing.varies_by_provider;
  })().catch(() => false);
  priceCheck = { until: Date.now() + 30000, result };
  return result;
}

function problem(code) {
  return Object.assign(new Error(code), { code });
}

export async function generateConversation(chat, prompt, request) {
  const credential = process.env.AI_GATEWAY_API_KEY || request.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
  if (typeof credential !== 'string' || !credential) throw problem('AUTH_REQUIRED');
  if (!(await verifyFreeModel())) throw problem('FREE_MODEL_UNAVAILABLE');

  const response = await fetch(`${gateway}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      model,
      max_tokens: 650,
      messages: [{ role: 'system', content: prompt }, ...chat.turns],
    }),
  });
  const json = await response.json();
  if (!response.ok) {
    if ([401, 402, 403].includes(response.status)) throw problem('AUTH_REQUIRED');
    if (response.status === 429) throw problem('BUSY');
    throw problem('UNAVAILABLE');
  }
  const content = json.choices?.[0]?.message?.content;
  const answer = typeof content === 'string' ?
    content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() : '';
  if (!answer || /<\/?think>/i.test(answer)) throw problem('UNAVAILABLE');
  return answer.slice(0, 1800);
}
