import { clientIp, parseTrustProxyHops } from './client-ip';

describe('clientIp', () => {
  it('ignores a client-supplied X-Forwarded-For: the address is the one Express resolved from the trusted proxy hops', () => {
    const req: any = { ip: '203.0.113.7', headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7' }, socket: { remoteAddress: '10.0.0.2' } };
    expect(clientIp(req)).toBe('203.0.113.7');
  });
  it('a rotating fake first entry does not change the address', () => {
    const real = '198.51.100.9';
    const seen = new Set(['1.1.1.1', '2.2.2.2', '3.3.3.3'].map((fake) => clientIp({ ip: real, headers: { 'x-forwarded-for': `${fake}, ${real}` } } as any)));
    expect([...seen]).toEqual([real]);
  });
  it('falls back to the socket address, and to undefined when there is neither', () => {
    expect(clientIp({ socket: { remoteAddress: '10.0.0.2' } } as any)).toBe('10.0.0.2');
    expect(clientIp({} as any)).toBeUndefined();
    expect(clientIp({ ip: '  ' } as any)).toBeUndefined();
  });
});

describe('parseTrustProxyHops (Phase 2 item 28)', () => {
  it('defaults to the Cloudflare+nginx topology when unset or blank', () => {
    expect(parseTrustProxyHops(undefined)).toBe(2);
    expect(parseTrustProxyHops('')).toBe(2);
    expect(parseTrustProxyHops('  ')).toBe(2);
  });
  it('honours a plain integer inside the bound, including 0 (no proxy)', () => {
    expect(parseTrustProxyHops('0')).toBe(0);
    expect(parseTrustProxyHops('1')).toBe(1);
    expect(parseTrustProxyHops(' 3 ')).toBe(3);
    expect(parseTrustProxyHops('4')).toBe(4);
  });
  it('never honours an unbounded, negative or partial value (XFF spoofing / collapse)', () => {
    for (const bad of ['999', '5', '-1', '-5', '2abc', '2.5', 'true', '1e2']) {
      expect(parseTrustProxyHops(bad)).toBe(2);
    }
  });
});
