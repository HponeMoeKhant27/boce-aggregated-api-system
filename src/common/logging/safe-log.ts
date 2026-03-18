const SECRET_ENV_NAMES = ['BOCE_API_KEY'];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function redactKnownSecrets(value: string): string {
  return SECRET_ENV_NAMES.reduce((current, envName) => {
    const secret = process.env[envName];

    if (!secret) {
      return current;
    }

    return current.replace(new RegExp(escapeRegExp(secret), 'g'), '[REDACTED]');
  }, value);
}

export function sanitizeForLog(value: unknown): string {
  const normalizedValue =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? `${value.name}: ${value.message}`
        : JSON.stringify(value);

  return redactKnownSecrets(normalizedValue ?? '')
    .replace(
      /authorization\s*:\s*Bearer\s+[A-Za-z0-9._\-+/=]+/gi,
      'Authorization=[REDACTED]',
    )
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/(authorization|token|api[-_]?key)\s*[:=]\s*([^\s,;]+)/gi, '$1=[REDACTED]');
}
