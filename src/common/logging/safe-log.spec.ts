import { sanitizeForLog } from './safe-log';

describe('sanitizeForLog', () => {
  const originalApiKey = process.env.BOCE_API_KEY;

  beforeEach(() => {
    process.env.BOCE_API_KEY = 'super-secret-key';
  });

  afterAll(() => {
    if (originalApiKey === undefined) {
      delete process.env.BOCE_API_KEY;
      return;
    }

    process.env.BOCE_API_KEY = originalApiKey;
  });

  it('redacts configured secrets and authorization headers', () => {
    const sanitized = sanitizeForLog(
      'Authorization: Bearer abc123 apiKey=super-secret-key token=xyz',
    );

    expect(sanitized).toContain('Authorization=[REDACTED]');
    expect(sanitized).toContain('apiKey=[REDACTED]');
    expect(sanitized).toContain('token=[REDACTED]');
    expect(sanitized).not.toContain('super-secret-key');
    expect(sanitized).not.toContain('abc123');
    expect(sanitized).not.toContain('xyz');
  });
});
