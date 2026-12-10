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
  });
});
