import { stripPlaceholderSecrets } from './env.validation';

describe('stripPlaceholderSecrets', () => {
  it('drops deploy.sh placeholders so gateways read as not configured', () => {
    const env: NodeJS.ProcessEnv = { MOYASAR_API_KEY: 'pending_real_key', MOYASAR_SECRET: 'pending_real_key', RESEND_API_KEY: '__RESEND_API_KEY__', JWT_SECRET: 'a'.repeat(48), DB_NAME: 'pending', S3_SECRET_ACCESS_KEY: 'changeme' };
    expect(stripPlaceholderSecrets(env).sort()).toEqual(['MOYASAR_API_KEY', 'MOYASAR_SECRET', 'RESEND_API_KEY', 'S3_SECRET_ACCESS_KEY']);
    expect(env.MOYASAR_API_KEY).toBeUndefined();
    expect(env.JWT_SECRET).toHaveLength(48);
    expect(env.DB_NAME).toBe('pending'); // not a secret name: untouched
  });
  it('drops placeholders in licence/legal slots so they read as not configured', () => {
    const env: NodeJS.ProcessEnv = {
      ZATCA_SELLER_NAME: 'pending', ZATCA_VAT_NUMBER: '__ZATCA_VAT_NUMBER__',
      ZATCA_CR_NUMBER: 'changeme', ADMIN_PASSKEY_EMAIL: 'pending',
      APPLE_TEAM_ID: '__APPLE_TEAM_ID__', ANDROID_SHA256_FINGERPRINT: 'todo',
      INVOICE_SUPPORT_EMAIL: 'your-email', PAYMOB_API_KEY: 'pending_real_key',
    };
    expect(stripPlaceholderSecrets(env).sort()).toEqual([
      'ADMIN_PASSKEY_EMAIL', 'ANDROID_SHA256_FINGERPRINT', 'APPLE_TEAM_ID',
      'INVOICE_SUPPORT_EMAIL', 'PAYMOB_API_KEY', 'ZATCA_CR_NUMBER',
      'ZATCA_SELLER_NAME', 'ZATCA_VAT_NUMBER',
    ]);
    expect(env.ZATCA_VAT_NUMBER).toBeUndefined();
    expect(env.ADMIN_PASSKEY_EMAIL).toBeUndefined();
  });
  it('keeps real legal values', () => {
    const env: NodeJS.ProcessEnv = {
      ZATCA_SELLER_NAME: 'Nabd Health Co', ZATCA_VAT_NUMBER: '300000000000003',
      ADMIN_PASSKEY_EMAIL: 'owner@example.test', APPLE_TEAM_ID: 'ABCDE12345',
    };
    expect(stripPlaceholderSecrets(env)).toEqual([]);
  });
  it('keeps real keys', () => {
    const env: NodeJS.ProcessEnv = { MOYASAR_API_KEY: ['sk', 'live', 'abc123'].join('_'), TAP_API_KEY: ['pending', 'approval', 'key'].join('-') };
    expect(stripPlaceholderSecrets(env)).toEqual([]);
  });
});
