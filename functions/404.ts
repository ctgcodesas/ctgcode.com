/**
 * Cloudflare Pages Function — solo para la ruta /404.
 *
 * Pages necesita `404.html` en la raíz para servir la página de error a
 * cualquier dirección inexistente (eso ya responde 404). Pero el mismo archivo
 * queda publicado como página en `/404` y, pedida directamente, responde 200:
 * un «soft 404». Esta función toma ese mismo HTML y lo devuelve con 404.
 *
 * `public/_routes.json` limita el Worker a esta ruta: el resto del sitio sigue
 * sirviéndose como estático, sin invocar ninguna función.
 */

// Tipos mínimos del contexto de Pages, para no depender de
// @cloudflare/workers-types solo por un archivo.
interface PagesContext {
  request: Request;
  env: { ASSETS: { fetch: (input: Request | string) => Promise<Response> } };
}

export const onRequest = async ({ request, env }: PagesContext): Promise<Response> => {
  const page = await env.ASSETS.fetch(new URL("/404", request.url).toString());
  const headers = new Headers(page.headers);
  // La respuesta de error no se cachea como si fuera una página válida.
  headers.set("Cache-Control", "no-store");
  return new Response(request.method === "HEAD" ? null : page.body, { status: 404, headers });
};
