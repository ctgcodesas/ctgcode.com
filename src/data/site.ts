export const siteConfig = {
    name: 'CTG Code',
    author: 'David Serrano',
    // Dominio de producción: base de las canónicas, hreflang y OG.
    url: 'https://ctgcode.com',
    // Respaldo cuando una vista no tenga su propia tarjeta en
    // /images/og/<lang>/<pageName>.jpg: se sirve la del inicio en español.
    fallbackOgImage: '/images/og/es/home.jpg',
    // API de la agenda (VPS propio) y clave PÚBLICA del widget de Cloudflare
    // Turnstile que la protege. La clave secreta vive solo en el servidor.
    agenda: {
        api: 'https://agenda.ctgcode.com',
        turnstileSiteKey: '0x4AAAAAAGukRGsWf45nh-Rz',
    },
    // Números de atención por idioma, en E.164 SIN el «+» (formato de wa.me).
    whatsapp: {
        es: '573052532602',
        en: '17866423180',
    },
} as const;