import { copyFile, writeFile } from "node:fs/promises";
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import { defaultLang, localizedPath, pageSlug } from "./src/data/i18n";
import { legalDataPending } from "./src/data/legal";
import es from "./src/data/locales/es";
import en from "./src/data/locales/en";

/**
 * Las cuatro URL de los documentos legales, derivadas de los mismos slugs que
 * usan el Layout y el pie de página (nunca escritas a mano aquí).
 */
const LEGAL_URLS = new Set([
  `https://ctgcode.com/${es.footer.privacySlug}/`,
  `https://ctgcode.com/${es.footer.termsSlug}/`,
  `https://ctgcode.com/en/${en.footer.privacySlug}/`,
  `https://ctgcode.com/en/${en.footer.termsSlug}/`,
]);

/**
 * `/plantillas/` y `/en/templates/` a secas no son páginas: solo el prefijo del
 * que cuelgan las tres fichas. No los enlaza nadie y no están en el sitemap,
 * pero quien recorte la URL a mano llegaría a un 404 sin salida. Se resuelven
 * llevándolo a la sección de plantillas de la bitácora, que es donde vive el
 * índice real.
 *
 * En SSG, Astro emite una página con `meta refresh` y su canónica al destino.
 * En Cloudflare Pages manda además `dist/_redirects`, que la integración
 * `pagesRedirects` escribe a partir de este MISMO objeto: el visitante y el
 * rastreador reciben un 301 de verdad antes de llegar a esa página, y la regla
 * sigue teniendo una sola fuente. La página con `meta refresh` queda de
 * respaldo (vista previa local, cualquier otro hosting).
 *
 * Las anclas salen del `manifest` de cada idioma; no se escriben a mano.
 */
const templatesHubAnchor = (locale) =>
  locale.projectsPage.manifest.find((m) => m.href === "#plantillas")?.href ??
  locale.projectsPage.manifest.find((m) => m.href === "#templates")?.href ??
  "";

const redirects = {
  "/plantillas": `/${es.projects.indexSlug}/${templatesHubAnchor(es)}`,
  "/en/templates": `/en/${en.projects.indexSlug}/${templatesHubAnchor(en)}`,
};

/**
 * Escribe `redirects` como `_redirects` de Cloudflare Pages al terminar el
 * build. Cada origen va con y sin barra final: Pages no los trata como la
 * misma ruta y, sin la segunda línea, `/plantillas/` seguiría cayendo en la
 * página con `meta refresh`.
 */
const pagesRedirects = () => ({
  name: "pages-redirects",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const lines = Object.entries(redirects).flatMap(([from, to]) => [
        `${from} ${to} 301`,
        `${from}/ ${to} 301`,
      ]);
      await writeFile(new URL("_redirects", dir), `${lines.join("\n")}\n`);
    },
  },
});

/**
 * ARD (Agentic Resource Discovery) publica su manifiesto en
 * `/.well-known/ard.json`; la versión anterior de la especificación lo llamaba
 * `/.well-known/ai-catalog.json` y algunos lectores (entre ellos el escáner de
 * Cloudflare) aún solo miran ese. Se mantiene UN archivo fuente en `public/` y
 * aquí se copia byte a byte al nombre antiguo, para que nunca diverjan.
 */
const ardLegacyCopy = () => ({
  name: "ard-legacy-copy",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      await copyFile(
        new URL(".well-known/ard.json", dir),
        new URL(".well-known/ai-catalog.json", dir),
      );
    },
  },
});

const siteUrl = "https://ctgcode.com";

const normalizePathname = (pathname) => {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized || "/";
};

const localizedRouteGroups = new Map();
const routePageNames = [
  "home",
  "privacy",
  "terms",
  "projects",
  "services",
  "agenda",
  "template-local-business",
  "template-professional-services",
  "template-startup-product",
];

for (const pageName of routePageNames) {
  const defaultPath = localizedPath(
    defaultLang,
    pageSlug(defaultLang, pageName),
  );
  const englishPath = localizedPath("en", pageSlug("en", pageName));
  const defaultUrl = `${siteUrl}${defaultPath}`;
  const englishUrl = `${siteUrl}${englishPath}`;

  const group = {
    defaultUrl,
    englishUrl,
    defaultPath: normalizePathname(defaultPath),
    englishPath: normalizePathname(englishPath),
    // `lang` es lo que la integración escribe como `hreflang`: debe coincidir
    // EXACTAMENTE con lo que declara el <head> (Layout.astro), x-default incluido.
    links: [
      { lang: "es-CO", url: defaultUrl },
      { lang: "en", url: englishUrl },
      { lang: "x-default", url: defaultUrl },
    ],
  };

  localizedRouteGroups.set(group.defaultPath, group);
  localizedRouteGroups.set(group.englishPath, group);
}

export default defineConfig({
  output: "static",

  redirects,

  site: "https://ctgcode.com",
  integrations: [
    pagesRedirects(),
    ardLegacyCopy(),
    sitemap({
      /* Sin la opción `i18n` de la integración: los grupos de idioma (con
         `es-CO` y x-default, igual que el <head>) los arma `serialize`. */
      /**
       * Mientras falten los datos del responsable, los documentos legales ya
       * salen del índice desde el Layout (`legalDataPending` → `noindex`).
       * Sin este filtro seguían listados aquí, así que el sitio pedía indexar
       * en el sitemap lo que prohibía indexar en la propia página.
       */
      filter: (page) => !(legalDataPending && LEGAL_URLS.has(page)),

      /**
       * Cada idioma lleva SU PROPIO <url> (así lo pide Google para sitios
       * multilingües) y todos repiten el grupo completo de alternativas,
       * incluida la propia y el x-default. Antes el inglés solo existía como
       * alternativa dentro del bloque español y dependía de que Google lo
       * descubriera por ahí.
       */
      serialize: (item) => {
        const currentPath = normalizePathname(new URL(item.url).pathname);
        const group = localizedRouteGroups.get(currentPath);

        if (!group) {
          return item;
        }

        return {
          ...item,
          url:
            currentPath === group.englishPath
              ? group.englishUrl
              : group.defaultUrl,
          links: group.links,
        };
      },

      /**
       * Las doce URL de las demos NO se listan aquí —seis de plantillas y seis
       * de automatizaciones—. Se construyen con `PUBLIC_DEMO` y salen con
       * `noindex`: simulan negocios que no existen y un buscador podría
       * tomarlas por fichas legítimas.
       *
       * Quien pide indexarse es la página dedicada de cada plantilla en
       * /plantillas/ (y su gemela en /en/templates/) y, en el caso de las
       * automatizaciones, la sección de /proyectos que las enlaza. Son rutas
       * reales y las recoge la integración sola.
       */
    }),
  ],
});
