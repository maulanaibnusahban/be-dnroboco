import { randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import multer from 'multer'
import { HttpError } from './func/http-error'
import { StatusCode } from './types/types'

export const eventUpload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 8 * 1024 * 1024, fields: 12, fieldSize: 16 * 1024 },
})

type Bucket = 'tournaments' | 'certificates'

function directory(bucket: Bucket) {
    return path.resolve(process.env.UPLOAD_ROOT || path.resolve(__dirname, '../../uploads'), bucket)
}

export function eventFilePath(bucket: Bucket, filename: string) {
    if (!/^[a-f0-9-]{36}\.(jpg|png|webp|pdf)$/.test(filename)) {
        throw new HttpError(StatusCode.NOT_FOUND, 'Berkas tidak ditemukan.')
    }
    return path.join(directory(bucket), filename)
}

export async function saveEventFile(bucket: Bucket, buffer: Buffer, extension: string) {
    const filename = randomUUID() + '.' + extension
    await mkdir(directory(bucket), { recursive: true })
    await writeFile(eventFilePath(bucket, filename), buffer, { flag: 'wx' })
    return filename
}

export async function cleanEventFile(bucket: Bucket, filename?: string) {
    if (!filename) return
    try {
        await unlink(eventFilePath(bucket, filename))
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            console.warn('Penghapusan berkas lama gagal.')
        }
    }
}

export function imageExtension(buffer: Buffer) {
    if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
    if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg'
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    throw new HttpError(StatusCode.BAD_REQUEST, 'Gunakan gambar PNG, JPEG atau WebP.')
}
