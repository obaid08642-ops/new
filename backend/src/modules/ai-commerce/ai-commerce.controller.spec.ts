import { GoneException } from '@nestjs/common';
import { AiCommerceController } from './ai-commerce.controller';

describe('AiCommerceController checkout-session (SEC-6 DS-02)', () => {
  it('answers 410 and creates nothing: there is no redeem surface to hand off to', async () => {
    const svc = { createCheckoutSession: jest.fn() };
    const ctl = new AiCommerceController(svc as any);
    await expect(ctl.createCheckoutSession()).rejects.toBeInstanceOf(GoneException);
    await expect(ctl.createCheckoutSession()).rejects.toThrow('ai_checkout_session_not_available_use_mcp_ordering_tools');
    expect(svc.createCheckoutSession).not.toHaveBeenCalled();
  });
});
