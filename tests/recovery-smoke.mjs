import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { fixtureDates, matchOperations, requireFixtureDatabase } from './fixture-match-operations.mjs'

const base = new URL(process.env.QA_API_URL ?? process.env.BASE_URL ?? 'http://127.0.0.1:3001')
requireFixtureDatabase(base)
const prisma = new PrismaClient()
const tag = randomBytes(4).toString('hex')
const password = 'Smoke-Test!9' + tag
const sampleImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1xkAAAAASUVORK5CYII=', 'base64')

async function api(path, { method = 'GET', token, body, expected = 200, binary = false } = {}) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {}
    const isMultipart = body instanceof FormData
    if (body && !isMultipart) headers['Content-Type'] = 'application/json'
    const response = await fetch(new URL(path, base), {
        method,
        headers,
        body: body && (isMultipart ? body : JSON.stringify(body)),
        signal: AbortSignal.timeout(15_000),
    })
    if (binary && response.ok) {
        assert.equal(response.status, expected, method + ' ' + path)
        return Buffer.from(await response.arrayBuffer())
    }
    const json = await response.json()
    assert.equal(response.status, expected, method + ' ' + path + ' ' + json.message)
    return json.data
}

function fixtureName(index) {
    return 'QA Roboco ' + tag + ' ' + index
}

async function staff(role) {
    const email = process.env['DEV_' + role + '_EMAIL']
    const password = process.env['DEV_' + role + '_PASSWORD']
    assert.ok(email && password, 'Seed the development ' + role + ' account in .env.')
    return (await api('/api/auth/user/login', { method: 'POST', body: { email, password } })).token
}

async function register(index, category, tournamentId, token) {
    const fields = {
        name: fixtureName(index),
        email: 'qa-' + tag + '-' + index + '@example.test',
        communityName: 'QA Community ' + tag,
        tournamentId,
        category,
        password,
        participantsName: ['QA Leader'],
        participantsRoleInTeam: ['LEADER'],
    }
    if (index > 1) return (await api('/api/teams/create-by-admin', { method: 'POST', token, body: fields, expected: 201 })).team

    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, String(value))
    form.set('confirmPassword', password)
    form.set('participantsPhone', '081234567890')
    form.set('participantsTwibbon', 'https://example.test/twibbon')
    for (const field of ['invoice', 'logo', 'participantsImage', 'participantsIdentityCardImage']) {
        form.set(field, new Blob([sampleImage], { type: 'image/png' }), field + '.png')
    }
    const response = await api('/api/teams/registration', { method: 'POST', body: form, expected: 201 })
    await api('/api/teams/registration', { method: 'POST', body: form, expected: 409 })
    form.set('invoice', new Blob(['not an image'], { type: 'image/png' }), 'invalid.png')
    await api('/api/teams/registration', { method: 'POST', body: form, expected: 400 })
    return response.team
}

function testPdf() {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >>',
    ]
    let document = '%PDF-1.4\n'
    const offsets = objects.map((object, index) => {
        const offset = document.length
        document += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
        return offset
    })
    const xref = document.length
    document += 'xref\n0 4\n0000000000 65535 f \n'
    document += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    document += 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'
    return document
}

try {
    await api('/health')
    const admin = await staff('ADMIN')
    const referee = await staff('REFREE')
    const registrar = await staff('PENDAF')
    await api('/api/teams/get-all', { expected: 401 })
    await api('/api/teams/get-all', { token: referee, expected: 403 })
    await api('/api/auth/user/login', { method: 'POST', body: { email: 'unknown@example.test', password }, expected: 401 })

    const data = {
        name: 'QA - ' + tag,
        slug: 'qa-' + tag,
        ...fixtureDates(),
        stageType: 'DOUBLE_STAGE',
        playoffType: 'DOUBLE_ELIM',
        location: 'Arena uji',
    }
    const tournamentForm = new FormData()
    for (const [key, value] of Object.entries(data)) tournamentForm.set(key, value)
    tournamentForm.set('image', new Blob([sampleImage], { type: 'image/png' }), 'arena.png')
    const tour = await api('/api/tournament/create', { method: 'POST', token: admin, expected: 201, body: tournamentForm })
    await api('/api/tournament/create', { method: 'POST', token: registrar, body: { data }, expected: 403 })
    await api('/api/tournament/create', { method: 'POST', token: admin, body: { data }, expected: 409 })
    assert.deepEqual(await api(tour.image, { binary: true }), sampleImage)
    await api('/api/tournament/get/missing-' + tag, { expected: 404 })
    await api('/api/tournament/update/' + tour.uid, { method: 'PUT', token: admin, body: { location: 'Arena pemulihan' } })
    const bestOf = { groupBestOf: 1, upperBestOf: 1, lowerBestOf: 1, grandFinalBestOf: 1 }
    await api('/api/tournament/' + tour.uid + '/settings/update', { method: 'PUT', token: admin, body: { data: bestOf } })
    const operations = await matchOperations({ api, prisma, admin, tournament: tour, tag, categories: ['SOCCER', 'SUMO'] })

    const teams = []
    for (let index = 1; index <= 5; index++) teams.push(await register(index, index <= 3 ? 'SOCCER' : 'SUMO', tour.uid, registrar))
    const [ownTeam, otherTeam] = teams
    const owner = (await api('/api/auth/participant/login', { method: 'POST', body: { name: ownTeam.name, password } })).access_token
    const other = (await api('/api/auth/participant/login', { method: 'POST', body: { name: otherTeam.name, password } })).access_token
    const invoice = ownTeam.registrations[0].invoice
    await api(invoice, { expected: 401 })
    await api(invoice, { token: other, expected: 404 })
    assert.deepEqual(await api(invoice, { token: owner, binary: true }), sampleImage)

    const pending = await api('/api/teams/get-all?category=SOCCER&status=PENDING&search=' + tag + '&page=2&pageSize=1', { token: registrar })
    assert.equal(pending.length, 1)
    assert.equal(pending[0].category, 'SOCCER')
    await api('/api/teams/profile', { token: owner })
    await api('/api/teams/update', { method: 'PUT', token: owner, body: { name: ownTeam.name + ' Edit' } })
    assert.equal((await api('/api/teams/profile', { token: owner })).name, ownTeam.name + ' Edit')
    for (const team of teams) {
        const uid = team.registrations[0].uid
        await api('/api/teams/update/' + uid + '/status', { method: 'PUT', token: registrar, body: { status: 'APPROVED' } })
    }
    const registration = await prisma.registration.findUniqueOrThrow({ where: { uid: ownTeam.registrations[0].uid } })
    assert.ok(registration.qrToken)
    assert.ok((await api(registration.qrUrl, { token: owner, binary: true })).length > 50)
    await api('/api/teams/attendeance', { method: 'POST', token: registrar, body: { token: 'invalid' }, expected: 404 })
    const scan = async () => api('/api/teams/attendeance', { method: 'POST', token: registrar, body: { token: registration.qrToken } })
    const attendance = await scan()
    const scannedAgain = await scan()
    assert.ok(attendance.isPresent)
    assert.equal(scannedAgain.scannedAt, attendance.scannedAt)

    const groups = await api('/api/groups/create/' + tour.uid, { method: 'POST', token: admin })
    assert.deepEqual(groups.map(({ teams }) => teams.length).sort(), [2, 3])
    assert.equal((await api('/api/groups/create/' + tour.uid, { method: 'POST', token: admin })).length, 2)
    const matches = await api('/api/matches/create/' + tour.uid, { method: 'POST', token: admin })
    assert.equal(matches.length, 4)
    assert.equal((await api('/api/matches/create/' + tour.uid, { method: 'POST', token: admin })).length, 4)
    await api('/api/matches/playoff/' + tour.uid, { method: 'POST', token: admin, expected: 409 })
    const earlier = new Date(new Date(tour.startDate).getTime() + 30 * 60_000).toISOString()
    await api('/api/matches/schedule/' + matches[0].uid, { method: 'PATCH', token: admin, body: { scheduledAt: earlier } })
    await api('/api/matches/round/' + tour.uid + '/create/' + matches[0].uid, { method: 'POST', token: owner, expected: 403 })
    for (const match of matches) await operations.play(match)
    const standings = await api('/api/groups/get/' + tour.uid)
    assert.equal(standings.reduce((count, group) => count + group.teams.reduce((sum, team) => sum + team.matchPlay, 0), 0), 8)
    assert.ok(standings.every((group) => group.teams.every(({ team }) => !('password' in team) && !('email' in team))))
    assert.equal((await api('/api/matches/history?tournamentId=' + tour.uid)).length, 4)
    assert.equal((await api('/api/matches/team/history?tournamentId=' + tour.uid, { token: owner })).length, 2)
    assert.ok((await api('/api/teams/dashboard', { token: owner })).stats)
    const ranking = await api('/api/teams/community/rank?tournamentId=' + tour.uid)
    assert.equal(ranking.communities[0].name, 'QA Community ' + tag)

    const playoff = await api('/api/matches/playoff/' + tour.uid, { method: 'POST', token: admin })
    const upper = playoff.filter(({ bracket, status }) => bracket?.type === 'UPPER' && status === 'SCHEDULED')
    assert.equal(upper.length, 2)
    for (const match of upper) await operations.play(match)
    let detail = await api('/api/tournament/get/' + tour.slug)
    assert.equal(detail.settings.groupBestOf, 1)
    assert.equal(detail.location, 'Arena pemulihan')
    const finals = detail.matches.filter(({ bracket, status }) => bracket?.type === 'GRAND_FINAL' && status === 'SCHEDULED')
    assert.equal(finals.length, 2)
    for (const match of finals) await operations.play(match, match.category === 'SOCCER' ? match.teamBId : match.teamAId)
    detail = await api('/api/tournament/get/' + tour.slug)
    assert.equal(detail.competitionStatus, 'FINISHED')
    assert.equal(detail.categoryResults.length, 2)
    assert.deepEqual(detail.archivedResetMatches, [])
    assert.ok(detail.matches.filter(({ bracket }) => bracket?.type === 'GRAND_FINAL').every(({ bracket }) => bracket.round === 1))
    for (const final of finals) {
        const result = detail.categoryResults.find(({ category }) => category === final.category)
        const lowerWins = final.category === 'SOCCER'
        assert.equal(result.champion.uid, lowerWins ? final.teamBId : final.teamAId)
        assert.equal(result.runnerUp.uid, lowerWins ? final.teamAId : final.teamBId)
        assert.equal(result.finalMatchId, final.uid)
        assert.equal(result.status, 'FINISHED')
    }

    const certificate = new FormData()
    const pdf = testPdf()
    certificate.set('certificate', new Blob([pdf], { type: 'application/pdf' }), 'recovery.pdf')
    const saved = await api('/api/tournament/' + tour.uid + '/certificates/' + ownTeam.uid, { method: 'PUT', token: admin, body: certificate })
    assert.equal((await api('/api/teams/certificate', { token: owner }))[0].uid, saved.uid)
    await api('/api/teams/certificate/' + saved.uid, { token: other, expected: 404 })
    assert.equal((await api('/api/teams/certificate/' + saved.uid, { token: owner, binary: true })).toString(), pdf)

    const disposable = await api('/api/tournament/create', {
        method: 'POST', token: admin, expected: 201, body: { data: { ...data, slug: 'qa-disposable-' + tag } },
    })
    await api('/api/tournament/delete/' + disposable.uid, { method: 'DELETE', token: admin })
    await api('/api/tournament/delete/' + tour.uid, { method: 'DELETE', token: admin, expected: 409 })
    assert.equal(await prisma.match.count({ where: { tournamentId: tour.uid, status: 'FINISHED' } }), 8)
    console.log('Recovery smoke test passed. Fixture tournament: ' + tour.slug)
} finally {
    await prisma.$disconnect()
}
