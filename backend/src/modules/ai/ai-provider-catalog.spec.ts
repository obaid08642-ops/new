import { defaultProviderBaseUrl, validatedProviderBaseUrl } from './ai-provider-catalog';

describe('validatedProviderBaseUrl (SEC-5 F5)', () => {
  it('accepts the catalogue host for the provider, https only', () => {
    expect(validatedProviderBaseUrl('groq', 'https://api.groq.com/openai/v1')).toBe('https://api.groq.com/openai/v1');
    expect(validatedProviderBaseUrl('groq', 'https://api.groq.com/openai/v1/')).toBe('https://api.groq.com/openai/v1');
    expect(validatedProviderBaseUrl('openai', undefined)).toBe('https://api.openai.com/v1');
    expect(defaultProviderBaseUrl('openrouter')).toBe('https://openrouter.ai/api/v1');
  });

  it('rejects another host, a private address, http, credentials, a port and a query (key exfiltration / SSRF shapes)', () => {
    expect(validatedProviderBaseUrl('groq', 'https://evil.example/v1')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'https://api.openai.com/v1')).toBeNull(); // right shape, wrong provider
    expect(validatedProviderBaseUrl('groq', 'https://169.254.169.254/latest')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'http://api.groq.com/openai/v1')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'https://user:pass@api.groq.com/openai/v1')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'https://api.groq.com:8443/openai/v1')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'https://api.groq.com/openai/v1?x=1')).toBeNull();
    expect(validatedProviderBaseUrl('groq', 'not a url')).toBeNull();
    // the live-gate stand-in shape is refused by default (no opt-in)
    expect(validatedProviderBaseUrl('openai', 'http://127.0.0.1:9101/v1')).toBeNull();
  });

  it('accepts a loopback stand-in only with the explicit non-production opt-in (j_ai_scanner)', () => {
    const prevFlag = process.env.AI_PROVIDER_ALLOW_LOOPBACK_BASE_URL;
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.AI_PROVIDER_ALLOW_LOOPBACK_BASE_URL = 'true';
      process.env.NODE_ENV = 'development';
      expect(validatedProviderBaseUrl('openai', 'http://127.0.0.1:9101/v1')).toBe('http://127.0.0.1:9101/v1');
      expect(validatedProviderBaseUrl('openai', 'http://localhost:9101/v1/')).toBe('http://localhost:9101/v1');
      // negative controls: the opt-in never widens to a remote host, credentials, or production
      expect(validatedProviderBaseUrl('openai', 'http://evil.example/v1')).toBeNull();
      expect(validatedProviderBaseUrl('openai', 'https://evil.example/v1')).toBeNull();
      expect(validatedProviderBaseUrl('openai', 'http://user:pass@127.0.0.1:9101/v1')).toBeNull();
      process.env.NODE_ENV = 'production';
      expect(validatedProviderBaseUrl('openai', 'http://127.0.0.1:9101/v1')).toBeNull();
    } finally {
      if (prevFlag === undefined) delete process.env.AI_PROVIDER_ALLOW_LOOPBACK_BASE_URL; else process.env.AI_PROVIDER_ALLOW_LOOPBACK_BASE_URL = prevFlag;
      if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    }
  });
});
