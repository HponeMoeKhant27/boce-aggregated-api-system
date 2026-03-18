import { isIP } from 'node:net';

import { invalidInputException, invalidUrlException } from '../errors/app-exception';

const SUPPORTED_PROTOCOLS = new Set(['http:', 'https:']);

export function normalizeHttpUrl(url: string): string {
  const normalizedUrl = typeof url === 'string' ? url.trim() : '';

  if (normalizedUrl === '') {
    throw invalidUrlException('url is required.');
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    throw invalidUrlException('url must be a valid URL.');
  }

  if (!SUPPORTED_PROTOCOLS.has(parsedUrl.protocol)) {
    throw invalidUrlException('url must use http or https.');
  }

  return parsedUrl.toString();
}

export function normalizeIpWhitelist(ipWhitelist?: string[]): string[] {
  if (ipWhitelist === undefined) {
    return [];
  }

  if (!Array.isArray(ipWhitelist)) {
    throw invalidInputException(['ipWhitelist must contain valid IP addresses.']);
  }

  const normalizedWhitelist = Array.from(
    new Set(
      ipWhitelist
        .map((ip) => {
          if (typeof ip !== 'string') {
            throw invalidInputException(['ipWhitelist must contain valid IP addresses.']);
          }

          return ip.trim();
        })
        .filter((ip) => ip !== ''),
    ),
  );

  const hasInvalidIp = normalizedWhitelist.some((ip) => isIP(ip) === 0);

  if (hasInvalidIp) {
    throw invalidInputException(['ipWhitelist must contain valid IP addresses.']);
  }

  return normalizedWhitelist;
}
