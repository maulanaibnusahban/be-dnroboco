import { RequestHandler } from 'express'
import { UserRole } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../config/prisma'
import { registerService } from '../../service/auth.service'
import { HttpError } from '../../utils/func/http-error'
import { sendResponse } from '../../utils/func/res'
import { StatusCode } from '../../utils/types/types'

const account = z.object({
    email: z.email().max(191).transform((email) => email.toLowerCase()),
    name: z.string().trim().min(1).max(191),
    password: z.string().min(8).refine((password) => Buffer.byteLength(password) <= 72),
    role: z.enum(UserRole).default(UserRole.PENDAF),
})

export const registerUserController: RequestHandler = async (req, res) => {
    const parsed = account.safeParse(req.body)
    if (!parsed.success) throw new HttpError(StatusCode.BAD_REQUEST, 'Isi nama, email, peran, dan password yang valid.')

    const user = await registerService(parsed.data)
    sendResponse(res, StatusCode.CREATED, 'Akun staf dibuat.', user)
}

export const listUsersController: RequestHandler = async (_req, res) => {
    const users = await prisma.user.findMany({
        select: { uid: true, email: true, name: true, role: true },
        orderBy: [{ name: 'asc' }, { uid: 'asc' }],
    })
    sendResponse(res, StatusCode.SUCCESS, 'Daftar staf.', users)
}
