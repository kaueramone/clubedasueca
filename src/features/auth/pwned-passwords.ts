import 'server-only'
import { createHash } from 'node:crypto'
import { get } from 'node:https'

const unavailable = 'Não foi possível verificar a segurança da nova senha. Tenta novamente dentro de instantes.'
const exposed = 'Esta senha já apareceu numa fuga de dados. Escolhe outra senha que não uses noutros serviços.'

// https://haveibeenpwned.com/API/v3#SearchingPwnedPasswordsByRange
// The padded API returns at least 800 lines. Never accept a truncated range
// or a response consisting only of zero-count padding as proof of absence.
function checkRange(body: string, suffix: string): string | null {
    const lines = body.replace(/\r?\n$/, '').split(/\r?\n/)
    if (lines.length < 800) return unavailable
    let hasRecords = false
    let matched = false
    for (const line of lines) {
        const row = /^([A-F0-9]{35}):(0|[1-9]\d{0,14})$/i.exec(line)
        if (!row) return unavailable
        if (row[2] === '0') continue
        hasRecords = true
        if (row[1].toUpperCase() === suffix) matched = true
    }
    if (!hasRecords) return unavailable
    return matched ? exposed : null
}

// Only called after local password validation and the action's access checks.
// SHA-1 is the range API's wire format. It is never stored as a credential.
export async function checkNewPassword(password: string): Promise<string | null> {
    try {
        const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
        const prefix = digest.slice(0, 5)
        const suffix = digest.slice(5)
        // Native HTTPS avoids Next's fetch cache and URL tracing. No inherited
        // browser headers, cookies, redirect following, retries or error logs.
        return await new Promise<string | null>(resolve => {
            const request = get(`https://api.pwnedpasswords.com/range/${prefix}`, {
                headers: { 'Add-Padding': 'true', 'Cache-Control': 'no-store' },
                signal: AbortSignal.timeout(4000),
            }, response => {
                response.on('error', () => resolve(unavailable))
                if (response.statusCode !== 200 || !/^text\/plain(?:;|$)/i.test(response.headers['content-type'] ?? '')) {
                    response.destroy()
                    resolve(unavailable)
                    return
                }
                let body = ''
                response.setEncoding('latin1')
                response.on('data', (chunk: string) => {
                    if (body.length + chunk.length > 96 * 1024) {
                        response.destroy()
                        resolve(unavailable)
                        return
                    }
                    body += chunk
                })
                response.on('end', () => resolve(response.complete ? checkRange(body, suffix) : unavailable))
                response.on('close', () => resolve(unavailable))
            })
            request.on('error', () => resolve(unavailable))
        })
    } catch {
        return unavailable
    }
}
