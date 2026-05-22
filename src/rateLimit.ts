export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

// In-memory fallback for local dev when KV is unavailable
const memoryStore = new Map<string, { count: number; expires: number }>();

function todayKey(userId: string): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  return `rate:${userId}:${yyyy}-${mm}-${dd}`;
}

function secondsUntilMidnight(): number {
  const now = new Date();
  const midnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  return Math.ceil((midnight.getTime() - now.getTime()) / 1000);
}

async function checkKvRateLimit(
  kv: KVNamespace,
  userId: string,
  dailyLimit: number,
): Promise<RateLimitResult> {
  const key = todayKey(userId);
  const raw = await kv.get(key);
  const current = raw ? parseInt(raw, 10) : 0;

  if (current >= dailyLimit) {
    return { allowed: false, retryAfterSeconds: secondsUntilMidnight() };
  }

  await kv.put(key, String(current + 1), { expirationTtl: 86400 });
  return { allowed: true };
}

function checkMemoryRateLimit(userId: string, dailyLimit: number): RateLimitResult {
  const key = todayKey(userId);
  const entry = memoryStore.get(key);
  const now = Date.now();

  if (entry && entry.expires > now) {
    if (entry.count >= dailyLimit) {
      return { allowed: false, retryAfterSeconds: secondsUntilMidnight() };
    }
    entry.count++;
    return { allowed: true };
  }

  memoryStore.set(key, {
    count: 1,
    expires: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).getTime(),
  });
  return { allowed: true };
}

export async function checkRateLimit(
  kv: KVNamespace | undefined,
  userId: string,
  dailyLimit: number,
): Promise<RateLimitResult> {
  if (kv) {
    return checkKvRateLimit(kv, userId, dailyLimit);
  }
  return checkMemoryRateLimit(userId, dailyLimit);
}
