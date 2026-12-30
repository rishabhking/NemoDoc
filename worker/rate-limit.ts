type Bucket = { tokens: number; updated: number }

export class TokenBucket {
  private buckets = new Map<string, Bucket>()
  private swept = 0

  constructor(private burst: number, private refillMs: number) {}

  // Zero means the request spent one token. A positive value is seconds until retry.
  take(key: string, now = Date.now()) {
    const refillWindow = this.burst * this.refillMs
    if (now - this.swept >= Math.max(60_000, refillWindow)) {
      for (const [id, bucket] of this.buckets) {
        if (now - bucket.updated >= refillWindow) this.buckets.delete(id)
      }
      this.swept = now
    }
    const bucket = this.buckets.get(key) ?? { tokens: this.burst, updated: now }
    bucket.tokens = Math.min(this.burst, bucket.tokens + Math.max(0, now - bucket.updated) / this.refillMs)
    bucket.updated = now
    this.buckets.set(key, bucket)
    if (bucket.tokens < 1) return Math.max(1, Math.ceil((1 - bucket.tokens) * this.refillMs / 1000))
    bucket.tokens--
    return 0
  }
}
