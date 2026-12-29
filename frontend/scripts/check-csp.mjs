import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { examsOrigin } from '../src/lib/examsHandoff.ts'

// phase2 S2: the Content-Security-Policy is enforced by nginx, as strict as the app allows, with a way to see violations.
// The nginx header lives in deploy/nginx; this guards the pieces of the repo that must agree with it.

const root = resolve(import.meta.dirname, '..')
const repo = resolve(root, '..')
const read = (path) => readFileSync(resolve(repo, path), 'utf8')

const snippet = read('deploy/nginx/security-headers.conf')
const nginx = read('deploy/nginx/app-nginx.conf')

const cspLine = snippet.split('\n').find((line) => /^add_header\s+Content-Security-Policy\s/.test(line))
const policy = new Map(
  (cspLine?.match(/"([^"]*)"/)?.[1] ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, ...sources] = part.split(/\s+/)
      return [name, sources]
    }),
)

/** The bodies of every `location` block of the nginx config (nested ones included, each with its own text). */
function locationBlocks(source) {
  const blocks = []
  for (const match of source.matchAll(/^\s*location\s+([^{]+?)\s*\{/gm)) {
    let depth = 1
    let index = match.index + match[0].length
    while (depth > 0 && index < source.length) {
      depth += source[index] === '{' ? 1 : source[index] === '}' ? -1 : 0
      index += 1
    }
    blocks.push({ name: match[1], body: source.slice(match.index + match[0].length, index - 1) })
  }
  return blocks
}

test('the policy is sent as Content-Security-Policy (enforced), never as Report-Only', () => {
  assert.ok(cspLine, 'the snippet sets Content-Security-Policy')
  assert.match(cspLine, /\balways;?\s*$/, 'on every response, errors included')
  assert.doesNotMatch(snippet.replace(/^\s*#.*$/gm, ''), /Report-Only/i)
  assert.match(nginx, /proxy_hide_header Content-Security-Policy;/, 'a backend copy would not double the header')
})

test('scripts are same-origin files only: no unsafe-inline, no unsafe-eval, no wildcard', () => {
  assert.deepEqual(policy.get('script-src'), ["'self'"])
  assert.deepEqual(policy.get('default-src'), ["'self'"])
  for (const [name, sources] of policy) {
    assert.ok(!sources.includes("'unsafe-eval'"), `${name} has no unsafe-eval`)
    assert.ok(!sources.includes('*'), `${name} has no wildcard`)
    if (name !== 'style-src') assert.ok(!sources.includes("'unsafe-inline'"), `${name} has no unsafe-inline`)
  }
  assert.deepEqual(policy.get('style-src'), ["'self'", "'unsafe-inline'"], 'React style props and the launch-screen <style> need inline styles')
  assert.deepEqual(policy.get('frame-ancestors'), ["'none'"])
  assert.deepEqual(policy.get('base-uri'), ["'self'"])
  assert.deepEqual(policy.get('form-action'), ["'self'"])
  assert.deepEqual(policy.get('object-src'), ['blob:'], 'the PDF viewer is the only <object> and it is a blob: URL')
})

test('the source has no eval or new Function (script-src has no unsafe-eval)', () => {
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|tsx)$/.test(entry)) files.push(path)
    }
  }
  walk(resolve(root, 'src'))
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /(^|[^\w.])eval\s*\(|new Function\s*\(/, file)
  }
})

test('violations are reported to the backend sink: report-uri, report-to and the Reporting-Endpoints header agree', () => {
  assert.deepEqual(policy.get('report-uri'), ['/api/csp-reports'])
  const [group] = policy.get('report-to') ?? []
  assert.match(group ?? '', /^[a-z-]+$/)
  assert.match(snippet, new RegExp(`add_header Reporting-Endpoints 'csp-endpoint="/api/csp-reports"' always;`))
  assert.equal(group, 'csp-endpoint')

  const router = read('backend/app/routers/csp_reports.py')
  assert.match(router, /APIRouter\(prefix="\/api\/csp-reports"/)
  assert.match(read('backend/app/main.py'), /app\.include_router\(csp_reports_router\)/)
})

test('nginx rate limits the sink and keeps the 8 KB limit in step with the backend', () => {
  assert.match(nginx, /limit_req_zone \$binary_remote_addr zone=csp_reports:\d+m rate=\d+r\/m;/)
  const sink = locationBlocks(nginx).find((block) => block.name === '= /api/csp-reports')
  assert.ok(sink, 'a location of its own')
  assert.match(sink.body, /proxy_pass http:\/\/sipad_backend;/)
  assert.match(sink.body, /limit_req zone=csp_reports burst=\d+/)
  assert.match(sink.body, /client_max_body_size 8k;/)
  assert.match(sink.body, /error_page 429 = @rate_limited;/, 'error_page is not inherited once the location sets its own')
  assert.match(read('backend/app/routers/csp_reports.py'), /MAX_BODY_BYTES = 8 \* 1024/)
})

test('every nginx location that sets its own add_header includes the security headers again', () => {
  const withHeaders = locationBlocks(nginx).filter((block) => /\badd_header\b/.test(block.body))
  assert.ok(withHeaders.length >= 4, 'assets, the worker, the manifest and the SPA fallback')
  for (const block of withHeaders) {
    assert.match(block.body, /include \/etc\/nginx\/snippets\/security-headers\.conf;/, `location ${block.name}`)
  }
  const names = withHeaders.map((block) => block.name)
  for (const expected of ['/assets/', '= /sw.js', '= /manifest.webmanifest', '/']) assert.ok(names.includes(expected), expected)
})

test('index.html and offline.html have no inline script: each is a same-origin file that exists', () => {
  for (const page of ['index.html', 'public/offline.html']) {
    const html = readFileSync(resolve(root, page), 'utf8')
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    assert.ok(scripts.length > 0, `${page} has scripts`)
    for (const [, attributes, body] of scripts) {
      const src = attributes.match(/\bsrc="([^"]+)"/)?.[1]
      assert.ok(src?.startsWith('/') && !src.startsWith('//'), `${page}: <script${attributes}> is a same-origin file`)
      assert.equal(body.trim(), '', `${page}: ${src} has no inline body`)
      assert.ok(existsSync(resolve(root, src.startsWith('/src/') ? src.slice(1) : `public${src}`)), `${page}: ${src} exists`)
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, `${page} has no inline event handlers`)
    assert.doesNotMatch(html, /href="\s*javascript:/i, `${page} has no javascript: links`)
  }
})

test('connect-src names exactly the exam system origin, and it is the origin the app is configured to hand over to', () => {
  const [self, ...extra] = policy.get('connect-src') ?? []
  assert.equal(self, "'self'")
  assert.equal(extra.length, 1, 'the exam system is the only cross-origin request of the app')
  const [origin] = extra
  assert.match(origin, /^https:\/\/[a-z0-9.-]+$/, 'an exact https origin, not a scheme or a wildcard')
  assert.equal(examsOrigin(`${origin}/sso#ticket=x`), origin, 'the origin probeExamsOrigin() fetches is this one')

  // Everywhere the repo states the exam system address next to the CSP, it must be this origin.
  const declared = new Map()
  const compose = read('deploy/compose.production.yml').match(/EXAMS_BASE_URL:\s*\$\{EXAMS_BASE_URL:-([^}]*)\}/)?.[1].trim()
  if (compose) declared.set('deploy/compose.production.yml default of EXAMS_BASE_URL', compose)
  const e2e = readFileSync(resolve(root, 'e2e/csp.spec.ts'), 'utf8').match(/const EXAMS_ORIGIN = '([^']+)'/)?.[1]
  assert.ok(e2e, 'e2e/csp.spec.ts names the exam system origin it expects')
  declared.set('frontend/e2e/csp.spec.ts EXAMS_ORIGIN', e2e)
  for (const [where, value] of declared) assert.equal(examsOrigin(value), origin, `${where} disagrees with connect-src in security-headers.conf`)
})

test('the login rate limits and the 429 page are unchanged by the sink', () => {
  const blocks = locationBlocks(nginx)
  assert.match(blocks.find((block) => block.name === '= /api/auth/login')?.body ?? '', /limit_req zone=login_staff burst=80 nodelay;/)
  // Students share the campus address: the login takes a whole queue and counts its open connections apart.
  const studentLogin = blocks.find((block) => block.name === '= /api/student-portal/auth/login')?.body ?? ''
  assert.match(studentLogin, /limit_req zone=login_student burst=200 nodelay;/)
  assert.match(studentLogin, /limit_conn conn_student_login 250;/)
  assert.match(nginx, /zone=login_staff:10m rate=20r\/m;/)
  assert.match(nginx, /zone=login_student:10m rate=60r\/m;/)
  assert.match(blocks.find((block) => block.name === '/api/')?.body ?? '', /limit_conn conn_per_ip 150;/)
  assert.match(nginx, /error_page 429 = @rate_limited;/)
  assert.match(snippet, /add_header Retry-After \$retry_after always;/)
  for (const header of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) {
    assert.match(snippet, new RegExp(`add_header ${header} `))
    assert.match(nginx, new RegExp(`proxy_hide_header ${header};`))
  }
})
