import { createHash, randomBytes } from 'node:crypto'
import { config } from '../config/env'
import { prisma } from '../config/prisma'
import { generateToken } from '../utils/func/jwt'
import { createUser, getUserByEmail } from './global/user.service'
import { comparePassword, hashPassword } from '../utils/func/global'
import { HttpError } from '../utils/func/http-error'
import { ILoginTeamInput, ILoginUserInput, IRegisterUserInput, IResponseLogin } from '../utils/types/auth'
import { canSendMail, sendForgotPasswordEmail } from '../utils/func/mailer'
import { StatusCode } from '../utils/types/types'

const digestResetToken = (token: string, participant: boolean) =>
    createHash('sha256').update(participant ? 'team:' + token : token).digest('hex')

const teamCredentials = { uid: true, email: true, name: true, password: true } as const

async function findAccountByEmail(email: string) {
    const staff = await getUserByEmail(email)
    if (staff) return staff

    const team = await prisma.team.findUnique({ where: { email }, select: teamCredentials })
    return team ? { ...team, role: 'PARTICIPANT' as const } : null
}

export const registerService = (data: IRegisterUserInput) => createUser(data)

export async function loginUser(data: ILoginUserInput): Promise<IResponseLogin> {
    const account = await findAccountByEmail(data.email)
    if (!account || !(await comparePassword(data.password, account.password))) {
        throw new HttpError(StatusCode.UNAUTHORIZED, 'Email atau password tidak valid.')
    }

    const { uid, email, name, role } = account
    return { access_token: generateToken({ uid, email, name, role }) }
}

export async function loginTeam(data: ILoginTeamInput): Promise<IResponseLogin> {
    const team = await prisma.team.findUnique({ where: { name: data.name }, select: teamCredentials })
    if (!team || !(await comparePassword(data.password, team.password))) {
        throw new HttpError(StatusCode.UNAUTHORIZED, 'Nama tim atau password tidak valid.')
    }

    return { access_token: generateToken({ uid: team.uid, email: team.email, name: team.name, role: 'PARTICIPANT' }) }
}

export async function forgotPasswordService(email: string) {
    if (!canSendMail()) {
        throw new HttpError(StatusCode.SERVICE_UNAVAILABLE, 'Layanan email belum tersedia.')
    }

    const account = await findAccountByEmail(email)
    if (!account) return

    const participant = account.role === 'PARTICIPANT'
    const token = randomBytes(32).toString('base64url')
    const resetToken = digestResetToken(token, participant)
    const resetTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000)
    const resetLink = new URL('/auth/reset-password', config.frontendUrl)
    resetLink.searchParams.set('token', token)

    const where = { uid: account.uid }
    const data = { resetToken, resetTokenExpiresAt }
    const update = participant
        ? await prisma.team.updateMany({ where, data })
        : await prisma.user.updateMany({ where, data })
    if (!update.count) return

    try {
        await sendForgotPasswordEmail(account.email, resetLink.toString())
    } catch (error) {
        const clear = { where: { uid: account.uid, resetToken }, data: { resetToken: null, resetTokenExpiresAt: null } }
        if (participant) await prisma.team.updateMany(clear)
        else await prisma.user.updateMany(clear)
        console.error('[Mail] Failed to deliver password reset email', error instanceof Error ? error.name : 'Unknown error')
    }
}

export async function resetPasswordService(newPassword: string, token: string) {
    const data = { password: await hashPassword(newPassword), resetToken: null, resetTokenExpiresAt: null }
    const resetTokenExpiresAt = { gt: new Date() }
    const staff = await prisma.user.updateMany({ where: { resetToken: digestResetToken(token, false), resetTokenExpiresAt }, data })
    if (staff.count) return

    const team = await prisma.team.updateMany({ where: { resetToken: digestResetToken(token, true), resetTokenExpiresAt }, data })
    if (!team.count) throw new HttpError(StatusCode.UNAUTHORIZED, 'Token tidak valid atau kedaluwarsa.')
}
