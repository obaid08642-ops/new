import { RateLimitAuditGuard } from './rate-limit-audit.guard';

describe('RateLimitAuditGuard tracker (SEC-5 F6)', () => {
  const tracker = (req: any) => (Object.create(RateLimitAuditGuard.prototype) as any).getTracker(req);

  it('buckets by the proven client address the BFF forwarded (req.ip), per visitor', async () => {
    await expect(tracker({ ip: '203.0.113.7', headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.7' } })).resolves.toBe('203.0.113.7');
    await expect(tracker({ ip: '203.0.113.8' })).resolves.toBe('203.0.113.8');
  });

  it('falls back to the socket peer, then a single unknown bucket', async () => {
    await expect(tracker({ socket: { remoteAddress: '10.0.0.2' } })).resolves.toBe('10.0.0.2');
    await expect(tracker({})).resolves.toBe('unknown');
  });
});
