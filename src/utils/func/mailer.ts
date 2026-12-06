import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import QRCode from 'qrcode'
import { Resend } from 'resend'
import { config } from '../../config/env'
import { templateForgotPassword, templateSendQr } from '../../template/mail-page/template'

const escapeHtml = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export const canSendMail = () => !!(config.resendApiKey && config.mailFrom) || !config.production

async function sendMail(to: string, subject: string, html: string, qr?: Buffer) {
    if (config.resendApiKey && config.mailFrom) {
        const resend = new Resend(config.resendApiKey)
        const { data, error } = await resend.emails.send({
            from: config.mailFrom,
            to,
            subject,
            html,
            attachments: qr ? [{
                content: qr,
                filename: 'qr-pendaftaran.png',
                contentType: 'image/png',
                contentId: 'dnroboco-registration-qr',
            }] : undefined,
        })
        if (error || !data) throw new Error('Email delivery failed')
        return data
    }

    if (config.production) throw new Error('Mail delivery is not configured')

    const directory = path.resolve('.dev-mail')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const filename = randomUUID() + '.html'
    await writeFile(path.join(directory, filename), html, { flag: 'wx', mode: 0o600 })
    return { id: filename }
}

export const sendForgotPasswordEmail = (email: string, resetLink: string) =>
    sendMail(email, 'Lupa password akun DN ROBOCO', templateForgotPassword(escapeHtml(email), escapeHtml(resetLink)))

export async function sendQrImage(email: string, token: string, name: string, verifiedAt: string) {
    const png = await QRCode.toBuffer(token, { width: 300, margin: 2 })
    const qrSource = config.resendApiKey && config.mailFrom
        ? 'cid:dnroboco-registration-qr'
        : 'data:image/png;base64,' + png.toString('base64')
    const html = await templateSendQr(qrSource, escapeHtml(name), escapeHtml(verifiedAt))
    return sendMail(email, 'QR Pendaftaran DN ROBOCO', html, png)
}
