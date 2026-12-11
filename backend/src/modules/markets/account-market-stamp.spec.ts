import { creationMarketStamp, preservedOrCreationStamp } from './account-market-stamp';
import { MarketContext, runWithMarketContext } from './market-context';
import { resolveMarket } from './market-resolution';
import { SA_CONFIG_V1 } from './sa-market.seed';
import { EG_CONFIG_V1 } from './eg-market.seed';

/**
 * EG-8 negative controls for the creation stamp itself: SA signup stamps SA,
 * a draft Egypt is never stamped (Saudi fallback instead), an explicit choice
 * wins, and no context invents nothing (legacy accounts untouched).
 */
function ctxFor(marketId: string, source: MarketContext['source']): MarketContext {
  const eg = marketId === 'EG';
  return {
    market_id: marketId, country: marketId, operator_id: eg ? 'op-eg' : 'op-sa-default',
    currency: eg ? 'EGP' : 'SAR', timezone: eg ? 'Africa/Cairo' : 'Asia/Riyadh',
    config_version: 1, source, config: eg ? EG_CONFIG_V1 : SA_CONFIG_V1,
  };
}

/** The context MarketContextMiddleware would have produced for these inputs. */
function resolvedCtx(input: { choice?: string; ipCountry?: string; served: Set<string> }): MarketContext {
  const r = resolveMarket({ ...input, defaultMarket: 'EG', fallbackMarket: 'SA' });
  if (!r) throw new Error('unserved choice must 400 in the middleware, never reach creation');
  return ctxFor(r.market_id, r.source === 'choice' ? 'header' : r.source);
}

describe('creationMarketStamp (EG-8)', () => {
  it('SA signup stamps SA (exact prior behaviour, now explicit)', () => {
    const ctx = resolvedCtx({ ipCountry: 'SA', served: new Set(['SA']) });
    expect(creationMarketStamp(ctx)).toEqual({ market_id: 'SA', operator_id: 'op-sa-default' });
  });

  it('draft EG is never stamped: Egyptian IP/choice-less signup stamps the Saudi fallback', () => {
    const ctx = resolvedCtx({ ipCountry: 'EG', served: new Set(['SA']) }); // EG draft: not served
    expect(ctx.market_id).toBe('SA');
    expect(creationMarketStamp(ctx).market_id).toBe('SA');
  });

  it('explicit choice wins over IP and default once the market is served', () => {
    const ctx = resolvedCtx({ choice: 'EG', ipCountry: 'SA', served: new Set(['SA', 'EG']) });
    expect(creationMarketStamp(ctx)).toEqual({ market_id: 'EG', operator_id: 'op-eg' });
    const saChoice = resolvedCtx({ choice: 'SA', ipCountry: 'EG', served: new Set(['SA', 'EG']) });
    expect(creationMarketStamp(saChoice).market_id).toBe('SA');
  });

  it('trusted IP beats the Egypt default; Egypt default stamps EG only once served', () => {
    expect(creationMarketStamp(resolvedCtx({ ipCountry: 'SA', served: new Set(['SA', 'EG']) })).market_id).toBe('SA');
    expect(creationMarketStamp(resolvedCtx({ served: new Set(['SA', 'EG']) })).market_id).toBe('EG');
    expect(creationMarketStamp(resolvedCtx({ served: new Set(['SA']) })).market_id).toBe('SA');
  });

  it('no context stamps nothing — no default invented for legacy/context-less rows', () => {
    expect(creationMarketStamp(undefined)).toEqual({});
  });

  it('reads the ambient request context when none is passed', async () => {
    await runWithMarketContext(ctxFor('EG', 'ip'), async () => {
      expect(creationMarketStamp()).toEqual({ market_id: 'EG', operator_id: 'op-eg' });
    });
  });
});

describe('preservedOrCreationStamp (EG-8 conversion/mirror fill)', () => {
  it('preserves an existing stamp against a different completing-request market', () => {
    expect(preservedOrCreationStamp({ market_id: 'EG', operator_id: 'op-eg' }, ctxFor('SA', 'header'))).toEqual({});
  });

  it('fills only the missing fields for a pre-stamp row', () => {
    expect(preservedOrCreationStamp({}, ctxFor('SA', 'default'))).toEqual({ market_id: 'SA', operator_id: 'op-sa-default' });
    expect(preservedOrCreationStamp({ market_id: 'EG' }, ctxFor('EG', 'ip'))).toEqual({ operator_id: 'op-eg' });
    expect(preservedOrCreationStamp(null, undefined)).toEqual({});
  });
});
