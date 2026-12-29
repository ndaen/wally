import { EVENTS, HOME_DIR_ARG, INVOKE, type WallyApi } from '@shared/ipc'
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from 'electron'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const homeArg = process.argv.find((arg) => arg.startsWith(HOME_DIR_ARG))

const api: WallyApi = {
  homeDir: homeArg ? homeArg.slice(HOME_DIR_ARG.length) : '',
  getDiagnostic: () => ipcRenderer.invoke(INVOKE.getDiagnostic),
  listSessions: () => ipcRenderer.invoke(INVOKE.listSessions),
  getConversation: (sessionId) => ipcRenderer.invoke(INVOKE.getConversation, sessionId),
  searchSessions: (query) => ipcRenderer.invoke(INVOKE.searchSessions, query),
  renameSession: (sessionId, title) => ipcRenderer.invoke(INVOKE.renameSession, sessionId, title),
  setSessionArchived: (sessionId, archived) =>
    ipcRenderer.invoke(INVOKE.setSessionArchived, sessionId, archived),
  watchConversation: (sessionId) => ipcRenderer.invoke(INVOKE.watchConversation, sessionId),
  listDirectory: (dir) => ipcRenderer.invoke(INVOKE.listDirectory, dir),
  searchFiles: (root, query) => ipcRenderer.invoke(INVOKE.searchFiles, root, query),
  readFile: (path) => ipcRenderer.invoke(INVOKE.readFile, path),
  getGitStatus: (root) => ipcRenderer.invoke(INVOKE.getGitStatus, root),
  getFileDiff: (path) => ipcRenderer.invoke(INVOKE.getFileDiff, path),
  watchProject: (root) => ipcRenderer.invoke(INVOKE.watchProject, root),
  getComposerCatalog: (cwd) => ipcRenderer.invoke(INVOKE.getComposerCatalog, cwd),
  sendPrompt: (request) => ipcRenderer.invoke(INVOKE.sendPrompt, request),
  branchAndSend: (request) => ipcRenderer.invoke(INVOKE.branchAndSend, request),
  stopRun: (sessionId) => ipcRenderer.invoke(INVOKE.stopRun, sessionId),
  stopTask: (sessionId, taskId) => ipcRenderer.invoke(INVOKE.stopTask, sessionId, taskId),
  stopAllTasks: (sessionId) => ipcRenderer.invoke(INVOKE.stopAllTasks, sessionId),
  answerRequest: (sessionId, requestId, answer) =>
    ipcRenderer.invoke(INVOKE.answerRequest, sessionId, requestId, answer),
  removeQueued: (sessionId, queuedId) => ipcRenderer.invoke(INVOKE.removeQueued, sessionId, queuedId),
  askAside: (request) => ipcRenderer.invoke(INVOKE.askAside, request),
  cancelAside: (askId) => ipcRenderer.invoke(INVOKE.cancelAside, askId),
  updateRunSettings: (sessionId, settings) =>
    ipcRenderer.invoke(INVOKE.updateRunSettings, sessionId, settings),
  getRuns: () => ipcRenderer.invoke(INVOKE.getRuns),
  chooseFolder: () => ipcRenderer.invoke(INVOKE.chooseFolder),
  popupMenu: (items) => ipcRenderer.invoke(INVOKE.popupMenu, items),
  getAppSettings: () => ipcRenderer.invoke(INVOKE.getAppSettings),
  setAppSettings: (patch) => ipcRenderer.invoke(INVOKE.setAppSettings, patch),
  isFolderTrusted: (cwd) => ipcRenderer.invoke(INVOKE.isFolderTrusted, cwd),
  setFolderTrusted: (cwd, trusted) => ipcRenderer.invoke(INVOKE.setFolderTrusted, cwd, trusted),
  takePendingSelection: () => ipcRenderer.invoke(INVOKE.takePendingSelection),
  openNotificationSettings: () => ipcRenderer.invoke(INVOKE.openNotificationSettings),
  openInBrowser: (path) => ipcRenderer.invoke(INVOKE.openInBrowser, path),
  openTerminal: (cwd) => ipcRenderer.invoke(INVOKE.openTerminal, cwd),
  getLinky: () => ipcRenderer.invoke(INVOKE.getLinky),
  linkyPagesFor: (path) => ipcRenderer.invoke(INVOKE.linkyPagesFor, path),
  linkyPublish: (request) => ipcRenderer.invoke(INVOKE.linkyPublish, request),
  linkyPush: (key) => ipcRenderer.invoke(INVOKE.linkyPush, key),
  linkyRemove: (key) => ipcRenderer.invoke(INVOKE.linkyRemove, key),
  getUpdateState: () => ipcRenderer.invoke(INVOKE.getUpdateState),
  checkForUpdate: () => ipcRenderer.invoke(INVOKE.checkForUpdate),
  installUpdate: () => ipcRenderer.invoke(INVOKE.installUpdate),
  saveText: (suggestedName, content) => ipcRenderer.invoke(INVOKE.saveText, suggestedName, content),
  onSessionsUpdated: (listener) => subscribe(EVENTS.sessionsUpdated, listener),
  onConversationUpdated: (listener) => subscribe(EVENTS.conversationUpdated, listener),
  onProjectChanged: (listener) => subscribe(EVENTS.projectChanged, listener),
  onGitStatusUpdated: (listener) => subscribe(EVENTS.gitStatusUpdated, listener),
  onMenuCommand: (listener) => subscribe(EVENTS.menuCommand, listener),
  onRunUpdated: (listener) => subscribe(EVENTS.runUpdated, listener),
  onSelectSession: (listener) => subscribe(EVENTS.selectSession, listener),
  onUpdateState: (listener) => subscribe(EVENTS.updateState, listener),
  // Le chemin d'un `File` n'est connu que du preload (sandbox) : `File.path` n'existe plus.
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
}

contextBridge.exposeInMainWorld('wally', api)
