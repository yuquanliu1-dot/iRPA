import { contextBridge, ipcRenderer } from 'electron'
import type { AgentUiEvent, Bookmark, BrowserState, IrpaApi } from '../shared/types'

const api: IrpaApi = {
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    save: (input) => ipcRenderer.invoke('config:save', input),
    test: (input) => ipcRenderer.invoke('config:test', input)
  },
  agent: {
    prompt: (text) => ipcRenderer.invoke('agent:prompt', text),
    abort: () => ipcRenderer.send('agent:abort'),
    commands: () => ipcRenderer.invoke('agent:commands'),
    command: (name) => ipcRenderer.invoke('agent:command', name),
    onEvent: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, event: AgentUiEvent): void => callback(event)
      ipcRenderer.on('agent:event', listener)
      return () => ipcRenderer.removeListener('agent:event', listener)
    }
  },
  sessions: {
    list: () => ipcRenderer.invoke('session:list'),
    current: () => ipcRenderer.invoke('session:current'),
    create: () => ipcRenderer.invoke('session:create'),
    switch: (id) => ipcRenderer.invoke('session:switch', id),
    remove: (id) => ipcRenderer.invoke('session:remove', id)
  },
  browser: {
    setBounds: (rect) => ipcRenderer.send('browser:setBounds', rect),
    setVisible: (visible) => ipcRenderer.send('browser:setVisible', visible),
    navigate: (url) => ipcRenderer.invoke('browser:navigate', url),
    back: () => ipcRenderer.invoke('browser:back'),
    forward: () => ipcRenderer.invoke('browser:forward'),
    reload: () => ipcRenderer.invoke('browser:reload'),
    fitWidth: () => ipcRenderer.invoke('browser:fitWidth'),
    setMuted: (muted) => ipcRenderer.send('browser:setMuted', muted),
    setOverlay: (enabled) => ipcRenderer.send('browser:setOverlay', enabled),
    getState: () => ipcRenderer.invoke('browser:getState'),
    onState: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, state: BrowserState): void => callback(state)
      ipcRenderer.on('browser:state', listener)
      return () => ipcRenderer.removeListener('browser:state', listener)
    },
    getViewState: () => ipcRenderer.invoke('browser:getViewState')
  },
  bookmarks: {
    list: () => ipcRenderer.invoke('bookmark:list'),
    add: (input) => ipcRenderer.invoke('bookmark:add', input),
    remove: (id) => ipcRenderer.invoke('bookmark:remove', id),
    edit: (id, input) => ipcRenderer.invoke('bookmark:edit', id, input),
    onChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, bookmarks: Bookmark[]): void => callback(bookmarks)
      ipcRenderer.on('bookmark:changed', listener)
      return () => ipcRenderer.removeListener('bookmark:changed', listener)
    }
  }
}

contextBridge.exposeInMainWorld('irpa', api)
