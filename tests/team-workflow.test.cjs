const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { PrismaClient } = require('@prisma/client')

const origin = process.env.QA_API_URL || 'http://127.0.0.1:3001'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+b6X0AAAAASUVORK5CYII=', 'base64')

async function request(path, status, options = {}) {
    const headers = {}
    let body = options.data
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    if (body && !(body instanceof FormData)) {
        headers['Content-Type'] = 'application/json'
        body = JSON.stringify(body)
    }
    const response = await fetch(new URL(path, origin), { method: options.method || 'GET', headers, body })
    assert.equal(response.status, status, `${options.method || 'GET'} ${path}`)
    return options.binary ? response : (await response.json()).data
}

function registration(team, invoice = image) {
    const form = new FormData()
    for (const [key, value] of Object.entries(team)) form.append(key, value)
    form.append('invoice', new Blob([invoice], { type: 'image/png' }), 'invoice.png')
    form.append('logo', new Blob([image], { type: 'image/png' }), 'logo.png')
    form.append('participantsName', 'Anggota Pengujian')
    form.append('participantsRoleInTeam', 'LEADER')
    form.append('participantsPhone', '080000000000')
    form.append('participantsTwibbon', 'https://example.test/twibbon')
    form.append('participantsImage', new Blob([image], { type: 'image/png' }), 'participant.png')
    form.append('participantsIdentityCardImage', new Blob([image], { type: 'image/png' }), 'identity.png')
    return form
}

test('registration, profile, payment verification, private files and idempotent attendance', async () => {
    const database = new URL(process.env.DATABASE_URL)
    assert.equal(database.protocol, 'mysql:')
    assert.ok(['localhost', '127.0.0.1'].includes(database.hostname), 'local MySQL required')
    assert.equal(database.pathname, '/dnroboco')
    assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname), 'local API required')
    assert.ok(process.env.DEV_ADMIN_EMAIL && process.env.DEV_ADMIN_PASSWORD, 'seeded admin setup required')
    const prisma = new PrismaClient()
    try {
        const nonce = randomBytes(5).toString('hex')
        const prefix = `QA-${nonce}`
        const tournament = await prisma.tournament.create({ data: {
            name: `${prefix} Turnamen`,
            slug: prefix.toLowerCase(),
            startDate: new Date(),
            stageType: 'SINGLE_STAGE',
        } })
        const publicTeam = {
            name: `${prefix} Publik`,
            email: `${nonce}-public@example.test`,
            communityName: `${prefix} Komunitas`,
            password: `Qa!1${nonce}`,
            confirmPassword: `Qa!1${nonce}`,
            category: 'SOCCER',
            tournamentId: tournament.uid,
        }

        const admin = await request('/api/auth/user/login', 200, { method: 'POST', data: {
            email: process.env.DEV_ADMIN_EMAIL,
            password: process.env.DEV_ADMIN_PASSWORD,
        } })
        const adminToken = admin.token
        assert.ok(adminToken)

        await request('/api/teams/get-all', 401)
        await request('/api/teams/registration', 400, { method: 'POST', data: registration(publicTeam, Buffer.from('not an image')) })
        const created = await request('/api/teams/registration', 201, { method: 'POST', data: registration(publicTeam) })
        assert.equal(created.team.name, publicTeam.name)
        assert.equal(created.team.community.name, publicTeam.communityName)
        assert.ok(!Object.hasOwn(created.team, 'password'))
        assert.equal(created.participants[0].phone, '080000000000')
        const entry = created.team.registrations[0]
        assert.equal(entry.status, 'PENDING')
        assert.equal(entry.qrUrl, null)
        await request('/api/teams/registration', 409, { method: 'POST', data: registration(publicTeam) })

        await request(entry.invoice, 401)
        const invoice = await request(entry.invoice, 200, { token: adminToken, binary: true })
        assert.match(invoice.headers.get('cache-control'), /no-store/)
        assert.equal(Buffer.compare(Buffer.from(await invoice.arrayBuffer()), image), 0)
        await request(created.team.logo, 200, { binary: true })

        const staffTeam = await request('/api/teams/create-by-admin', 201, { method: 'POST', token: adminToken, data: {
            ...publicTeam,
            name: `${prefix} Kedua`,
            email: `${nonce}-staff@example.test`,
            password: '',
            participantsName: ['Peserta Kedua'],
            participantsRoleInTeam: ['LEADER'],
            participantsPhone: [''],
            participantsTwibbon: [''],
        } })
        assert.equal(staffTeam.team.registrations[0].invoice, null)
        const login = async (name, password = publicTeam.password) => (await request('/api/auth/participant/login', 200, {
            method: 'POST',
            data: { name, password },
        })).access_token
        const firstToken = await login(publicTeam.name)
        const unified = await request('/api/auth/user/login', 200, { method: 'POST', data: {
            email: publicTeam.email,
            password: publicTeam.password,
        } })
        const unifiedProfile = await request('/api/teams/profile', 200, { token: unified.token })
        assert.equal(unifiedProfile.uid, created.team.uid)
        await request('/api/auth/users', 403, { token: unified.token })
        assert.ok(staffTeam.initialPassword)
        const secondToken = await login(staffTeam.team.name, staffTeam.initialPassword)
        assert.ok(firstToken && secondToken)
        await request(entry.invoice, 404, { token: secondToken })
        await request(entry.invoice, 200, { token: firstToken, binary: true })

        const found = await request(`/api/teams/get-all?search=${prefix}&category=SOCCER&status=PENDING&pageSize=1&page=1`, 200, { token: adminToken })
        const next = await request(`/api/teams/get-all?search=${prefix}&category=SOCCER&status=PENDING&pageSize=1&page=2`, 200, { token: adminToken })
        assert.equal(found.length, 1)
        assert.equal(next.length, 1)
        assert.notEqual(found[0].uid, next[0].uid)
        const profile = await request('/api/teams/profile', 200, { token: firstToken })
        assert.equal(profile.community, publicTeam.communityName)
        assert.equal(profile.registrations[0].uid, entry.uid)

        const statuses = `/api/teams/update/${entry.uid}/status`
        await request(statuses, 403, { method: 'PUT', token: firstToken, data: { status: 'APPROVED' } })
        const approved = await request(statuses, 200, { method: 'PUT', token: adminToken, data: { status: 'APPROVED' } })
        assert.equal(approved.status, 'APPROVED')
        assert.equal(approved.qrUrl, `/api/teams/files/qr/${entry.uid}`)
        assert.ok(!Object.hasOwn(approved, 'qrToken'))
        await request(approved.qrUrl, 404, { token: secondToken })
        const qr = await request(approved.qrUrl, 200, { token: firstToken, binary: true })
        assert.equal(qr.headers.get('content-type'), 'image/png')
        const saved = await prisma.registration.findUniqueOrThrow({ where: { uid: entry.uid } })
        const scan = (token, status) => request('/api/teams/attendeance', status, { method: 'POST', token: adminToken, data: { token } })
        await scan('not-a-registration-token', 404)
        const scans = await Promise.all([scan(saved.qrToken, 200), scan(saved.qrToken, 200)])
        assert.equal(scans[0].uid, scans[1].uid)
        assert.equal(scans[0].scannedAt, scans[1].scannedAt)
        assert.ok(scans[0].isPresent)
        await request(statuses, 409, { method: 'PUT', token: adminToken, data: { status: 'REJECTED' } })
        await request(`/api/teams/delete/${created.team.uid}`, 409, { method: 'DELETE', token: adminToken })

        const renamed = `${prefix} Selesai`
        const newPassword = `New!1${nonce}`
        const update = new FormData()
        update.append('name', renamed)
        update.append('currentPassword', publicTeam.password)
        update.append('password', newPassword)
        update.append('confirmPassword', newPassword)
        await request('/api/teams/update', 200, { method: 'PUT', token: firstToken, data: update })
        const updatedToken = await login(renamed, newPassword)
        const dashboard = await request('/api/teams/dashboard', 200, { token: updatedToken })
        assert.equal(dashboard.team.name, renamed)
        assert.equal(dashboard.team.registrations[0].attendeance.isPresent, true)
        assert.equal(dashboard.communityStanding.name, publicTeam.communityName)
        assert.deepEqual(dashboard.matchHistory, [])
        const rank = await request(`/api/teams/community/rank?tournamentId=${tournament.uid}`, 200)
        assert.equal(rank.communities[0].uid, created.team.communityId)
        assert.deepEqual(rank.communities[0].team.map(({ name }) => name), [renamed])
    } finally {
        await prisma.$disconnect()
    }
})