import bcrypt from 'bcrypt'

export const hashPassword = async (pass: string): Promise<string> => {
    return await bcrypt.hash(pass, 10)
}

export const comparePassword = async (pass: string, hash: string) => {
    return await bcrypt.compare(pass, hash)
}
