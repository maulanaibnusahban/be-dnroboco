import { StatusCode } from '../types/types'

export class HttpError extends Error {
    constructor(readonly statusCode: StatusCode, message: string) {
        super(message)
    }
}
