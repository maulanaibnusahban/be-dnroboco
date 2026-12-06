const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { test } = require('node:test')
const bcrypt = require('bcrypt')
const { PrismaClient } = require('@prisma/client')

const baseUrl = new URL(process.env.TEST_BACKEND_URL || 'http://127.0.0.1:3001')
const dbUrl = new URL(process.env.DATABASE_URL || '')
const loopback = ['127.0.0.1', 'localhost', '[::1]']
assert.ok(process.env.NODE_ENV !== 'production' && !process.env.RESEND_API_KEY, 'Run the auth workflow in development with the local mail outbox')
assert.ok(loopback.includes(baseUrl.hostname) && loopback.includes(dbUrl.hostname) && dbUrl.pathname === '/dnroboco', 'Auth workflow requires a local backend and local dnroboco database')

async function request(route, { method = 'GET', body, token, origin, rawBody } = {}) {
    const headers = {}
    if (rawBody !== undefined || body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = 'Bearer ' + token
    if (origin) headers.Origin = origin
    const response = await fetch(new URL(route, baseUrl), {
        method,
        headers,
        body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    })
    return { status: response.status, payload: await response.json(), headers: response.headers }
}

const login = (email, password) =>
    request('/api/auth/user/login', { method: 'POST', body: { email, password } })

test('MySQL health, staff access, and single-use password reset', { timeout: 30000 }, async () => {
    const prisma = new PrismaClient()
    const email = 'auth-test-' + randomUUID() + '@example.test'
    const password = randomUUID() + 'Ax3!'
    const newPassword = randomUUID() + 'Ay4!'
    let createdUid
    let mailPath

    try {
        const healthy = await request('/health', { origin: 'http://localhost:3000' })
        assert.equal(healthy.status, 200)
        assert.equal(healthy.payload.data.database, 'connected')
        assert.equal(healthy.headers.get('access-control-allow-origin'), 'http://localhost:3000')
        assert.equal((await request('/health', { origin: 'https://example.test' })).headers.get('access-control-allow-origin'), null)
        assert.equal((await request('/api/auth/user/login', { method: 'POST', rawBody: '{' })).status, 400)
        assert.equal((await request('/api/auth/users')).status, 401)
        assert.equal((await request('/api/auth/users', { token: 'invalid' })).status, 401)

        const admin = await login(process.env.DEV_ADMIN_EMAIL, process.env.DEV_ADMIN_PASSWORD)
        assert.equal(admin.status, 200)
        const adminToken = admin.payload.data.token
        assert.ok(adminToken)

        const staff = { name: 'Auth Workflow Test', email, password, role: 'REFREE' }
        assert.equal((await request('/api/auth/user/register', { method: 'POST', body: staff })).status, 401)
        const created = await request('/api/auth/user/register', { method: 'POST', token: adminToken, body: staff })
        assert.equal(created.status, 201)
        createdUid = created.payload.data.uid
        assert.equal(created.payload.data.role, 'REFREE')
        assert.equal((await request('/api/auth/user/register', { method: 'POST', token: adminToken, body: staff })).status, 409)

        const referee = await login(email, password)
        assert.equal(referee.status, 200)
        assert.equal((await request('/api/auth/users', { token: referee.payload.data.token })).status, 403)
        const list = await request('/api/auth/users', { token: adminToken })
        assert.equal(list.status, 200)
        const listed = list.payload.data.find((account) => account.uid === createdUid)
        assert.deepEqual(Object.keys(listed).sort(), ['email', 'name', 'role', 'uid'])
        assert.equal((await login(email, 'invalid password')).status, 401)

        const reset = await request('/api/auth/user/forgot-password', { method: 'POST', body: { email } })
        assert.equal(reset.status, 200)
        const unknown = await request('/api/auth/user/forgot-password', { method: 'POST', body: { email: randomUUID() + '@example.test' } })
        assert.deepEqual(unknown.payload, reset.payload)

        for (const filename of await fs.readdir('.dev-mail')) {
            const candidate = path.join('.dev-mail', filename)
            if (!filename.endsWith('.html')) continue
            const html = await fs.readFile(candidate, 'utf8').catch((error) => {
                if (error.code !== 'ENOENT') throw error
                return ''
            })
            if (!html.includes(email)) continue
            const token = html.match(/reset-password\?token=([A-Za-z0-9_-]{43})/)?.[1]
            assert.ok(token, 'Email contains a password reset link')
            mailPath = candidate
            const saved = await prisma.user.findUnique({ where: { uid: createdUid }, select: { resetToken: true } })
            assert.match(saved.resetToken, /^[a-f0-9]{64}$/)
            assert.notEqual(saved.resetToken, token)

            const body = { newPassword }
            assert.equal((await request('/api/auth/user/reset-password?token=' + token, { method: 'POST', body })).status, 200)
            assert.equal((await request('/api/auth/user/reset-password', { method: 'POST', body: { ...body, token } })).status, 401)
            assert.equal((await login(email, password)).status, 401)
            assert.equal((await login(email, newPassword)).status, 200)
            break
        }
        assert.ok(mailPath, 'Reset mail was written to the local outbox')
    } finally {
        if (createdUid) await prisma.user.deleteMany({ where: { uid: createdUid, email } })
        if (mailPath) await fs.unlink(mailPath)
        await prisma.$disconnect()
    }
})


test('participant email and name login, staff precedence, and expiring team reset', { timeout: 30000 }, async () => {
    const prisma = new PrismaClient()
    const email = 'team-auth-test-' + randomUUID() + '@example.test'
    const name = 'Team Auth ' + randomUUID()
    const password = randomUUID() + 'Px2!'
    const newPassword = randomUUID() + 'Py3!'
    const staffPassword = randomUUID() + 'Sz4!'
    let teamUid
    let staffUid
    const mailPaths = []
    const outbox = '.dev-mail'

    async function resetToken() {
        const oldFiles = new Set(await fs.readdir(outbox).catch((error) => {
            if (error.code === 'ENOENT') return []
            throw error
        }))
        const result = await request('/api/auth/user/forgot-password', { method: 'POST', body: { email } })
        assert.equal(result.status, 200)
        for (const filename of await fs.readdir(outbox)) {
            if (oldFiles.has(filename) || !filename.endsWith('.html')) continue
            const candidate = path.join(outbox, filename)
            const html = await fs.readFile(candidate, 'utf8').catch((error) => {
                if (error.code === 'ENOENT') return ''
                throw error
            })
            if (!html.includes(email)) continue
            const token = html.match(/reset-password\?token=([A-Za-z0-9_-]{43})/)?.[1]
            assert.ok(token)
            mailPaths.push(candidate)
            return token
        }
        assert.fail('Reset mail was not found in the local outbox.')
    }

    try {
        const team = await prisma.team.create({
            data: { email, name, password: await bcrypt.hash(password, 10), school: 'QA', category: 'SOCCER' },
            select: { uid: true },
        })
        teamUid = team.uid
        const admin = await login(process.env.DEV_ADMIN_EMAIL, process.env.DEV_ADMIN_PASSWORD)
        assert.equal(admin.status, 200)
        const adminToken = admin.payload.data.token
        const staffInput = { name: 'Legacy Staff Email', email, password: staffPassword, role: 'REFREE' }
        assert.equal((await request('/api/auth/user/register', { method: 'POST', body: staffInput, token: adminToken })).status, 409)

        const participant = await login(email.toUpperCase(), password)
        assert.equal(participant.status, 200)
        const accessToken = participant.payload.data.token
        assert.equal((await request('/api/teams/profile', { token: accessToken })).payload.data.uid, teamUid)
        assert.equal((await request('/api/auth/users', { token: accessToken })).status, 403)
        assert.equal((await request('/api/teams/get-all', { token: accessToken })).status, 403)

        const byName = await request('/api/auth/participant/login', { method: 'POST', body: { name, password } })
        assert.equal(byName.status, 200)
        assert.ok(byName.payload.data.access_token)

        const expired = await resetToken()
        const stored = await prisma.team.findUniqueOrThrow({ where: { uid: teamUid }, select: { resetToken: true, resetTokenExpiresAt: true } })
        assert.match(stored.resetToken, /^[a-f0-9]{64}$/)
        assert.notEqual(stored.resetToken, expired)
        assert.ok(stored.resetTokenExpiresAt > new Date())
        await prisma.team.update({ where: { uid: teamUid }, data: { resetTokenExpiresAt: new Date(0) } })
        assert.equal((await request('/api/auth/user/reset-password', { method: 'POST', body: { token: expired, newPassword } })).status, 401)

        const valid = await resetToken()
        const successful = await request('/api/auth/user/reset-password', { method: 'POST', body: { token: valid, newPassword } })
        assert.equal(successful.status, 200)
        assert.equal((await request('/api/auth/user/reset-password', { method: 'POST', body: { token: valid, newPassword } })).status, 401)
        assert.equal((await login(email, password)).status, 401)
        assert.equal((await login(email, newPassword)).status, 200)

        // Simulate a duplicate address that predates the cross-account enrollment checks.
        const staff = await prisma.user.create({
            data: { ...staffInput, password: await bcrypt.hash(staffPassword, 10) },
            select: { uid: true },
        })
        staffUid = staff.uid
        assert.equal((await login(email, newPassword)).status, 401)
        const primary = await login(email, staffPassword)
        assert.equal(primary.status, 200)
        assert.equal((await request('/api/teams/profile', { token: primary.payload.data.token })).status, 403)
        assert.equal((await request('/api/auth/participant/login', { method: 'POST', body: { name, password: newPassword } })).status, 200)

        await resetToken()
        const [staffReset, teamReset] = await Promise.all([
            prisma.user.findUniqueOrThrow({ where: { uid: staffUid }, select: { resetToken: true } }),
            prisma.team.findUniqueOrThrow({ where: { uid: teamUid }, select: { resetToken: true, resetTokenExpiresAt: true } }),
        ])
        assert.match(staffReset.resetToken, /^[a-f0-9]{64}$/)
        assert.deepEqual(teamReset, { resetToken: null, resetTokenExpiresAt: null })
    } finally {
        if (staffUid) await prisma.user.deleteMany({ where: { uid: staffUid, email } })
        if (teamUid) await prisma.team.deleteMany({ where: { uid: teamUid, email } })
        for (const filename of mailPaths) await fs.unlink(filename)
        await prisma.$disconnect()
    }
})
