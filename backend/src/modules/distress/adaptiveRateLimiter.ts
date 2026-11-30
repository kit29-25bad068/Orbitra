import { AppError } from '../../lib/errors.js';

export interface AdaptiveRateLimiterOptions {
  windowMs?: number;
  maxPerDevice?: number;
  maxPerSubnet?: number;
}

interface BucketState {
  count: number;
  resetAtMs: number;
}

export function extractRateLimitSubnet(rawIp: string | undefined): string {
  if (!rawIp) return 'unknown';
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice('::ffff:'.length);
  }
  // Strip IPv4 port if present
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/.exec(ip);
  if (ipv4Match) {
    return `${ipv4Match[1]}.${ipv4Match[2]}.${ipv4Match[3]}.0/24`;
  }
  if (ip.includes(':')) {
    const hextets = ip.split(':').slice(0, 3).map((h) => h || '0');
    return `${hextets.join(':')}::/48`;
  }
  return ip;
}

/**
 * Adaptive Dual-Key Rate Limiter (Doc 03 §1.2):
 * Separates X-Client-Device-Token quotas from /24 IPv4 / /48 IPv6 subnet ceilings
 * so CGNAT relief-camp shared Wi-Fi does not starve distinct citizen devices.
 */
export class AdaptiveDualKeyRateLimiter {
  private readonly windowMs: number;
  private readonly maxPerDevice: number;
  private readonly maxPerSubnet: number;
  private readonly buckets = new Map<string, BucketState>();

  constructor(opts: AdaptiveRateLimiterOptions = {}) {
    this.windowMs = opts.windowMs ?? 60_000;
    this.maxPerDevice = opts.maxPerDevice ?? 15;
    this.maxPerSubnet = opts.maxPerSubnet ?? 120;
  }

  consumeOrThrow(params: {
    routeKey: string;
    ip: string | undefined;
    deviceToken: string | undefined;
    nowMs?: number;
  }): void {
    const now = params.nowMs ?? Date.now();
    this.pruneExpired(now);

    const subnet = extractRateLimitSubnet(params.ip);
    const cleanDevice =
      typeof params.deviceToken === 'string' && params.deviceToken.trim().length > 0
        ? params.deviceToken.trim().slice(0, 128)
        : null;

    if (cleanDevice) {
      const devKey = `${params.routeKey}:dev:${cleanDevice}`;
      const devBucket = this.increment(devKey, now);
      if (devBucket.count > this.maxPerDevice) {
        throw AppError.tooManyRequests('Device rate limit exceeded; retry shortly.');
      }
    }

    const subnetKey = `${params.routeKey}:net:${subnet}`;
    const netBucket = this.increment(subnetKey, now);
    // When no X-Client-Device-Token header is provided, apply stricter fallback cap unless CGNAT devices identify cleanly
    const effectiveSubnetCap = cleanDevice
      ? this.maxPerSubnet
      : Math.min(this.maxPerSubnet, Math.max(this.maxPerDevice * 2, 30));
    if (netBucket.count > effectiveSubnetCap) {
      throw AppError.tooManyRequests('Network rate limit exceeded; retry shortly.');
    }
  }

  private increment(key: string, now: number): BucketState {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= now) {
      const fresh: BucketState = { count: 1, resetAtMs: now + this.windowMs };
      this.buckets.set(key, fresh);
      return fresh;
    }
    existing.count += 1;
    return existing;
  }

  private pruneExpired(now: number): void {
    if (this.buckets.size < 2000) return;
    for (const [k, v] of this.buckets.entries()) {
      if (v.resetAtMs <= now) {
        this.buckets.delete(k);
      }
    }
  }
}
