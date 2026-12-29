import { EVENTS, type MenuCommand } from '@shared/ipc'
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'

/**
 * Menu de l'app, en français. Sans menu Édition, ⌘C / ⌘V ne marchent pas sous macOS ; le menu
 * par défaut d'Electron, lui, montrerait « Recharger » et les outils de développement.
 */
export function buildAppMenu(showWindow: () => void = () => {}): Menu {
  const send =
    (command: MenuCommand, raise = false) =>
    () => {
      if (raise) showWindow()
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      if (!win) return
      // Fenêtre recréée et pas encore chargée : la commande part une fois la page prête.
      if (win.webContents.isLoading() || win.webContents.getURL() === '')
        win.webContents.once('did-finish-load', () => win.webContents.send(EVENTS.menuCommand, command))
      else win.webContents.send(EVENTS.menuCommand, command)
    }
  // Raccourci affiché mais laissé à la fenêtre (voir `MenuCommand`).
  const shown = (accelerator: string) => ({ accelerator, registerAccelerator: false })

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: `À propos de ${app.name}` },
        { type: 'separator' },
        { label: 'Réglages…', ...shown('CmdOrCtrl+,'), click: send('open-settings', true) },
        { type: 'separator' },
        { role: 'hide', label: `Masquer ${app.name}` },
        { role: 'hideOthers', label: 'Masquer les autres' },
        { role: 'unhide', label: 'Tout afficher' },
        { type: 'separator' },
        { role: 'quit', label: `Quitter ${app.name}` },
      ],
    },
    {
      label: 'Fichier',
      submenu: [
        { label: 'Nouvelle session', ...shown('CmdOrCtrl+N'), click: send('new-session') },
        {
          label: 'Nouvelle session dans ce dossier',
          ...shown('CmdOrCtrl+Shift+N'),
          click: send('new-session-here'),
        },
        { type: 'separator' },
        { label: 'Palette de commandes', ...shown('CmdOrCtrl+K'), click: send('open-palette', true) },
        { label: 'Rechercher un fichier…', ...shown('CmdOrCtrl+P'), click: send('search-file') },
        { type: 'separator' },
        { label: 'Fermer l’onglet', ...shown('CmdOrCtrl+W'), click: send('close-tab') },
        { role: 'close', label: 'Fermer la fenêtre', accelerator: 'CmdOrCtrl+Shift+W' },
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' },
        { role: 'redo', label: 'Rétablir' },
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Présentation',
      submenu: [
        { label: 'Colonne des sessions', ...shown('CmdOrCtrl+B'), click: send('toggle-sessions') },
        { label: 'Colonne des fichiers', ...shown('CmdOrCtrl+Alt+B'), click: send('toggle-files') },
        { type: 'separator' },
        { label: 'Onglet suivant', ...shown('Ctrl+Tab'), click: send('next-tab') },
        { label: 'Onglet précédent', ...shown('Ctrl+Shift+Tab'), click: send('previous-tab') },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Taille réelle' },
        { role: 'zoomIn', label: 'Agrandir' },
        { role: 'zoomOut', label: 'Réduire' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
        ...(app.isPackaged
          ? []
          : ([
              { type: 'separator' },
              { role: 'reload', label: 'Recharger' },
              { role: 'toggleDevTools', label: 'Outils de développement' },
            ] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: 'Fenêtre',
      role: 'windowMenu',
      submenu: [
        { role: 'minimize', label: 'Placer dans le Dock' },
        { role: 'zoom', label: 'Réduire/agrandir' },
        { type: 'separator' },
        { role: 'front', label: 'Tout ramener au premier plan' },
      ],
    },
  ]
  return Menu.buildFromTemplate(template)
}
