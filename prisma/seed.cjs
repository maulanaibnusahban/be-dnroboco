require('dotenv/config')
const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcrypt')

const users = [
    { role: 'ADMIN', name: 'Development Admin', alias: 'admin' },
    { role: 'REFREE', name: 'Development Referee', alias: 'refree' },
    { role: 'PENDAF', name: 'Development Registration Staff', alias: 'pendaf' },
]

const officials = [
    { category: 'SOCCER', slot: 1, code: 'SC-01', label: 'Soccer' },
    { category: 'SOCCER', slot: 2, code: 'SC-02', label: 'Soccer' },
    { category: 'SUMO', slot: 1, code: 'SM-01', label: 'Sumo' },
    { category: 'SUMO', slot: 2, code: 'SM-02', label: 'Sumo' },
]

function validateAccount(account, variable) {
    const email = account.email?.trim().toLowerCase()
    const password = account.password
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 8 || Buffer.byteLength(password) > 72) {
        throw new Error('Set a valid email and a password of 8 to 72 bytes for ' + variable)
    }
    return { ...account, email, password }
}

async function ensureAccount(tx, { role, name, email, password, legacyEmail, username, category }) {
    const sameEmailTeam = await tx.team.findUnique({ where: { email }, select: { uid: true } })
    if (sameEmailTeam) throw new Error('A team already uses ' + email)
    const [current, legacy] = await Promise.all([
        tx.user.findUnique({ where: { email } }),
        legacyEmail ? tx.user.findUnique({ where: { email: legacyEmail } }) : null,
    ])
    if (current && legacy) throw new Error('Both development email variants exist for ' + email)
    const account = current ?? legacy
    if (account && account.role !== role) throw new Error('The development account has a different role: ' + email)

    if (!account) {
        return tx.user.create({ data: {
            role, name, email, username, refereeCategory: category, password: await bcrypt.hash(password, 10),
        } })
    }

    const needsPassword = !(await bcrypt.compare(password, account.password))
    const profile = {
        ...(username && !account.username ? { username } : {}),
        ...(category && !account.refereeCategory ? { refereeCategory: category } : {}),
    }
    if (account.email === email && !needsPassword && Object.keys(profile).length === 0) return account
    return tx.user.update({
        where: { uid: account.uid },
        data: {
            email,
            ...profile,
            ...(account.email !== email || needsPassword ? { resetToken: null, resetTokenExpiresAt: null } : {}),
            ...(needsPassword ? { password: await bcrypt.hash(password, 10) } : {}),
        },
    })
}

async function seed() {
    if (process.env.NODE_ENV === 'production') throw new Error('Development seeding is disabled in production')
    const url = new URL(process.env.DATABASE_URL || '')
    if (url.protocol !== 'mysql:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/dnroboco') {
        throw new Error('Development seeding requires the local MySQL database dnroboco')
    }

    const accounts = users.flatMap(({ role, name, alias }) => {
        const email = process.env['DEV_' + role + '_EMAIL']?.trim().toLowerCase()
        const password = process.env['DEV_' + role + '_PASSWORD']
        if (!email && !password && role !== 'ADMIN') return []
        const legacyEmail = email === alias + '@dnroboco.com' ? alias + '@dnroboco.test' : undefined
        return [validateAccount({ name, role, email, password, legacyEmail }, 'DEV_' + role)]
    })
    const slug = process.env.DEV_EVENT_TOURNAMENT_SLUG?.trim()
    const fieldAccounts = slug ? officials.map(({ category, slot, code, label }) => {
        const username = 'referee.' + category.toLowerCase() + slot
        const variable = 'DEV_REFEREE_' + category + slot + '_PASSWORD'
        return validateAccount({
            role: 'REFREE', category, username, code, fieldName: label + ' Field ' + slot,
            name: 'Referee ' + label + ' ' + slot, email: username + '@dnroboco.com', password: process.env[variable],
        }, variable)
    }) : []
    const allAccounts = [...accounts, ...fieldAccounts]
    if (new Set(allAccounts.map(({ email }) => email)).size !== allAccounts.length) {
        throw new Error('Use a different development email address for each account')
    }

    const prisma = new PrismaClient()
    try {
        await prisma.$transaction(async (tx) => {
            const tournament = slug ? await tx.tournament.findUnique({ where: { slug } }) : null
            if (slug && !tournament) throw new Error('The specified development tournament was not found')
            for (const account of accounts) await ensureAccount(tx, account)
            if (tournament) {
                for (const account of fieldAccounts) {
                    const official = await ensureAccount(tx, account)
                    const key = { tournamentId: tournament.uid, code: account.code }
                    if (await tx.tournamentField.findUnique({ where: { tournamentId_code: key } })) continue
                    if (official.refereeCategory !== account.category) {
                        throw new Error('The referee category conflicts with ' + account.code)
                    }
                    const alreadyAssigned = await tx.tournamentField.findUnique({
                        where: { tournamentId_refereeId: { tournamentId: tournament.uid, refereeId: official.uid } },
                    })
                    if (alreadyAssigned) continue
                    await tx.tournamentField.create({
                        data: { ...key, name: account.fieldName, category: account.category, refereeId: official.uid },
                    })
                }
            }
        }, { isolationLevel: 'Serializable', timeout: 30_000 })
        console.log('Development seed verified ' + allAccounts.length + ' staff accounts' + (slug ? ' for ' + slug : '') + '.')
    } finally {
        await prisma.$disconnect()
    }
}

seed().catch((error) => {
    console.error('Development seeding failed:', error.message)
    process.exitCode = 1
})
