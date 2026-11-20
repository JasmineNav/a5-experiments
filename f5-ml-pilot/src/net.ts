import { networkInterfaces } from 'node:os';

/** 本机局域网地址（平板访问用），与仓库其他入口相同的规则。 */
export function lanUrls(port: number) {
  const seen = new Set<string>();
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.') && !seen.has(i.address) && seen.add(i.address)).map(i => ({ name, url: `http://${i.address}:${port}/` })));
}
