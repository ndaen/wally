import type { MermaidConfig } from 'mermaid'

/** Configuration Mermaid, partagée par l'iframe de rendu. `secure` ignore en silence les clés `themeVariables`/`flowchart` d'une directive `%%{init}%%` (compromis voulu). */
const FONT = 'Inter, -apple-system, system-ui, sans-serif'

/** Thème `base` réglé sur la palette sombre de la maquette. */
export const CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: 'strict',
  // Le texte du diagramme ne doit pas pouvoir changer ces clés (`%%{init: …}%%`) : `themeCSS` y
  // injecterait du CSS (`url(https://…)`), `themeVariables` et `fontFamily` aussi.
  secure: [
    'secure',
    'securityLevel',
    'startOnLoad',
    'maxTextSize',
    'suppressErrorRendering',
    'maxEdges',
    'themeCSS',
    'themeVariables',
    'fontFamily',
    'dompurifyConfig',
    'htmlLabels',
    'flowchart',
  ],
  // Ne vaut que pour l'assainissement du TEXTE des labels : le SVG final garde `<style>` et `<image>`.
  // La vraie barrière est l'iframe sans réseau (`mermaid-frame.html`) puis l'affichage en `<img>`.
  dompurifyConfig: {
    FORBID_TAGS: ['img', 'image', 'style', 'foreignObject', 'iframe', 'object', 'embed', 'link'],
  },
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  suppressErrorRendering: true,
  theme: 'base',
  darkMode: true,
  fontFamily: FONT,
  fontSize: 13,
  themeVariables: {
    darkMode: true,
    fontFamily: FONT,
    fontSize: '13px',
    background: '#17181b',
    primaryColor: '#29233c',
    primaryBorderColor: '#6759a9',
    primaryTextColor: '#e2e3e6',
    secondaryColor: '#1f2024',
    secondaryBorderColor: '#3c3e45',
    secondaryTextColor: '#d7d8dc',
    tertiaryColor: '#1a1b1f',
    tertiaryBorderColor: '#34363d',
    tertiaryTextColor: '#d7d8dc',
    lineColor: '#7d8088',
    textColor: '#c9cbd0',
    mainBkg: '#29233c',
    nodeBorder: '#6759a9',
    clusterBkg: '#1a1b1f',
    clusterBorder: '#34363d',
    titleColor: '#ececef',
    edgeLabelBackground: '#1f2024',
    noteBkgColor: '#2b2717',
    noteBorderColor: '#6b5a2e',
    noteTextColor: '#e2d6b5',
    actorBkg: '#29233c',
    actorBorder: '#6759a9',
    actorTextColor: '#e2e3e6',
    actorLineColor: '#4a4c54',
    signalColor: '#b9bbc0',
    signalTextColor: '#d7d8dc',
    labelBoxBkgColor: '#1f2024',
    labelBoxBorderColor: '#3c3e45',
    labelTextColor: '#d7d8dc',
    loopTextColor: '#b9bbc0',
    activationBkgColor: '#2f2945',
    activationBorderColor: '#6759a9',
    sequenceNumberColor: '#111214',
  },
}
