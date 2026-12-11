import { describe, expect, it } from 'vitest'
import { addressKeys, checkHost, isIpLiteral, isPublicAddress, publicAddressesFromEnv, staticResolver, withTimeout } from '../src/web/address.ts'

describe('isPublicAddress (decided 7.1)', () => {
  it('refuses every IPv4 range of the list, at its first and last address', () => {
    for (const ip of [
      '0.0.0.0', '0.255.255.255', '10.0.0.0', '10.255.255.255', '100.64.0.0', '100.127.255.255', '127.0.0.1', '127.255.255.255',
      '169.254.169.254', '172.16.0.0', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.0', '198.19.255.255',
      '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
    ])
      expect(isPublicAddress(ip), ip).toBe(false)
  })

  it('lets public IPv4 through, next to the ranges', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0', '192.0.1.1', '192.0.3.1', '198.17.255.255', '198.20.0.0', '223.255.255.255', '151.101.1.69'])
      expect(isPublicAddress(ip), ip).toBe(true)
  })

  it('refuses the IPv6 ranges of the list', () => {
    for (const ip of ['::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'ff02::1', '2001:db8::1', '2001:0db8:ffff::1', '100::1', '100::ffff:ffff:ffff:ffff', '[::1]', '0:0:0:0:0:0:0:1'])
      expect(isPublicAddress(ip), ip).toBe(false)
  })

  it('judges an embedded IPv4 address as that address', () => {
    for (const ip of ['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '64:ff9b::10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', '2002:c0a8:101::1', '2002:a9fe:a9fe::1'])
      expect(isPublicAddress(ip), ip).toBe(false)
    for (const ip of ['::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1'])
      expect(isPublicAddress(ip), ip).toBe(true)
  })

  it('refuses all of ::/96 (the old IPv4-compatible form), the old site-local range and local NAT64', () => {
    for (const ip of ['::127.0.0.1', '::8.8.8.8', '::a00:1', 'fec0::1', '64:ff9b:1::1'])
      expect(isPublicAddress(ip), ip).toBe(false)
  })

  it('lets public IPv6 through', () => {
    for (const ip of ['2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '2001:4860:4860::8888', '2620:fe::fe'])
      expect(isPublicAddress(ip), ip).toBe(true)
  })

  it('says no to anything that is not an address', () => {
    for (const ip of ['', 'example.com', '1.2.3', '1.2.3.256', 'fe80::1%eth0', ':::', '1::2::3', 'g::1'])
      expect(isPublicAddress(ip), ip).toBe(false)
  })
})

describe('isIpLiteral', () => {
  it('knows a host written as an address', () => {
    expect(isIpLiteral('127.0.0.1')).toBe(true)
    expect(isIpLiteral('[::1]')).toBe(true)
    expect(isIpLiteral(new URL('https://0x7f.1/').hostname)).toBe(true)
    expect(isIpLiteral(new URL('https://2130706433/').hostname)).toBe(true)
    expect(isIpLiteral('example.com')).toBe(false)
  })
})

describe('checkHost', () => {
  const resolver = staticResolver({
    'example.com': ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
    'sneaky.example': ['93.184.215.14', '127.0.0.1'],
    'metadata.example': ['169.254.169.254'],
    'mapped.example': ['::ffff:10.0.0.5'],
    'empty.example': [],
    'v6.example': ['2606:4700:4700::1111'],
    'server.example': ['203.0.114.10'],
  })

  it('gives the first address of a public name, to pin the request to', async () => {
    expect(await checkHost('example.com', resolver)).toEqual({ ok: true, address: { address: '93.184.215.14', family: 4 } })
    expect(await checkHost('v6.example', resolver)).toEqual({ ok: true, address: { address: '2606:4700:4700::1111', family: 6 } })
  })

  it('refuses a public name with any private address among its answers', async () => {
    for (const host of ['sneaky.example', 'metadata.example', 'mapped.example']) {
      const r = await checkHost(host, resolver)
      expect(r.ok, host).toBe(false)
      if (!r.ok) expect(r.reason).toMatch(/not public/)
    }
  })

  it('refuses a name that does not resolve, an address written as a host, and the server itself', async () => {
    expect((await checkHost('nowhere.example', resolver)).ok).toBe(false)
    expect((await checkHost('empty.example', resolver)).ok).toBe(false)
    expect(await checkHost('8.8.8.8', resolver)).toEqual({ ok: false, reason: '8.8.8.8 is an address, not a name' })
    expect(await checkHost('server.example', resolver, ['203.0.114.10'])).toEqual({ ok: false, reason: 'server.example resolves to this server' })
  })
})

describe('publicAddressesFromEnv', () => {
  it('reads a comma list and skips what is not an address, and is empty when unset', () => {
    expect(publicAddressesFromEnv({ FORKLING_PUBLIC_ADDRESSES: ' 203.0.114.10, 2a02:c207::1 ,nope' })).toEqual(['203.0.114.10', '2a02:c207::1'])
    expect(publicAddressesFromEnv({})).toEqual([])
  })
})

describe('the server\'s own address, in any spelling (safety review of #519)', () => {
  it('is refused when an AAAA answer maps the server\'s public IPv4', async () => {
    const r = staticResolver({ 'me.example': ['::ffff:203.0.114.10'], 'me2.example': ['::FFFF:cb00:720a'] })
    expect(await checkHost('me.example', r, ['203.0.114.10'])).toMatchObject({ ok: false, reason: 'me.example resolves to this server' })
    expect(await checkHost('me2.example', r, ['203.0.114.10'])).toMatchObject({ ok: false })
  })

  it('is refused when the IPv6 is written another way', async () => {
    const r = staticResolver({ 'v6.example': ['2a02:c207:0:0:0:0:0:1'] })
    expect(await checkHost('v6.example', r, ['2A02:C207::1'])).toMatchObject({ ok: false, reason: 'v6.example resolves to this server' })
    expect(await checkHost('v6.example', r, ['2a02:c207::2'])).toMatchObject({ ok: true })
  })

  it('canonical keys meet across forms', () => {
    expect(addressKeys('::ffff:203.0.114.10')).toContain(addressKeys('203.0.114.10')[0])
    expect(addressKeys('2a02:c207::1')).toEqual(addressKeys('2A02:C207:0:0:0:0:0:1'))
    expect(addressKeys('not an address')).toEqual([])
  })
})

describe('a lookup with a time limit', () => {
  it('fails after the limit instead of waiting', async () => {
    const slow = withTimeout(() => new Promise<string[]>(() => {}), 20)
    await expect(slow('slow.example')).rejects.toThrow(/took over/)
    expect(await checkHost('slow.example', slow)).toMatchObject({ ok: false })
  })
  it('passes a quick answer through', async () => {
    expect(await withTimeout(async () => ['93.184.215.14'], 1000)('x.example')).toEqual(['93.184.215.14'])
  })
})

describe('more special IPv6 ranges (the second review of #519)', () => {
  it('refuses IPv4-translated ::ffff:0:0/96, whatever IPv4 it carries', () => {
    for (const ip of ['::ffff:0:93.184.215.14', '::ffff:0:5db8:d70e', '::ffff:0:127.0.0.1']) expect(isPublicAddress(ip), ip).toBe(false)
  })

  it('refuses 2001::/23 (Teredo, benchmarking and the rest) but for the blocks IANA marks globally reachable', () => {
    for (const ip of ['2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:2::1', '2001:1::4', '2001:10::1', '2001:1ff:ffff::1']) expect(isPublicAddress(ip), ip).toBe(false)
    for (const ip of ['2001:1::1', '2001:1::2', '2001:3::1', '2001:4:112::1', '2001:20::1', '2001:30::1', '2001:200::1', '2001:4860:4860::8888']) expect(isPublicAddress(ip), ip).toBe(true)
  })
})
