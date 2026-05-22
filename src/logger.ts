export interface LogEntry {
  userId: string;
  mode: string;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  costUsdEstimate: number;
}

// GPT-4o pricing: $2.50/1M input tokens, $10/1M output tokens
const COST_PER_INPUT_TOKEN = 0.0025 / 1000;
const COST_PER_OUTPUT_TOKEN = 0.01 / 1000;

export function estimateCost(tokensIn: number, tokensOut: number): number {
  return tokensIn * COST_PER_INPUT_TOKEN + tokensOut * COST_PER_OUTPUT_TOKEN;
}

export async function logAnalysis(db: D1Database | undefined, entry: LogEntry): Promise<void> {
  if (!db) {
    console.log('[proxy-log]', JSON.stringify(entry));
    return;
  }
  await db
    .prepare(
      `INSERT INTO analysis_logs (user_id, mode, latency_ms, tokens_in, tokens_out, cost_usd_estimate)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entry.userId,
      entry.mode,
      entry.latencyMs,
      entry.tokensIn,
      entry.tokensOut,
      entry.costUsdEstimate,
    )
    .run();
}
