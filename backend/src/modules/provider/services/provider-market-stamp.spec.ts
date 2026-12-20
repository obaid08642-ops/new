/**
 * EG-8 — provider registration stamps the login identity (raw users insert,
 * which bypasses the market-scope plugin) and the provider account with the
 * same resolved market. While Egypt is draft the resolved context is the
 * Saudi fallback, so a provider is never bound to draft EG (the draft
 * exclusion itself is pinned in account-market-stamp.spec.ts).
 */
import { ProviderAuthService } from './provider-auth.service';
import { MarketContext, runWithMarketContext } from '../../markets/market-context';
import { SA_CONFIG_V1 } from '../../markets/sa-market.seed';
import { EG_CONFIG_V1 } from '../../markets/eg-market.seed';

const ctx = (id: 'SA' | 'EG'): MarketContext => ({
  market_id: id, country: id, operator_id: id === 'EG' ? 'op-eg' : 'op-sa-default',
  currency: id === 'EG' ? 'EGP' : 'SAR', timezone: id === 'EG' ? 'Africa/Cairo' : 'Asia/Riyadh',
  config_version: 1, source: 'default', config: id === 'EG' ? EG_CONFIG_V1 : SA_CONFIG_V1,
});

function build() {
  const insertedUsers: any[] = [];
  const createdAccounts: any[] = [];
  const accounts: any = {
    findOne: jest.fn(async () => null),
    create: jest.fn(async (doc: any) => { createdAccounts.push(doc); return { ...doc }; }),
    model: {
      db: {
        collection: () => ({
          findOne: jest.fn(async () => null),
          insertOne: jest.fn(async (doc: any) => { insertedUsers.push(doc); return { insertedId: doc.id }; }),
        }),
      },
    },
  };
  const svc = new ProviderAuthService(
    accounts,
    { create: jest.fn(async () => ({})) } as any,
    { create: jest.fn(async () => ({})) } as any,
    {} as any,
    { issue: jest.fn(async () => ({ sent: true })) } as any,
    {} as any,
  );
  return { svc, insertedUsers, createdAccounts };
}

const input = {
  email: 'doc@example.test', password: 'the-right-passphrase',
  confirm_password: 'the-right-passphrase', provider_type: 'doctor' as any,
};

describe('EG-8 provider creation market stamp', () => {
  it('SA-resolved registration binds identity + account to SA', async () => {
    const { svc, insertedUsers, createdAccounts } = build();
    await runWithMarketContext(ctx('SA'), () => svc.register({ ...input }));
    expect(insertedUsers[0]).toMatchObject({ market_id: 'SA', operator_id: 'op-sa-default', onboarding_only: true });
    expect(createdAccounts[0]).toMatchObject({ market_id: 'SA', operator_id: 'op-sa-default' });
    expect(createdAccounts[0].id).toBe(insertedUsers[0].id);
  });

  it('EG-resolved registration (Egypt served) binds identity + account to EG', async () => {
    const { svc, insertedUsers, createdAccounts } = build();
    await runWithMarketContext(ctx('EG'), () => svc.register({ ...input }));
    expect(insertedUsers[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
    expect(createdAccounts[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
  });

  it('no market context stamps nothing (legacy/context-less behaviour unchanged)', async () => {
    const { svc, insertedUsers, createdAccounts } = build();
    await svc.register({ ...input });
    expect(insertedUsers[0].market_id).toBeUndefined();
    expect(createdAccounts[0].market_id).toBeUndefined();
  });
});
