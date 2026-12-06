import { prisma } from '../../config/prisma'
import { hashPassword } from '../../utils/func/global'
import { HttpError } from '../../utils/func/http-error'
import { IRegisterUserInput } from '../../utils/types/auth'
import { StatusCode } from '../../utils/types/types'

export const getUserByEmail = (email: string) => prisma.user.findUnique({
    where: { email },
    select: { uid: true, email: true, name: true, role: true, password: true },
})

export async function createUser(data: IRegisterUserInput) {
    const password = await hashPassword(data.password)
    return prisma.$transaction(async (tx) => {
        const team = await tx.team.findUnique({ where: { email: data.email }, select: { uid: true } })
        if (team) throw new HttpError(StatusCode.CONFLICT, 'Email sudah digunakan.')

        return tx.user.create({
            data: { email: data.email, name: data.name, role: data.role, password },
            select: { uid: true, email: true, name: true, role: true },
        })
    }, { isolationLevel: 'Serializable' })
}
