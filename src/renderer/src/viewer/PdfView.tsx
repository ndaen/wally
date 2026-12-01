/**
 * PDF : le lecteur intégré de Chromium, dans un cadre qui charge l'URL `wally-file:` du fichier
 * (CSP : `frame-src wally-file:`).
 *
 * Point de bascule unique : si le lecteur intégré ne s'affiche pas dans la fenêtre en sandbox,
 * remplacer ce composant par un rendu pdf.js (même signature) suffit ; rien d'autre n'en dépend.
 */
export function PdfView({ url, title }: { url: string; title: string }) {
  return <iframe src={url} title={title} className="block h-full w-full border-0 bg-app" />
}
