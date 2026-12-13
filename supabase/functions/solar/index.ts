import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders } from '../_shared/cors.ts'

// Upstage Solar 호출 프록시.
// 흐름: 입력 확인 → 호출자 확인(로그인 사용자 id, 없으면 IP 해시) → 호출 횟수 확인(solar_check_rate) → Solar 호출
// - 횟수 기록 테이블·RPC 는 supabase/solar-rate-limit.sql. 이 함수보다 먼저 실행해야 한다.
// - 질문·답변 내용과 원문 IP 는 저장하지 않는다.

const MODEL = 'solar-1-mini-chat'
const MAX_TOKENS = 2000

const USER_PER_DAY = 200      // 로그인 사용자 1명의 24시간 상한
const GUEST_PER_DAY = 60      // 비로그인 IP 1개의 24시간 상한 (뉴스 탭 7개를 처음 다 열면 35회)
const GLOBAL_PER_DAY = 3000   // 전체 24시간 상한 — 비용 상한 역할

const MAX_MESSAGES = 20       // 대화가 길면 최근 것만 보낸다
const MAX_SYSTEM_CHARS = 12000
const MAX_TOTAL_CHARS = 30000

const LIMIT_MESSAGE = '오늘 쓸 수 있는 AI 사용 횟수를 다 썼어요. 내일 다시 이용해 주세요.'

type Message = { role: 'user' | 'assistant'; content: string }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// 입력 확인. 통과하면 Solar 에 보낼 값, 아니면 오류 문자열.
function parseInput(body: unknown): { system: string; messages: Message[] } | string {
  if (!body || typeof body !== 'object') return '요청 형식이 올바르지 않아요.'
  const { system, messages } = body as { system?: unknown; messages?: unknown }

  if (typeof system !== 'string' || system.length === 0) return 'system 이 필요해요.'
  if (system.length > MAX_SYSTEM_CHARS) return 'system 이 너무 길어요.'
  if (!Array.isArray(messages) || messages.length === 0) return 'messages 가 필요해요.'

  const clean: Message[] = []
  for (const m of messages) {
    const role = (m as { role?: unknown })?.role
    const content = (m as { content?: unknown })?.content
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') {
      return 'messages 형식이 올바르지 않아요.'
    }
    clean.push({ role, content })
  }

  // 최근 것만 남기되, 첫 메시지는 user 로 시작하게 한다
  const recent = clean.slice(-MAX_MESSAGES)
  while (recent.length > 0 && recent[0].role !== 'user') recent.shift()
  if (recent.length === 0) return 'user 메시지가 필요해요.'

  const total = system.length + recent.reduce((n, m) => n + m.content.length, 0)
  if (total > MAX_TOTAL_CHARS) return '요청이 너무 길어요.'

  return { system, messages: recent }
}

async function hmacHex(key: string, value: string): Promise<string> {
  const k = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(value))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// 로그인 사용자면 'u:<id>', 아니면 'ip:<HMAC>'.
// 공개(anon) 키만 붙은 요청은 사용자가 없으므로 IP 기준으로 센다.
async function callerKey(req: Request, supabaseUrl: string, anonKey: string, secret: string) {
  const authHeader = req.headers.get('Authorization')
  if (authHeader) {
    const client = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    })
    const { data } = await client.auth.getUser()
    if (data?.user?.id) return { key: `u:${data.user.id}`, perDay: USER_PER_DAY }
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')
    || 'unknown'
  return { key: `ip:${await hmacHex(secret, ip)}`, perDay: GUEST_PER_DAY }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return json({ error: 'POST 만 받아요.' }, 405)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const apiKey = Deno.env.get('SOLAR_API_KEY')

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return json({ error: '요청 형식이 올바르지 않아요.' }, 400)
    }
    const input = parseInput(body)
    if (typeof input === 'string') return json({ error: input }, 400)

    // 호출 횟수 확인 — 실패하면 LLM 을 부르지 않는다 (fail closed)
    const caller = await callerKey(req, supabaseUrl, anonKey, serviceRoleKey)
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
    const { data: rate, error: rateError } = await admin.rpc('solar_check_rate', {
      p_caller_key: caller.key,
      p_per_day: caller.perDay,
      p_global_per_day: GLOBAL_PER_DAY,
    })
    if (rateError) {
      console.error('solar_check_rate:', rateError.message)
      return json({ error: '잠시 후 다시 시도해 주세요.' }, 503)
    }
    const row = Array.isArray(rate) ? rate[0] : rate
    if (!row?.allowed) {
      return json({ error: 'rate_limited', reason: row?.reason ?? 'caller', content: LIMIT_MESSAGE }, 429)
    }

    if (!apiKey) {
      console.error('SOLAR_API_KEY 가 없음')
      return json({ error: '잠시 후 다시 시도해 주세요.' }, 503)
    }

    const response = await fetch('https://api.upstage.ai/v1/solar/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: input.system },
          ...input.messages,
        ],
        temperature: 0.7,
        max_tokens: MAX_TOKENS,
      }),
    })

    if (!response.ok) {
      console.error(`solar upstream: ${response.status}`)
      return json({ error: '잠시 후 다시 시도해 주세요.' }, 502)
    }

    const data = await response.json()
    const content = data.choices?.[0]?.message?.content ?? '응답을 가져올 수 없어요.'
    return json({ content })
  } catch (error) {
    console.error('solar:', error instanceof Error ? error.message : error)
    return json({ error: '잠시 후 다시 시도해 주세요.' }, 500)
  }
})
