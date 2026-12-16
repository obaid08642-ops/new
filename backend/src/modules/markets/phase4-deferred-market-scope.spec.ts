import { supportPhoneForMarket } from '../config/config.service';
import { urgentHelpKey } from '../mental-health/mental-health-urgent-help.controller';
import { authorizationServerMetadata, marketOAuthHosts, protectedResourceMetadata } from '../agent-oauth/agent-oauth.constants';
import { refundPolicyKey, PublicRefundPolicyController } from '../refund-policy/refund-policy.controller';
import { runWithMarketContext } from './market-context';

const ctx = (market_id: string) => ({ market_id, country: market_id, operator_id: 'op', currency: 'X', timezone: 'UTC', config_version: 1, source: 'default' as const, config: {} as any });
const inMarket = <T,>(m: string, fn: () => T): T => runWithMarketContext(ctx(m), fn);

describe('Phase 4 deferred owner items — market-scoped, fail-closed, no invented values', () => {
  const OLD = { ...process.env };
  afterEach(() => { process.env = { ...OLD }; });

  it('support phone: legacy number is SA/no-context only; EG needs its own slot', () => {
    const env = { SUPPORT_PHONE: '+966110000000' };
    expect(supportPhoneForMarket(undefined, env)).toBe('+966110000000');
    expect(supportPhoneForMarket('SA', env)).toBe('+966110000000');
    expect(supportPhoneForMarket('EG', env)).toBeUndefined();
    expect(supportPhoneForMarket('EG', { ...env, SUPPORT_PHONE_EG: '  +201000000000 ' })).toBe('+201000000000');
  });

  it('mental-health urgent help: EG reads its own slot, never the SA key', () => {
    expect(urgentHelpKey(undefined)).toBe('mental_health_urgent_help');
    expect(urgentHelpKey('SA')).toBe('mental_health_urgent_help');
    expect(urgentHelpKey('EG')).toBe('mental_health_urgent_help:EG');
  });

  it('OAuth metadata: SA unchanged; EG fail-closed until its own issuer/host slots are set', () => {
    delete process.env.OAUTH_ISSUER_EG; delete process.env.MCP_PUBLIC_URL_EG;
    expect(inMarket('SA', () => authorizationServerMetadata()?.issuer)).toBe('https://nabd.plus');
    expect(inMarket('EG', () => marketOAuthHosts())).toBeNull();
    expect(inMarket('EG', () => authorizationServerMetadata())).toBeNull();
    expect(inMarket('EG', () => protectedResourceMetadata())).toBeNull();
    process.env.OAUTH_ISSUER_EG = 'https://eg.nabd.plus/';
    process.env.MCP_PUBLIC_URL_EG = 'https://mcp.eg.nabd.plus/';
    const meta = inMarket('EG', () => authorizationServerMetadata());
    expect(meta?.issuer).toBe('https://eg.nabd.plus');
    expect(meta?.token_endpoint).toBe('https://mcp.eg.nabd.plus/api/v1/oauth/token');
    expect(inMarket('EG', () => protectedResourceMetadata())?.authorization_servers).toEqual(['https://eg.nabd.plus']);
  });

  it('refund policy: EG with empty slot is 503, never the Saudi default table', async () => {
    expect(refundPolicyKey('EG')).toBe('refund_policy:EG');
    const empty = { collection: () => ({ findOne: async () => null }) } as any;
    const ctl = new PublicRefundPolicyController(empty);
    await expect(inMarket('EG', () => ctl.get())).rejects.toThrow('refund_policy_not_configured_for_market');
    await expect(inMarket('EG', () => ctl.summary('consultation'))).rejects.toThrow('refund_policy_not_configured_for_market');
    const sa = await inMarket('SA', () => ctl.get());
    expect(sa.home_visit.trip_fee_sar).toBe(40);
    const egDoc = { collection: () => ({ findOne: async (q: any) => q.key === 'refund_policy:EG' ? { value: { consultation: { full_refund_min_hours: 3 } } } : null }) } as any;
    await expect(inMarket('EG', () => new PublicRefundPolicyController(egDoc).get())).resolves.toEqual({ consultation: { full_refund_min_hours: 3 } });
  });
});
