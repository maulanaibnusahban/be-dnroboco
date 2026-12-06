import { RequestHandler } from 'express'
import { z } from 'zod'
import { forgotPasswordService } from '../../service/auth.service'
import { HttpError } from '../../utils/func/http-error'
import { sendResponse } from '../../utils/func/res'
import { StatusCode } from '../../utils/types/types'

const forgotRequest = z.object({ email: z.email().max(191).transform((email) => email.toLowerCase()) })

export const forgotPasswordController: RequestHandler = async (req, res) => {
    const parsed = forgotRequest.safeParse(req.body)
    if (!parsed.success) throw new HttpError(StatusCode.BAD_REQUEST, 'Isi alamat email yang valid.')

    await forgotPasswordService(parsed.data.email)
    sendResponse(res, StatusCode.SUCCESS, 'Jika akun tersedia, tautan reset akan dikirim ke email.')
}
