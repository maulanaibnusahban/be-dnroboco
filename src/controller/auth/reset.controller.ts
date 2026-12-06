import { RequestHandler } from 'express'
import { z } from 'zod'
import { resetPasswordService } from '../../service/auth.service'
import { HttpError } from '../../utils/func/http-error'
import { sendResponse } from '../../utils/func/res'
import { StatusCode } from '../../utils/types/types'

const resetRequest = z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    newPassword: z.string().min(8).refine((password) => Buffer.byteLength(password) <= 72),
})

export const resetPasswordController: RequestHandler = async (req, res) => {
    const parsed = resetRequest.safeParse({
        token: req.body?.token ?? req.query.token,
        newPassword: req.body?.newPassword,
    })
    if (!parsed.success) throw new HttpError(StatusCode.BAD_REQUEST, 'Isi token dan password baru yang valid.')

    await resetPasswordService(parsed.data.newPassword, parsed.data.token)
    sendResponse(res, StatusCode.SUCCESS, 'Password berhasil diperbarui.')
}
