// Unit tests never call the breached-password range API (16.2); the lookup has its own tests with a mocked fetch.
process.env.PASSWORD_BREACH_LOOKUP = 'off';
// SEC-2: production hash paths fail closed without JWT_SECRET; unit tests run
// with this clearly test-only value (never a real environment's secret).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-only-jwt-secret';
