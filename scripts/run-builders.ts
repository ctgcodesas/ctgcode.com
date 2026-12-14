import { OGImageBuilder } from './builders/og-base';
import { buildHomeOG } from './builders/home-og';
import { buildLegalOG } from './builders/legal-og';
import { buildProjectsOG } from './builders/projects-og';
import { buildServicesOG } from './builders/services-og';
import { buildAgendaOG } from './builders/agenda-og';
import { buildTemplatesOG } from './builders/templates-og';

async function main() {
    console.log('[i] Iniciando generación de imágenes OG...');

    const builder = new OGImageBuilder();

    try {
        await builder.initialize();

        await buildHomeOG(builder);
        await buildProjectsOG(builder);
        await buildServicesOG(builder);
        await buildAgendaOG(builder);
        await buildTemplatesOG(builder);
        await buildLegalOG(builder);

        console.log('[✓] Todas las imágenes OG generadas exitosamente');
    } catch (error) {
        console.error('[!] Error durante la ejecución de los builders:', error);
        process.exit(1);
    } finally {
        await builder.close();
    }
}

main();
