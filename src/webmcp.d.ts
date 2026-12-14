/**
 * Atributos del WebMCP declarativo (borrador del W3C Web Machine Learning CG):
 * exponen formularios a los agentes de IA del navegador. Aún no están en los
 * tipos de HTML de Astro, así que se declaran aquí para que `astro check` los
 * acepte en `<form>`, `<input>`, `<textarea>` y `<select>`.
 * https://github.com/webmachinelearning/webmcp/blob/main/declarative-api-explainer.md
 */
declare namespace astroHTML.JSX {
  interface FormHTMLAttributes {
    toolname?: string;
    tooldescription?: string;
    toolautosubmit?: boolean;
  }
  interface InputHTMLAttributes {
    toolparamdescription?: string;
  }
  interface TextareaHTMLAttributes {
    toolparamdescription?: string;
  }
  interface SelectHTMLAttributes {
    toolparamdescription?: string;
  }
}
