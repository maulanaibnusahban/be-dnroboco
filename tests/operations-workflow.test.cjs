const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const bcrypt = require('bcrypt')
const { PrismaClient } = require('@prisma/client')

const db = new URL(process.env.DATABASE_URL)
const api = new URL(process.env.OPERATIONS_TEST_URL || 'http://127.0.0.1:3101')
const loopback = (host) => ['localhost', '127.0.0.1', '[::1]'].includes(host)
assert.ok(db.protocol === 'mysql:' && loopback(db.hostname) && /^\/dnroboco_qa_[a-z0-9_]+$/.test(db.pathname), 'Use an isolated dnroboco_qa_* test database.')
assert.ok(api.protocol === 'http:' && loopback(api.hostname) && api.port === '3101', 'Use the isolated backend on port 3101.')
const prisma = new PrismaClient()
const tag = randomUUID().slice(0, 8)
const hour = 60 * 60 * 1000
const now = Date.now()
const due = new Date(now - 6 * hour)
const localUrl = (path) => new URL('/api' + path, api)
const password = 'test-' + randomUUID()

async function request(method, path, { token, data, status = 200 } = {}) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(localUrl(path), { method, headers, body: data === undefined ? undefined : JSON.stringify(data) })
    const json = await response.json()
    const expected = Array.isArray(status) ? status : [status]
    assert.ok(expected.includes(response.status), method + ' ' + path + ' => ' + response.status + '\n' + json.message)
    return json
}

async function login(email, value) {
    return (await request('POST', '/auth/user/login', { data: { email, password: value } })).data.token
}

async function main() {
    const admin = await login(process.env.DEV_ADMIN_EMAIL, process.env.DEV_ADMIN_PASSWORD)
    const tournament = await prisma.tournament.create({ data: {
        name: 'Operations QA ' + tag,
        slug: 'operations-qa-' + tag,
        stageType: 'DOUBLE_STAGE',
        playoffType: 'DOUBLE_ELIM',
        startDate: new Date(now - 24 * hour),
        endDate: new Date(now + 24 * hour),
        settings: { create: { groupBestOf: 1, roundDurationSumo: 5 } },
    } })
    const operations = '/operations/tournaments/' + tournament.uid
    const hash = await bcrypt.hash(password, 10)
    const officials = []
    const teams = new Map()
    for (const category of ['SOCCER', 'SUMO']) {
        for (let slot = 1; slot <= 2; slot++) {
            const email = category.toLowerCase() + slot + '.' + tag + '@dnroboco.com'
            const user = await prisma.user.create({ data: {
                name: category + ' QA ' + slot, username: email.split('@')[0], email, password: hash,
                role: 'REFREE', refereeCategory: category,
            } })
            const field = (await request('POST', operations + '/fields', { token: admin, status: 201, data: {
                code: category === 'SOCCER' ? 'SC-0' + slot : 'SM-0' + slot,
                name: category + ' QA field ' + slot, status: 'AVAILABLE', category, refereeId: user.uid,
            } })).data
            officials.push({ user, field, token: await login(email, password) })
        }
        await prisma.team.createMany({ data: Array.from({ length: 4 }, (_, index) => ({
            name: category + ' QA Team ' + (index + 1) + ' ' + tag,
            email: category.toLowerCase() + '-team-' + (index + 1) + '.' + tag + '@dnroboco.com',
            category, school: 'QA', password: hash,
        })) })
        teams.set(category, await prisma.team.findMany({
            where: { name: { endsWith: tag }, category }, orderBy: { name: 'asc' },
        }))
    }
    const soccer1 = officials[0]
    const soccer2 = officials[1]
    const sumo1 = officials[2]
    await request('GET', operations, { token: soccer1.token, status: 403 })
    await request('GET', '/auth/users', { token: soccer1.token, status: 403 })
    await request('POST', operations + '/fields', { token: admin, status: 409, data: {
        code: 'QA-WRONG', name: 'Wrong category', status: 'AVAILABLE', category: 'SOCCER', refereeId: sumo1.user.uid,
    } })

    const matchRows = []
    const fixture = async (label, category, alpha, beta, tournamentId = tournament.uid) => {
        const [teamAId, teamBId] = [teams.get(category)[alpha].uid, teams.get(category)[beta].uid]
        return prisma.match.create({ data: {
            tournamentId, roundLabel: label, category,
            teamAId, teamBId, status: 'SCHEDULED', bestOf: 1,
        } })
    }
    matchRows.push(await fixture('01', 'SOCCER', 0, 1))
    matchRows.push(await fixture('02', 'SOCCER', 2, 3))
    matchRows.push(await fixture('03', 'SUMO', 0, 1))
    matchRows.push(await fixture('04', 'SUMO', 2, 3))
    const teamConflict = await fixture('05', 'SOCCER', 0, 2)
    const waiting = await fixture('06', 'SUMO', 0, 2)
    await prisma.match.update({ where: { uid: matchRows[2].uid }, data: { nextMatchWinId: waiting.uid } })

    const automatic = (await request('POST', operations + '/assign', { token: admin, data: { startAt: due, turnoverMinutes: 1 } })).data
    assert.equal(automatic.assigned, 5)
    assert.equal(automatic.pending, 1)
    const repeat = (await request('POST', operations + '/assign', { token: admin, data: { startAt: due, turnoverMinutes: 1 } })).data
    assert.equal(repeat.assigned, 0)
    const overview = (await request('GET', operations, { token: admin })).data
    const assigned = matchRows.map((match) => overview.matches.find(({ uid }) => uid === match.uid))
    assert.equal(new Set(assigned.map(({ fieldId }) => fieldId)).size, 4)
    assert.equal(new Set(assigned.map(({ refereeId }) => refereeId)).size, 4)
    assert.equal(new Set(assigned.map(({ scheduledAt }) => scheduledAt)).size, 1)
    assert.ok(assigned.every((match) => match.field.category === match.category && match.readiness.state === 'READY'))
    const waitingMatch = overview.matches.find(({ uid }) => uid === waiting.uid)
    assert.equal(waitingMatch.fieldId, null)
    assert.match(waitingMatch.readiness.reason, /sumber/)
    await request('PATCH', operations + '/matches/' + waiting.uid, { token: admin, status: 409, data: {
        fieldId: sumo1.field.uid, scheduledAt: new Date(now - hour),
    } })
    const conflictMatch = overview.matches.find(({ uid }) => uid === teamConflict.uid)
    assert.ok(new Date(conflictMatch.scheduledAt) >= new Date(assigned[0].scheduledEndAt), 'Shared team was scheduled concurrently')

    await request('GET', '/matches/official/' + assigned[2].uid, { token: soccer1.token, status: 403 })
    await request('GET', '/matches/official/' + assigned.find(({ refereeId }) => refereeId === soccer2.user.uid).uid, { token: soccer1.token, status: 403 })
    await request('POST', '/matches/round/' + tournament.uid + '/create/' + assigned[2].uid, { token: soccer1.token, status: 403 })
    const overlap = await request('PATCH', operations + '/matches/' + teamConflict.uid, { token: admin, status: 409, data: {
        fieldId: assigned[0].fieldId, scheduledAt: due,
    } })
    assert.match(overlap.message, /jadwal tersebut/)
    const legacy = await request('PATCH', '/matches/schedule/' + teamConflict.uid, { token: admin, status: 409, data: { scheduledAt: due } })
    assert.match(legacy.message, /jadwal tersebut/)

    const moving = await request('PATCH', operations + '/matches/' + teamConflict.uid, { token: admin, data: {
        fieldId: assigned[1].fieldId, scheduledAt: new Date(now - 4 * hour),
    } })
    assert.equal(moving.data.matchId, teamConflict.uid)
    const audit = await prisma.matchAssignmentChange.findMany({ where: { matchId: teamConflict.uid }, orderBy: { createdAt: 'asc' } })
    assert.equal(audit.length, 2)
    assert.equal(audit[1].previousFieldId, conflictMatch.fieldId)
    assert.ok(audit[1].actorId)

    const extra = (await request('POST', operations + '/fields', { token: admin, status: 201, data: {
        code: 'QA-OFF', name: 'Under maintenance', status: 'MAINTENANCE', category: 'SOCCER', refereeId: null,
    } })).data
    await request('PATCH', operations + '/matches/' + teamConflict.uid, { token: admin, status: 409, data: {
        fieldId: extra.uid, scheduledAt: new Date(now - 3 * hour),
    } })
    await request('DELETE', operations + '/fields/' + extra.uid, { token: admin })

    const tokens = new Map(officials.map(({ token, user }) => [user.uid, token]))
    const start = (match, status = 200, token = tokens.get(match.refereeId)) => request('POST',
        '/matches/round/' + match.tournamentId + '/create/' + match.uid, { token, status })
    const started = await Promise.all(assigned.map((match) => start(match)))
    assert.equal(new Set(started.map(({ data }) => data.uid)).size, 4)
    const duplicate = await Promise.all([start(assigned[0]), start(assigned[0])])
    assert.ok(duplicate.every(({ data }) => data.uid === started[0].data.uid))

    const during = (await request('GET', operations, { token: admin })).data
    assert.equal(during.summary.ongoing, 4)
    assert.equal(during.fields.filter(({ availability, currentMatch }) => availability === 'OCCUPIED'
        && currentMatch?.status === 'ONGOING').length, 4)
    const scoped = (await request('GET', '/operations/referee', { token: soccer1.token })).data
    const localMatches = scoped.matches.filter(({ tournamentId }) => tournamentId === tournament.uid)
    assert.ok(localMatches.length >= 1 && localMatches.every(({ refereeId, fieldId }) => refereeId === soccer1.user.uid && fieldId === soccer1.field.uid))
    const activeConflict = during.matches.find(({ uid }) => uid === teamConflict.uid)
    const conflictingStart = await request('POST', '/matches/round/' + tournament.uid + '/create/' + teamConflict.uid, {
        token: tokens.get(activeConflict.refereeId), status: 409,
    })
    assert.match(conflictingStart.message, /sedang dipakai/)
    const reassignLive = await request('PATCH', operations + '/matches/' + assigned[0].uid, { token: admin, status: 409, data: {
        fieldId: assigned[1].fieldId, scheduledAt: new Date(now - 2 * hour),
    } })
    assert.match(reassignLive.message, /sebelum pertandingan dimulai/)
    await request('PATCH', operations + '/fields/' + assigned[0].fieldId, { token: admin, status: 409, data: { status: 'INACTIVE' } })
    await request('PATCH', '/operations/referees/' + assigned[0].refereeId, { token: admin, status: 409, data: { available: false } })
    const counts = await prisma.matchRound.groupBy({ by: ['matchId'], where: { matchId: { in: assigned.map(({ uid }) => uid) } }, _count: true })
    assert.equal(counts.length, 4)
    assert.ok(counts.every(({ _count }) => _count === 1))
    const finishSumo = (match, roundId, requestId) => request('PUT', '/matches/score/update/' + match.uid, {
        token: tokens.get(match.refereeId), data: {
            teamId: match.teamAId, roundId, requestId, type: 'KNOCKOUT', value: 1, minute: 0,
        },
    })
    const scoreId = randomUUID()
    const replay = await Promise.all([
        finishSumo(assigned[2], started[2].data.uid, scoreId),
        finishSumo(assigned[2], started[2].data.uid, scoreId),
    ])
    assert.ok(replay.every(({ data }) => data.status === 'FINISHED' && data.events.length === 1))
    await finishSumo(assigned[3], started[3].data.uid, randomUUID())

    async function assignAt(match, field, time) {
        await request('PATCH', '/operations/tournaments/' + match.tournamentId + '/matches/' + match.uid, { token: admin, data: {
            fieldId: field.uid, scheduledAt: new Date(now - time * hour),
        } })
        return prisma.match.findUniqueOrThrow({ where: { uid: match.uid } })
    }

    async function race(first, second, message) {
        const outcomes = await Promise.all([start(first, [200, 409]), start(second, [200, 409])])
        assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409])
        assert.match(outcomes.find(({ status }) => status === 409).message, message)
        const winnerIndex = outcomes.findIndex(({ status }) => status === 200)
        const winner = [first, second][winnerIndex]
        assert.equal(await prisma.match.count({ where: { uid: { in: [first.uid, second.uid] }, status: 'ONGOING' } }), 1)
        await finishSumo(winner, outcomes[winnerIndex].data.uid, randomUUID())
    }

    const laneRaceFirst = await assignAt(await fixture('07', 'SUMO', 0, 1), officials[2].field, 3)
    const laneRaceSecond = await assignAt(await fixture('08', 'SUMO', 2, 3), officials[2].field, 2)
    await race(laneRaceFirst, laneRaceSecond, /Lapangan sedang dipakai/)

    const teamRaceFirst = await assignAt(await fixture('09', 'SUMO', 0, 1), officials[2].field, 1.5)
    const teamRaceSecond = await assignAt(await fixture('10', 'SUMO', 0, 2), officials[3].field, 1)
    await race(teamRaceFirst, teamRaceSecond, /Salah satu tim masih bertanding/)

    const shiftRace = await assignAt(await fixture('11', 'SUMO', 2, 3), officials[2].field, 0.75)
    const [startResult, shiftResult] = await Promise.all([
        start(shiftRace, [200, 403]),
        request('PATCH', operations + '/matches/' + shiftRace.uid, { token: admin, status: [200, 409], data: {
            fieldId: officials[3].field.uid, scheduledAt: new Date(now - 0.25 * hour),
        } }),
    ])
    const afterRace = await prisma.match.findUniqueOrThrow({ where: { uid: shiftRace.uid } })
    if (startResult.status === 200) {
        assert.equal(shiftResult.status, 409)
        assert.equal(afterRace.fieldId, officials[2].field.uid)
        assert.equal(afterRace.status, 'ONGOING')
        await finishSumo(afterRace, startResult.data.uid, randomUUID())
    } else {
        assert.equal(shiftResult.status, 200)
        assert.equal(afterRace.fieldId, officials[3].field.uid)
        assert.equal(afterRace.status, 'SCHEDULED')
    }
    const secondTournament = await prisma.tournament.create({ data: {
        name: 'Officials QA ' + tag,
        slug: 'officials-qa-' + tag,
        stageType: 'GROUP_STAGE',
        startDate: new Date(now - 24 * hour),
        endDate: new Date(now + 24 * hour),
    } })
    const secondField = (await request('POST', '/operations/tournaments/' + secondTournament.uid + '/fields', {
        token: admin, status: 201, data: {
            code: 'QA-XREF', name: 'Second event field', category: 'SUMO',
            status: 'AVAILABLE', refereeId: officials[2].user.uid,
        },
    })).data
    const refereeRaceFirst = await assignAt(await fixture('12', 'SUMO', 0, 1), officials[2].field, 5)
    const refereeRaceSecond = await assignAt(await fixture('X-01', 'SUMO', 2, 3, secondTournament.uid), secondField, 4.5)
    await race(refereeRaceFirst, refereeRaceSecond, /Wasit sedang menangani/)
    console.log(JSON.stringify({ fixture: tournament.slug, fields: during.fields.length, parallelMatches: during.summary.ongoing,
        automatic: automatic.assigned, dependencyWaiting: automatic.pending, reassignmentAudit: audit.length,
        protectedRoutes: true, duplicateStart: true, scoreReplay: true, activeConflicts: true,
        fieldRace: true, teamRace: true, reassignmentRace: true, refereeRace: true }))
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
}).finally(() => prisma.$disconnect())

