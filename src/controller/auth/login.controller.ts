import { RequestHandler } from 'express'
import { z } from 'zod'
import { sendResponse } from '../../utils/func/res'
import { HttpError } from '../../utils/func/http-error'
import { loginTeam, loginUser } from '../../service/auth.service'
import { StatusCode } from '../../utils/types/types'

const emailLogin = z.object({ email: z.email().max(191).transform((email) => email.toLowerCase()), password: z.string().min(1).max(512) })
const teamLogin = z.object({ name: z.string().trim().min(1).max(191), password: z.string().min(1).max(512) })

export const loginUserController: RequestHandler = async (req, res) => {
    const parsed = emailLogin.safeParse(req.body)
    if (!parsed.success) throw new HttpError(StatusCode.BAD_REQUEST, 'Isi email dan password yang valid.')

    const { access_token: token } = await loginUser(parsed.data)
    sendResponse(res, StatusCode.SUCCESS, 'Login berhasil.', { token })
}

export const loginTeamController: RequestHandler = async (req, res) => {
    const parsed = teamLogin.safeParse(req.body)
    if (!parsed.success) throw new HttpError(StatusCode.BAD_REQUEST, 'Isi nama tim dan password yang valid.')

    const result = await loginTeam(parsed.data)
    sendResponse(res, StatusCode.SUCCESS, 'Login berhasil.', result)
}
