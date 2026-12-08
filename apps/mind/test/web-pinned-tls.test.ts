import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pinnedFetch } from '../src/web/pinned.ts'

// The second review of #519: a pinned fetch still checks the certificate. The test makes a throwaway self-signed one with
// openssl at run time (no key is kept in the repo); where openssl is missing the test is skipped.
const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!hasOpenssl)('pinnedFetch against a self-signed TLS server', () => {
  let server: Server
  let port = 0
  let dir = ''
  let reached = 0
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pinned-tls-'))
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=self-signed.invalid', '-addext', 'subjectAltName=DNS:self-signed.invalid'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
    server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_req, res) => {
      reached++
      res.end('should not be read')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
    rmSync(dir, { recursive: true, force: true })
  })

  it('is refused: the certificate is not trusted, whatever address the name was pinned to', async () => {
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0')
    const pinned = pinnedFetch({ address: '127.0.0.1', family: 4 })
    try {
      await expect(pinned.fetch(`https://self-signed.invalid:${port}/`, { method: 'GET', redirect: 'manual' })).rejects.toThrow()
      expect(reached).toBe(0)
    } finally {
      await pinned.close()
    }
  })
})
