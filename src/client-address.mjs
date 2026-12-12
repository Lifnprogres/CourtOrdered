import proxyaddr from 'proxy-addr';
import ipaddr from 'ipaddr.js';

// Published at https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6.
export const CLOUDFLARE_CIDRS = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

const privateTrust = proxyaddr.compile(['loopback', 'uniquelocal', 'linklocal']);
const cloudflareTrust = proxyaddr.compile(CLOUDFLARE_CIDRS);

export const MAX_PROXY_HOPS = 4;

export function trustPlatformProxy(address, index) {
  if (index >= MAX_PROXY_HOPS) return false;
  if (privateTrust(address)) return true;
  return index > 0 && cloudflareTrust(address);
}

export function hopTrust(hops) {
  const count = Number(hops);
  if (!Number.isInteger(count) || count < 1 || count > MAX_PROXY_HOPS) {
    throw new Error('TRUST_PROXY_HOPS must be an integer from 1 to 4');
  }
  return function trustHop(_address, index) {
    return index < count;
  };
}

export function trustProxySetting(env = process.env) {
  if (env.TRUST_PROXY_HOPS) return hopTrust(env.TRUST_PROXY_HOPS);
  return trustPlatformProxy;
}

function connectingIp(header) {
  const value = String(header || '').split(',')[0].trim();
  return ipaddr.isValid(value) ? value : '';
}

export function clientAddress(req, trust = trustProxySetting()) {
  const address = proxyaddr(req, trust);
  if (!cloudflareTrust(address)) return address;
  return connectingIp(req.headers?.['cf-connecting-ip']) || address;
}
