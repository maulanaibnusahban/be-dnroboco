import assert from 'node:assert/strict'
import bcrypt from 'bcrypt'

const hour = 60 * 60 * 1000
const threeMinutes = 180_000

export function requireFixtureDatabase(origin) {
    const database = new URL(process.env.DATABASE_URL ?? '')
    assert.notEqual(process.env.NODE_ENV, 'production')
    assert.equal(database.protocol, 'mysql:')
    assert.match(database.pathname, /^\/dnroboco_qa(?:_[a-z0-9]+)*$/, 'Provision an isolated dnroboco_qa database for match fixtures.')
    assert.ok(['localhost', '127.0.0.1'].includes(database.hostname))
    assert.ok(['localhost', '127.0.0.1'].includes(origin.hostname))
}

export function fixtureDates() {
    const now = Date.now()
    return { startDate: new Date(now - 36 * hour).toISOString(), endDate: new Date(now + 24 * hour).toISOString() }
}

export async function matchOperations({ api, prisma, admin, tournament, tag, categories }) {
    const officials = new Map()
    for (const category of categories) {
        const email = 'qa-referee-' + category.toLowerCase() + '-' + tag + '@example.test'
        const password = 'Qa-Ref!' + tag
        const { uid } = await prisma.user.create({
            data: { name: 'QA Referee ' + category + ' ' + tag, email, password: await bcrypt.hash(password, 10),
                role: 'REFREE', refereeCategory: category },
        })
        const field = await api('/api/operations/tournaments/' + tournament.uid + '/fields', {
            method: 'POST', token: admin, expected: 201, body: { code: category === 'SOCCER' ? 'SC-QA' : 'SM-QA',
                name: 'QA ' + category + ' Field', category, refereeId: uid, status: 'AVAILABLE' },
        })
        const { token } = await api('/api/auth/user/login', { method: 'POST', body: { email, password } })
        officials.set(category, { field: field.uid, referee: uid, token, slots: 0 })
    }

    function officialFor(match) {
        const official = officials.get(match.category)
        assert.ok(official, 'The category has a QA field and referee.')
        return official
    }

    async function schedule(match) {
        const official = officialFor(match)
        // Past, disjoint reservation windows allow quick tests through the real readiness rules.
        const scheduledAt = new Date(new Date(tournament.startDate).getTime() + (++official.slots) * hour).toISOString()
        await api('/api/operations/tournaments/' + tournament.uid + '/matches/' + match.uid, {
            method: 'PATCH', token: admin, body: { scheduledAt, fieldId: official.field },
        })
        return official
    }

    async function play(match, winnerId = match.teamAId, outsideTeamId) {
        const { referee, token } = await schedule(match)
        const recorded = await api('/api/matches/round/' + match.uid, { token })
        assert.equal(recorded.refereeId, referee)
        const round = await api('/api/matches/round/' + match.tournamentId + '/create/' + match.uid, { method: 'POST', token })
        const scorePath = '/api/matches/score/update/' + match.uid
        const soccer = match.category === 'SOCCER'
        const goal = { teamId: winnerId, type: soccer ? 'GOAL' : 'KNOCKOUT', value: 1, minute: 0, roundId: round.uid }
        const first = round.periods?.[0]
        if (outsideTeamId) {
            await api(scorePath, { method: 'PUT', token, expected: 400,
                body: { ...goal, teamId: outsideTeamId, periodId: first?.uid } })
            assert.equal(await prisma.logScore.count({ where: { matchId: match.uid } }), 0)
        }

        let finished
        if (soccer) {
            assert.equal(first.number, 1)
            assert.equal(first.durationMs, threeMinutes)
            assert.equal(first.status, 'RUNNING')
            const periodPath = '/api/matches/period/' + match.uid
            const action = (command, period, expected = 200) => api(periodPath, {
                method: 'POST', token, expected, body: { action: command, periodId: period.uid, roundId: round.uid },
            })
            await api(scorePath, { method: 'PUT', token, body: { ...goal, periodId: first.uid } })
            // This updates only the fresh QA clock. Match and timeline transitions still go through HTTP.
            await prisma.matchPeriod.update({ where: { uid: first.uid }, data: { runningSince: new Date(Date.now() - threeMinutes) } })
            assert.equal((await action('FINISH', first)).status, 'ONGOING')
            const afterHalfTime = await action('START_SECOND_HALF', first)
            const second = afterHalfTime.rounds.find(({ uid }) => uid === round.uid).periods[1]
            assert.equal(second.number, 2)
            assert.equal(second.durationMs, threeMinutes)
            await api(scorePath, { method: 'PUT', token, body: { ...goal, periodId: second.uid } })
            await prisma.matchPeriod.update({ where: { uid: second.uid }, data: { runningSince: new Date(Date.now() - threeMinutes) } })
            finished = await action('FINISH', second)
            const goalEvents = finished.events.filter((event) => event.type === 'GOAL')
            assert.deepEqual(goalEvents.map((event) => event.periodNumber), [1, 2])
            for (const type of ['MATCH_STARTED', 'FIRST_HALF_STARTED', 'FIRST_HALF_ENDED', 'HALF_TIME_STARTED',
                'SECOND_HALF_STARTED', 'SECOND_HALF_ENDED', 'MATCH_FINISHED']) {
                assert.ok(finished.timelineEvents.some((event) => event.type === type))
            }
            assert.equal(winnerId === finished.teamAId ? finished.scoreA : finished.scoreB, 2)
        } else {
            assert.equal(round.periods?.length ?? 0, 0)
            finished = await api(scorePath, { method: 'PUT', token, body: goal })
            assert.equal(finished.events[0].type, 'KNOCKOUT')
        }
        assert.equal(finished.status, 'FINISHED')
        assert.equal(finished.winnerId, winnerId)
        return finished
    }

    return { play, schedule, officialFor }
}

