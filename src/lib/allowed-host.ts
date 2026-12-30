const domains = ['clubedasueca.pt', 'clubedasueca.com.br', 'clubedasueca.com', 'clubedasueca.co.mz']

export function isAllowedHost(host: string, deploymentHosts: readonly string[] = []) {
    // Reject malformed authorities, userinfo, paths and deceptive suffixes.
    if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return false
    const hostname = host.toLowerCase().split(':')[0]
    return hostname === 'localhost' || hostname === 'clubedasueca.vercel.app'
        || domains.some(domain => hostname === domain || hostname === `www.${domain}`)
        || deploymentHosts.some(domain => !!domain && hostname === domain.toLowerCase())
}
