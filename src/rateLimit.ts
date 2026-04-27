export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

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

export async function checkRateLimit(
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

  // Increment and set TTL so the key expires at midnight UTC + buffer.
  await kv.put(key, String(current + 1), { expirationTtl: 86400 });
  return { allowed: true };
}
