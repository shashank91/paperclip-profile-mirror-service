import { validateCognitoJwt } from './auth';
import { checkRateLimit } from './rateLimit';
import { callOpenAI } from './openai';
import { logAnalysis, estimateCost } from './logger';

export interface Env {
  RATE_LIMIT?: KVNamespace;
  DB?: D1Database;
  OPENAI_API_KEY: string;
  COGNITO_USER_POOL_ID: string;
  AWS_REGION: string;
  DAILY_RATE_LIMIT?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/v1/analyze') {
      return handleAnalyze(request, env);
    }

    return json({ error: 'not_found' }, 404);
  },
};

async function handleAnalyze(request: Request, env: Env): Promise<Response> {
  // 1. Parse & validate body
  let body: { imageBase64?: string; mode?: string; idToken?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const { imageBase64, mode, idToken } = body;
  if (!imageBase64 || !mode || !idToken) {
    return json({ error: 'missing_fields', message: 'imageBase64, mode, and idToken are required' }, 400);
  }

  const validModes = ['PROFESSIONAL', 'SOCIAL', 'DATING'];
  if (!validModes.includes(mode)) {
    return json({ error: 'invalid_mode', message: `mode must be one of: ${validModes.join(', ')}` }, 400);
  }

  // 2. Validate Cognito JWT
  let userId: string;
  try {
    const claims = await validateCognitoJwt(idToken, env.AWS_REGION, env.COGNITO_USER_POOL_ID);
    userId = claims.sub;
  } catch (err) {
    return json({ error: 'unauthorized', message: (err as Error).message }, 401);
  }

  // 3. Rate limit
  const dailyLimit = parseInt(env.DAILY_RATE_LIMIT ?? '10', 10);
  const rl = await checkRateLimit(env.RATE_LIMIT, userId, dailyLimit);
  if (!rl.allowed) {
    return json(
      {
        error: 'rate_limit_exceeded',
        message: 'Daily limit reached. Try again tomorrow.',
        retryAfterSeconds: rl.retryAfterSeconds,
      },
      429,
    );
  }

  // 4. Call OpenAI
  const startMs = Date.now();
  let openAIResult: Awaited<ReturnType<typeof callOpenAI>>;
  try {
    openAIResult = await callOpenAI(imageBase64, mode, env.OPENAI_API_KEY);
  } catch (err) {
    return json({ error: 'upstream_error', message: (err as Error).message }, 502);
  }
  const latencyMs = Date.now() - startMs;

  // 5. Log to D1 (fire-and-forget — don't block the response)
  const { tokensIn, tokensOut } = {
    tokensIn: openAIResult.usage.prompt_tokens,
    tokensOut: openAIResult.usage.completion_tokens,
  };
  void logAnalysis(env.DB, {
    userId,
    mode,
    latencyMs,
    tokensIn,
    tokensOut,
    costUsdEstimate: estimateCost(tokensIn, tokensOut),
  }).catch(() => {
    // Logging failures must never break the response
  });

  // 6. Return parsed content
  return json(openAIResult.content);
}
