import { OGImageBuilder, createOGHTML } from './og-base';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

interface LocaleContent {
  eyebrow: string;
  headline: string;
  footer: string;
}

type Locales = Record<'es' | 'en', LocaleContent>;

/** La agenda: reservar una videollamada entre los dos puertos. */
const locales: Locales = {
  es: {
    eyebrow: 'Agenda · CTG Code',
    headline: 'Fijemos rumbo en una videollamada',
    footer:
      'Elige día y hora en tu zona horaria · Cartagena ⇄ Madrid.',
  },
  en: {
    eyebrow: 'Agenda · CTG Code',
    headline: 'Let’s set a course on a video call',
    footer:
      'Pick a day and time in your own time zone · Cartagena ⇄ Madrid.',
  },
};

export async function buildAgendaOG(builder: OGImageBuilder): Promise<void> {
  console.log('[i] Generando imágenes OG para la página de agenda...');

  const logoSvg = await readFile('./src/assets/logo.svg', 'utf-8');
  const logoBase64 = `data:image/svg+xml;base64,${Buffer.from(logoSvg).toString('base64')}`;

  for (const [lang, content] of Object.entries(locales)) {
    const html = await createOGHTML({ ...content, logoBase64 });

    const outputPath = path.resolve(`./public/images/og/${lang}/agenda.jpg`);
    await builder.generateImage({ html, outputPath });
    console.log(`  -> Creada: public/images/og/${lang}/agenda.jpg`);
  }
}
