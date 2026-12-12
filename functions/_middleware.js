// Runs before every request. It exists so Pages serves the .html files that are
// linked, canonicalised and listed in sitemap.xml as-is instead of redirecting
// /page.html to /page, which would put a 308 in front of every URL on the site.
export async function onRequest(context) {
  return context.next();
}
