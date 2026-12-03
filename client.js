/**
 * Client half of the session-purge bundle.
 *
 * Contributes one action to the host's own Session context menu — the same
 * `ctx.contextMenus` registry the shipped Archive action uses, so placement,
 * separators, danger styling and keyboard handling come from the host instead
 * of being imitated here — and one confirmation dialog on the frame-wide
 * overlay. The action appears only for an archived Session, the only state this
 * bundle may delete. Both talk to the package's Host half over a private route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-purge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Private route served by this package's Host half. */
    const CHANNEL = '/dsh-session-purge'
    /** Dictionary namespace registered with the Client locale service. */
    const NS = 'session-purge'
    /** Menu action and its icon key, both owned by this module. */
    const ACTION_ID = 'session-purge.delete'
    const ICON_KEY = 'session-purge.delete'
    /** Slot id of the confirmation dialog. */
    const DIALOG_ID = 'session-purge.confirm'

    /** English dictionary, also used as the fallback for uncovered locales. */
    const DICT_EN = {
      'menu.delete': 'Delete session permanently',
      'confirm.title': 'Delete this session permanently',
      'confirm.body': 'The session log of “{title}” will be removed from disk. This cannot be undone.',
      'confirm.session': 'Session',
      'confirm.logDir': 'Log directory',
      'confirm.files': 'Log files',
      'confirm.filesValue': '{files} file(s), {size} in total',
      'confirm.children': 'Also delete {count} subagent session(s)',
      'confirm.childrenValue': '{files} file(s), {size}',
      'confirm.childrenHint': 'Subagent sessions have their own log directories. Leaving them behind keeps their rows, but they lose the parent conversation.',
      'confirm.cancel': 'Cancel',
      'confirm.close': 'Close',
      'confirm.delete': 'Delete permanently',
      'confirm.deleting': 'Deleting…',
      'confirm.refreshing': 'Updating the session list…',
      'confirm.untitled': 'Untitled session',
      'confirm.loading': 'Reading the session log…',
      'confirm.empty': 'No log files are left for this session.',
      'confirm.deletedTitle': 'Session deleted',
      'confirm.deletedBody': '“{title}” was removed from disk.',
      'confirm.cleanupTitle': 'Session deleted, but some records were not cleared',
      'confirm.cleanupBody': 'The session log of “{title}” is gone. These leftovers are listed because they could not be removed automatically.',
      'error.live': 'This session is open in a running agent. Close it first.',
      'error.archived': 'Only archived sessions can be deleted. Archive this one first.',
      'error.gone': 'This session log is already gone.',
      'error.forbidden': 'Only the local user can delete a session.',
      'error.rpcMissing': 'The plugin Host half is not available. Restart the app or re-enable the plugin.',
      'error.unknown': 'The request failed.',
      'toast.deleted': 'Deleted “{title}” — {files} log file(s), {size}',
    }

    /** Chinese dictionary for the Client locale service. */
    const DICT_ZH = {
      'menu.delete': '永久删除会话',
      'confirm.title': '永久删除会话',
      'confirm.body': '“{title}”的会话日志将从磁盘删除，无法恢复。',
      'confirm.session': '会话',
      'confirm.logDir': '日志目录',
      'confirm.files': '日志文件',
      'confirm.filesValue': '{files} 个文件，共 {size}',
      'confirm.children': '同时删除 {count} 个子智能体会话',
      'confirm.childrenValue': '{files} 个文件，共 {size}',
      'confirm.childrenHint': '子智能体会话有各自独立的日志目录。保留它们会留下独立的行，但会失去父会话。',
      'confirm.cancel': '取消',
      'confirm.close': '关闭',
      'confirm.delete': '永久删除',
      'confirm.deleting': '正在删除…',
      'confirm.refreshing': '正在更新会话列表…',
      'confirm.untitled': '未命名会话',
      'confirm.loading': '正在读取会话日志…',
      'confirm.empty': '这个会话已经没有日志文件了。',
      'confirm.deletedTitle': '会话已删除',
      'confirm.deletedBody': '“{title}”已从磁盘删除。',
      'confirm.cleanupTitle': '会话已删除，但部分记录未能一并清除',
      'confirm.cleanupBody': '“{title}”的会话日志已删除。以下遗留项未能自动清除，列在这里供你确认。',
      'error.live': '这个会话正在被运行中的智能体使用，请先结束它。',
      'error.archived': '只有已归档的会话可以删除，请先归档。',
      'error.gone': '这个会话的日志已经不在了。',
      'error.forbidden': '只有本机用户可以删除会话。',
      'error.rpcMissing': '插件后端不可用，请重启应用或重新启用插件。',
      'error.unknown': '请求失败。',
      'toast.deleted': '已删除“{title}”——{files} 个日志文件，共 {size}',
    }

    /** Host failure codes that get their own localized sentence. */
    const ERROR_KEYS = {
      'session/live': 'error.live',
      'session/not-archived': 'error.archived',
      'session/not-found': 'error.gone',
      'session/not-materialized': 'error.gone',
      'purge/forbidden': 'error.forbidden',
    }

    /** Bubble-local style sheet; removed with the plugin. */
    const CSS = `
.dsh-sp-icon{display:block;width:1em;height:1em}
.dsh-sp-overlay{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:24px;background:rgba(0,0,0,.36);pointer-events:auto}
.dsh-sp-dialog{width:min(460px,100%);max-height:calc(100vh - 96px);overflow:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:14px;padding:20px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.24);font-size:13px;line-height:20px}
.dsh-sp-dialog:focus{outline:none}
.dsh-sp-head{display:flex;flex-direction:column;gap:6px}
.dsh-sp-title{margin:0;font-size:15px;line-height:22px;font-weight:600}
.dsh-sp-desc{margin:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-sp-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;margin:0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.dsh-sp-facts dt{color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-sp-facts dd{margin:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.dsh-sp-children{display:flex;flex-direction:column;gap:6px}
.dsh-sp-check{display:flex;align-items:flex-start;gap:8px;cursor:pointer}
.dsh-sp-check input{margin:3px 0 0;accent-color:var(--dsw-alias-state-error-primary);cursor:pointer}
.dsh-sp-hint{margin:0;color:var(--dsw-alias-label-secondary)}
.dsh-sp-error{margin:0;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.dsh-sp-warning{margin:0;padding:0;color:var(--dsw-alias-state-warn-primary);overflow-wrap:anywhere;list-style:none;display:flex;flex-direction:column;gap:2px}
.dsh-sp-status{margin:0;color:var(--dsw-alias-label-secondary)}
.dsh-sp-footer{display:flex;justify-content:flex-end;gap:8px}
.dsh-sp-button{appearance:none;padding:6px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}
.dsh-sp-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dsh-sp-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-sp-button:disabled{opacity:.55;cursor:default}
.dsh-sp-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
`

    /** The live plugin context, set while the Client half is mounted. */
    let hostContext = null

    /** The one pending deletion request shared by the menu action and the dialog. */
    let pending = null
    const pendingListeners = new Set()

    /**
     * Replace the pending request and wake every observer.
     * @param next - the request to confirm, or null to close the dialog.
     */
    function setPending(next) {
      pending = next
      for (const listener of Array.from(pendingListeners)) listener()
    }

    /**
     * Subscribe to pending-request changes.
     * @param listener - invalidation callback.
     * @returns unsubscribe function.
     */
    function subscribePending(listener) {
      pendingListeners.add(listener)
      return () => { pendingListeners.delete(listener) }
    }

    /** @returns the pending request, read by the dialog through React. */
    function readPending() {
      return pending
    }

    /**
     * Call one Host endpoint over the private route.
     * @param endpoint - `describe` or `delete`.
     * @param payload - JSON payload for that endpoint.
     * @returns the Host result value.
     */
    async function callHost(endpoint, payload) {
      const connection = hostContext?.get('connection')
      const rpc = connection?.rpc
      if (typeof rpc?.call !== 'function') throw codedError('error.rpcMissing', 'rpc missing')
      const result = await rpc.call(CHANNEL, endpoint, payload)
      if (result !== null && typeof result === 'object' && result.ok === true) return result.value
      const failure = result?.error
      throw codedError('error.unknown', typeof failure?.message === 'string' ? failure.message : 'request failed', failure?.code)
    }

    /**
     * Build an Error carrying either a dictionary key or a Host failure code.
     * @param key - dictionary key used when the Host sent no code.
     * @param message - raw text kept for diagnostics.
     * @param code - Host failure code from the RPC result.
     * @returns the error to throw.
     */
    function codedError(key, message, code) {
      const error = new Error(message)
      error.dictKey = typeof code === 'string' && ERROR_KEYS[code] !== undefined ? ERROR_KEYS[code] : key
      error.code = code
      return error
    }

    /**
     * Substitute `{name}` placeholders in a dictionary entry.
     * @param text - template text.
     * @param vars - values by placeholder name.
     * @returns the interpolated text.
     */
    function interpolate(text, vars) {
      if (vars === undefined) return text
      return String(text).replace(/\{(\w+)\}/g, (match, name) => {
        const value = vars[name]
        return value === undefined ? match : String(value)
      })
    }

    /**
     * Bind a dictionary source, falling back to this module's English copy for a
     * missing seat and for a locale this dictionary does not cover.
     * @param t - dictionary translator supplied by the renderer, when present.
     * @returns a translator for this module.
     */
    function translator(t) {
      const fallback = (key, vars) => interpolate(DICT_EN[key] ?? key, vars)
      if (typeof t !== 'function') return fallback
      return (key, vars) => {
        const text = t(key, vars)
        if (typeof text !== 'string' || text.length === 0 || text === key) return fallback(key, vars)
        return text
      }
    }

    /**
     * Render one error for the dialog: a localized sentence for a known failure
     * code, otherwise the Host's own text.
     * @param reason - whatever the request rejected with.
     * @param t - this module's translator.
     * @returns the sentence to show.
     */
    function describeFailure(reason, t) {
      const key = reason?.dictKey
      if (typeof key === 'string' && key.startsWith('error.') && key !== 'error.unknown') return t(key)
      if (reason instanceof Error && reason.message.length > 0) return reason.message
      return t('error.unknown')
    }

    /**
     * Read a count from a Host result, keeping a legitimate zero.
     * @param value - candidate number.
     * @param fallback - value used when the result omitted it.
     * @returns the count to display.
     */
    function countOf(value, fallback) {
      const parsed = Number(value)
      return Number.isFinite(parsed) && value !== undefined && value !== null ? parsed : fallback
    }

    /**
     * Render a byte count at a readable precision.
     * @param bytes - size in bytes.
     * @returns the formatted size.
     */
    function formatBytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '0 B'
      const units = ['KB', 'MB', 'GB', 'TB']
      let scaled = value
      let index = -1
      while (scaled >= 1024 && index < units.length - 1) {
        scaled /= 1024
        index += 1
      }
      if (index < 0) return `${Math.round(value)} B`
      return `${scaled.toFixed(scaled >= 10 ? 0 : 1)} ${units[index]}`
    }

    /**
     * Whether the Workspace snapshot lists one Session as archived.
     * @param snapshot - Workspace snapshot from the Client workspace service.
     * @param sessionId - the row's Session.
     * @returns true only when that Session is archived.
     */
    function isArchived(snapshot, sessionId) {
      const ids = snapshot?.archivedSessionIds
      return Array.isArray(ids) ? ids.indexOf(sessionId) !== -1 : false
    }

    /** @returns the trash glyph used by the menu action. */
    function TrashIcon() {
      return h('svg', {
        className: 'dsh-sp-icon',
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'M2.8 4.6h10.4' }),
        h('path', { d: 'M6.4 2.8h3.2' }),
        h('path', { d: 'M4.6 4.6v8.2c0 .8.6 1.4 1.4 1.4h4c.8 0 1.4-.6 1.4-1.4V4.6' }),
        h('path', { d: 'M6.7 6.9v4.6M9.3 6.9v4.6' }),
      )
    }

    /**
     * The `shell.overlay` entry: nothing until a deletion is being confirmed.
     * @param props - the locale seat only.
     * @returns the open dialog, or null.
     */
    function PurgeConfirmDialog(props) {
      const request = React.useSyncExternalStore(subscribePending, readPending)
      if (request === null) return null
      return h(PurgeConfirmForm, { key: request.sessionId, request, t: props.t })
    }

    /**
     * Collect the dialog's focusable controls in document order.
     * @param node - the dialog element.
     * @returns focusable elements.
     */
    function focusableIn(node) {
      if (node === null || node === undefined) return []
      const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      return Array.from(node.querySelectorAll(selector)).filter(element =>
        element.disabled !== true && element.getAttribute('aria-hidden') !== 'true')
    }

    /**
     * One request's dialog: the disk facts, the subagent choice, the result, and
     * the two actions. Mounted per request so in-flight state dies with it.
     * @param props - the pending request and the locale seat.
     * @returns the modal.
     */
    function PurgeConfirmForm({ request, t: seat }) {
      const t = translator(seat)
      const [info, setInfo] = React.useState(null)
      const [loadError, setLoadError] = React.useState(null)
      const [includeChildren, setIncludeChildren] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [result, setResult] = React.useState(null)
      const busyRef = React.useRef(false)
      const dialogRef = React.useRef(null)
      const cancelRef = React.useRef(null)
      const restoreFocus = React.useRef(null)

      const close = React.useCallback(() => {
        if (busyRef.current) return
        setPending(null)
      }, [])

      React.useEffect(() => {
        let cancelled = false
        callHost('describe', { sessionId: request.sessionId })
          .then((value) => { if (!cancelled) setInfo(value ?? null) })
          .catch((reason) => { if (!cancelled) setLoadError(reason) })
        return () => { cancelled = true }
      }, [request.sessionId])

      React.useEffect(() => {
        restoreFocus.current = document.activeElement
        const timer = window.setTimeout(() => {
          if (cancelRef.current !== null) cancelRef.current.focus()
        }, 0)
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
            return
          }
          if (event.key !== 'Tab') return
          const focusable = focusableIn(dialogRef.current)
          if (focusable.length === 0) {
            // Nothing actionable (the request is in flight): keep focus here.
            event.preventDefault()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        const body = document.body
        const previousOverflow = body.style.overflow
        body.style.overflow = 'hidden'
        return () => {
          window.clearTimeout(timer)
          document.removeEventListener('keydown', onKeyDown, true)
          body.style.overflow = previousOverflow
          const previous = restoreFocus.current
          if (previous !== null && previous !== undefined && typeof previous.focus === 'function' && previous.isConnected) {
            previous.focus()
          }
        }
      }, [close])

      /** Refresh the Host-authoritative Session list so the row disappears. */
      const refreshList = () => {
        const sessions = hostContext?.get('sessions')
        if (typeof sessions?.refresh === 'function') void sessions.refresh().catch(() => {})
      }

      /**
       * Tell the user what was removed, in the host's own notice surface.
       * @param value - Host delete result.
       */
      const announce = (value) => {
        const contextMenus = hostContext?.get('contextMenus')
        const translate = hostContext?.locale?.bind?.(NS)
        if (typeof contextMenus?.notify !== 'function' || typeof translate !== 'function') return
        const files = Number(value?.files) || 0
        const bytes = Number(value?.bytes) || 0
        contextMenus.notify(translate('toast.deleted', {
          title: displayTitleOf(request, translator(seat)),
          files,
          size: formatBytes(bytes),
        }), true)
      }

      const confirm = () => {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        setError(null)
        const children = Array.isArray(info?.children) ? info.children.length : 0
        const dialog = dialogRef.current
        if (dialog !== null) dialog.focus()
        callHost('delete', {
          sessionId: request.sessionId,
          deleteChildren: children > 0 ? includeChildren : false,
        }).then((value) => {
          busyRef.current = false
          setBusy(false)
          if (dialog !== null) dialog.focus()
          refreshList()
          announce(value)
          const warnings = Array.isArray(value?.warnings) ? value.warnings : []
          if (warnings.length > 0) {
            setResult({ warnings, value })
            return
          }
          setPending(null)
        }).catch((reason) => {
          busyRef.current = false
          setBusy(false)
          setError(reason)
          if (dialog !== null) dialog.focus()
          // A refusal for a Session that is already gone still means the row is stale.
          if (reason?.code === 'session/not-found' || reason?.code === 'session/not-materialized') refreshList()
        })
      }

      const displayTitle = displayTitleOf(request, t)
      const children = Array.isArray(info?.children) ? info.children : []
      const ready = info !== null && loadError === null
      const done = result !== null
      const empty = ready && info.files === 0
      const childFiles = children.reduce((total, child) => total + (Number(child.files) || 0), 0)
      const childBytes = children.reduce((total, child) => total + (Number(child.bytes) || 0), 0)
      const totalFiles = ready ? info.files + (includeChildren && !done ? childFiles : 0) : 0
      const totalBytes = ready ? info.bytes + (includeChildren && !done ? childBytes : 0) : 0

      const facts = []
      facts.push(h('dt', { key: 'session-label' }, t('confirm.session')))
      facts.push(h('dd', { key: 'session-value' }, displayTitle))
      if (ready) {
        facts.push(h('dt', { key: 'dir-label' }, t('confirm.logDir')))
        facts.push(h('dd', { key: 'dir-value' }, String(info.logDir)))
        facts.push(h('dt', { key: 'files-label' }, t('confirm.files')))
        facts.push(h('dd', { key: 'files-value' }, t('confirm.filesValue', {
          files: done ? countOf(result.value?.files, totalFiles) : totalFiles,
          size: formatBytes(done ? countOf(result.value?.bytes, totalBytes) : totalBytes),
        })))
      }

      const title = done
        ? t(result.warnings.length > 0 ? 'confirm.cleanupTitle' : 'confirm.deletedTitle')
        : t('confirm.title')
      const body = done
        ? t(result.warnings.length > 0 ? 'confirm.cleanupBody' : 'confirm.deletedBody', { title: displayTitle })
        : t('confirm.body', { title: displayTitle })

      return h('div', {
        className: 'dsh-sp-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
      }, h('div', {
        className: 'dsh-sp-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-busy': busy,
        'aria-labelledby': 'dsh-sp-title',
        'aria-describedby': 'dsh-sp-desc',
        tabIndex: -1,
        ref: dialogRef,
      },
        h('div', { className: 'dsh-sp-head' },
          h('h2', { className: 'dsh-sp-title', id: 'dsh-sp-title' }, title),
          h('p', { className: 'dsh-sp-desc', id: 'dsh-sp-desc' }, body),
        ),
        info === null && loadError === null
          ? h('p', { className: 'dsh-sp-hint' }, t('confirm.loading'))
          : null,
        loadError !== null
          ? h('p', { className: 'dsh-sp-error', role: 'alert' }, describeFailure(loadError, t))
          : null,
        h('dl', { className: 'dsh-sp-facts' }, facts),
        empty && !done
          ? h('p', { className: 'dsh-sp-hint' }, t('confirm.empty'))
          : null,
        children.length > 0 && !done
          ? h('div', { className: 'dsh-sp-children' },
            h('label', { className: 'dsh-sp-check' },
              h('input', {
                type: 'checkbox',
                checked: includeChildren,
                disabled: busy,
                onChange: (event) => setIncludeChildren(event.target.checked),
              }),
              h('span', null, t('confirm.children', { count: children.length })),
            ),
            h('p', { className: 'dsh-sp-hint' },
              `${t('confirm.childrenValue', { files: childFiles, size: formatBytes(childBytes) })} · ${t('confirm.childrenHint')}`),
          )
          : null,
        error !== null ? h('p', { className: 'dsh-sp-error', role: 'alert' }, describeFailure(error, t)) : null,
        done && result.warnings.length > 0
          ? h('ul', { className: 'dsh-sp-warning', role: 'status' },
            result.warnings.map((warning, index) => h('li', { key: String(index) }, warning)))
          : null,
        busy ? h('p', { className: 'dsh-sp-status', role: 'status' }, t('confirm.deleting')) : null,
        h('div', { className: 'dsh-sp-footer' },
          h('button', {
            type: 'button',
            className: 'dsh-sp-button',
            ref: cancelRef,
            disabled: busy,
            onClick: close,
          }, t(done ? 'confirm.close' : 'confirm.cancel')),
          done || loadError !== null || empty
            ? null
            : h('button', {
              type: 'button',
              className: 'dsh-sp-button dsh-sp-danger',
              disabled: busy || !ready,
              onClick: confirm,
            }, busy ? t('confirm.deleting') : t('confirm.delete')),
        ),
      ))
    }

    /**
     * The title to show for one pending request.
     * @param request - pending deletion request.
     * @param t - this module's translator.
     * @returns the session title, or the untitled placeholder.
     */
    function displayTitleOf(request, t) {
      const raw = typeof request?.title === 'string' ? request.title.trim() : ''
      return raw.length > 0 ? raw : t('confirm.untitled')
    }

    /**
     * Mount the dictionary, the style sheet, the menu action, its icon, and the
     * confirmation dialog.
     * @param ctx - restricted Client Cordis Context.
     */
    function apply(ctx) {
      hostContext = ctx
      ctx.effect(() => ctx.locale.register(NS, { en: DICT_EN, zh: DICT_ZH }), 'session-purge: dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.dshPlugin = 'dsh-session-purge'
        style.textContent = CSS
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'session-purge: styles')

      // The host renders this key with whichever component registers it, so the
      // glyph stays a host-rendered menu icon instead of bespoke markup.
      ctx.slots.inject('contextMenu.icon', function* () {
        yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_KEY }, TrashIcon)
      })

      ctx.effect(() => ctx.contextMenus.register({
        id: ACTION_ID,
        target: 'session',
        // After the built-in Archive/Unarchive footer row (600).
        order: 700,
        observe: () => {
          const list = ctx.get('workspaces')?.list
          return typeof list?.getSnapshot === 'function' ? [list] : []
        },
        resolve: ({ sessionId, displayTitle }) => {
          const workspaces = ctx.get('workspaces')
          if (!isArchived(workspaces?.list?.getSnapshot(), sessionId)) return []
          return [{
            id: 'delete',
            label: ctx.locale.bind(NS)('menu.delete'),
            icon: { key: ICON_KEY },
            danger: true,
            separatorBefore: true,
            afterContent: true,
            run: () => {
              setPending({
                sessionId,
                title: typeof displayTitle === 'string' ? displayTitle : '',
              })
            },
          }]
        },
      }), 'session-purge: delete menu action')

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: DIALOG_ID,
        order: 500,
        locale: NS,
      }, PurgeConfirmDialog))
    }

    return {
      inject: ['connection', 'slots', 'locale', 'sessions', 'workspaces', 'contextMenus'],
      apply,
    }
  },
})
