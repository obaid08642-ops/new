import 'reflect-metadata';
import { NotFoundException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { PERMISSIONS_KEY, Permission } from '../../common/permissions';
import { AdminMarketsController } from './admin-markets.controller';
import { MarketConfig, MarketInfo } from './market-config.types';
import { MarketsService } from './markets.service';
import { SA_CONFIG_V1, SA_MARKET } from './sa-market.seed';

// M-06a pins. (1) Route/guard metadata, resolved exactly as JwtAuthGuard resolves it
// (handler metadata wins over class metadata): both reads are ADMIN-role + markets.read —
// a route that only said @Roles(ADMIN) would be open to every admin whatever their custom
// roles (owner decision 29), and a route missing the class guard would be public.
// (2) Controller behaviour: drafts are readable here even though the client-hint path
// refuses to SERVE them (that asymmetry is the console's reason to exist); a market with
// no config version yet reads as config: null, never as a 404; an unknown market IS a 404.
// (3) MarketsService.listMarkets: the store's rows, SA always present, launch market first.

const VERB: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST' };

function resolved(handlerName: string): { route: string; roles: string[]; permissions: string[] } {
  const fn = (AdminMarketsController.prototype as unknown as Record<string, unknown>)[handlerName] as Function;
  const classPath = String(Reflect.getMetadata(PATH_METADATA, AdminMarketsController));
  const methodPath = (Reflect.getMetadata(PATH_METADATA, fn) as string | undefined) ?? '';
  const method = Reflect.getMetadata(METHOD_METADATA, fn) as number;
  const handlerRoles = Reflect.getMetadata(ROLES_KEY, fn) as unknown[] | undefined;
  const classRoles = Reflect.getMetadata(ROLES_KEY, AdminMarketsController) as unknown[] | undefined;
  const roles = (handlerRoles !== undefined ? handlerRoles : classRoles) ?? [];
  const permissions = (Reflect.getMetadata(PERMISSIONS_KEY, fn) as unknown[] | undefined) ?? [];
  const clean = (s: string) => s.replace(/^\/+|\/+$/g, '');
  const route = `/${[clean(classPath), clean(methodPath)].filter(Boolean).join('/')}`;
  return { route: `${VERB[method]} ${route}`, roles: roles.map(String), permissions: permissions.map(String) };
}

describe('M-06a route metadata (guard semantics)', () => {
  it('GET /admin/markets resolves to ADMIN + markets.read', () => {
    const { route, roles, permissions } = resolved('list');
    expect(route).toBe('GET /admin/markets');
    expect(roles).toEqual([UserRole.ADMIN]);
    expect(permissions).toEqual([Permission.MARKETS_READ]);
  });

  it('GET /admin/markets/:id resolves to ADMIN + markets.read', () => {
    const { route, roles, permissions } = resolved('detail');
    expect(route).toBe('GET /admin/markets/:id');
    expect(roles).toEqual([UserRole.ADMIN]);
    expect(permissions).toEqual([Permission.MARKETS_READ]);
  });
});

const SA: MarketInfo = { ...SA_MARKET };
const EG_DRAFT: MarketInfo = { id: 'EG', country: 'Egypt', operator_id: 'op-eg', status: 'draft' };

function stubService() {
  const seen: string[] = [];
  return {
    seen,
    listMarkets: async (): Promise<MarketInfo[]> => [SA, EG_DRAFT],
    getMarket: async (id: string): Promise<MarketInfo> => {
      seen.push(id);
      if (id === 'SA') return SA;
      if (id === 'EG') return EG_DRAFT;
      throw new NotFoundException('market_not_found');
    },
    getOperator: async (id: string) => (id === 'op-eg' ? { id, legal_name: null, tax_registration: null } : { id, legal_name: null, tax_registration: null }),
    getConfig: async (id: string): Promise<{ market_id: string; version: number; config: MarketConfig }> => {
      if (id === 'SA') return { market_id: 'SA', version: 3, config: SA_CONFIG_V1 };
      throw new NotFoundException('market_config_not_found');
    },
  };
}

describe('AdminMarketsController', () => {
  it('lists every market — the draft included — each with the config in force', async () => {
    const ctrl = new AdminMarketsController(stubService() as never);
    const { data } = await ctrl.list();
    expect(data.map((m) => m.id)).toEqual(['SA', 'EG']);
    expect(data[0]).toMatchObject({ status: 'live', config_version: 3 });
    expect(data[0].config?.currency.code).toBe('SAR');
    // The draft has no config version yet: shown, with nulls — not dropped, not an error.
    expect(data[1]).toMatchObject({ status: 'draft', config_version: null, config: null });
    // Launch readiness is named, never hidden: the draft's blockers ride along,
    // and the live launch market reports none.
    expect(data[0].launch_blockers).toEqual([]);
    expect(data[1].launch_blockers).toEqual([
      'operator_legal_name_missing',
      'operator_tax_registration_missing',
      'config_missing',
    ]);
  });

  it('detail normalises the id and returns the market with its config', async () => {
    const svc = stubService();
    const ctrl = new AdminMarketsController(svc as never);
    const view = await ctrl.detail(' eg ');
    expect(svc.seen).toEqual(['EG']);
    expect(view).toMatchObject({ id: 'EG', status: 'draft', config_version: null, config: null });
  });

  it('an unknown market is a 404 (market_not_found), never an empty view', async () => {
    const ctrl = new AdminMarketsController(stubService() as never);
    await expect(ctrl.detail('XX')).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.detail('XX')).rejects.toThrow('market_not_found');
  });
});

describe('MarketsService.listMarkets', () => {
  function make(rows: MarketInfo[]) {
    const markets = {
      find: jest.fn(() => ({ lean: async () => rows })),
      findOne: jest.fn((q: { id: string }) => ({ lean: async () => rows.find((m) => m.id === q.id) ?? null })),
      updateOne: jest.fn(async () => ({})),
    };
    const operators = { updateOne: jest.fn(async () => ({})) };
    const configs = {
      find: jest.fn(() => ({ lean: async () => [] })),
      findOne: jest.fn(() => ({ sort: () => ({ lean: async () => null }) })),
      updateOne: jest.fn(async () => ({})),
      create: jest.fn(async () => ({})),
    };
    return new MarketsService(markets as never, operators as never, configs as never);
  }

  it('returns the store rows mapped to MarketInfo, launch market first', async () => {
    const bh: MarketInfo = { id: 'BH', country: 'Bahrain', operator_id: 'op-bh', status: 'internal_test' };
    const out = await make([bh, SA]).listMarkets();
    expect(out.map((m) => m.id)).toEqual(['SA', 'BH']);
    expect(out[1]).toEqual(bh);
  });

  it('an unseeded store still knows the launch market (the getMarket rule)', async () => {
    const out = await make([]).listMarkets();
    expect(out).toEqual([{ ...SA_MARKET }]);
  });

  it('never duplicates SA when the store already carries it', async () => {
    const out = await make([SA]).listMarkets();
    expect(out).toHaveLength(1);
  });
});
