import { UseInterceptors } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { Controller, Get, Post, Query, GoneException } from '@nestjs/common';
import { AiCommerceService, ProductFeedQuery, ServiceFeedQuery } from './ai-commerce.service';
import { Public } from '../../common/auth.guard';
import { Throttle } from '@nestjs/throttler';

@Controller('public')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
export class AiCommerceController {
  constructor(private readonly aiCommerceService: AiCommerceService) {}

  @Public()
  @Get('ai-catalog/products')
  async getProducts(@Query() query: ProductFeedQuery) {
    return this.aiCommerceService.getProductFeed(query);
  }

  @Public()
  @Get('ai-catalog/services')
  async getServices(@Query() query: ServiceFeedQuery) {
    return this.aiCommerceService.getServiceFeed(query);
  }

  // SEC-6 (DS-02): this used to create a checkout session and hand back checkout_url/deep_link
  // targets that do not exist (no web page, no app route, no redeem endpoint), so every advertised
  // handoff dead-ended and patient_phone was stored for nothing. Until a redeem surface is built
  // (auth, expiry, Rx gate, cart materialisation, payment), the route answers honestly with 410
  // and stores nothing; the ai-catalog entry is removed. Ordering through an assistant goes
  // through the MCP tools (create_pharmacy_request / hold_*), which return real patient pages.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Public()
  @Post('ai-commerce/checkout-session')
  async createCheckoutSession(): Promise<never> {
    throw new GoneException('ai_checkout_session_not_available_use_mcp_ordering_tools');
  }
}
