// POST /api/ai: 브라우저가 만든 Claude 요청에 Cloudflare에 저장한 API 키를 붙여 전달한다. 내용은 저장하지 않는다.
// 필요한 secret: ANTHROPIC_API_KEY, ACCESS_CODE(아무나 키를 쓰지 못하게 막는 접속 코드)
const MAX_BODY = 12_000_000; // 근무표 사진(최대 4장, base64)까지 담는다
const fail = (status, message) => Response.json({ error: { message } }, { status });

async function sameCode(a, b) {
  const hash = v => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return crypto.subtle.timingSafeEqual(await hash(a), await hash(b));
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/ai') return new Response('Not found', { status: 404 });
    if (request.method !== 'POST') return fail(405, 'POST만 사용할 수 있어요');
    if (!env.ANTHROPIC_API_KEY || !env.ACCESS_CODE) return fail(500, 'Cloudflare에 ANTHROPIC_API_KEY와 ACCESS_CODE를 설정해 주세요');
    if (!await sameCode(request.headers.get('x-access-code') || '', encodeURIComponent(env.ACCESS_CODE))) return fail(401, '접속 코드가 맞지 않아요');
    const raw = await request.text();
    if (raw.length > MAX_BODY) return fail(413, '보낸 내용이 너무 커요');
    let q;
    try { q = JSON.parse(raw); } catch (e) { return fail(400, '요청 형식이 잘못됐어요'); }
    if (!q || typeof q !== 'object') return fail(400, '요청 형식이 잘못됐어요');
    // 도구는 브라우저가 실행하는 것만 받는다. type이 있는 도구(웹 검색 등)는 서버에서 실행돼 따로 비용이 든다
    const tools = Array.isArray(q.tools) ? q.tools.filter(t => t && !t.type) : undefined;
    // 비용에 영향을 주는 모델과 길이는 여기서 정한다
    const body = { model: 'claude-sonnet-5-5', max_tokens: 16000, fallbacks: 'default', system: q.system, tools, messages: q.messages, output_config: q.output_config };
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
      body: JSON.stringify(body)
    });
    // 401은 접속 코드 오류를 뜻하므로 키 오류와 구분한다
    if (res.status === 401) return fail(502, 'Cloudflare에 저장한 Claude API 키가 올바르지 않아요');
    return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
};
