import { Type, type TSchema } from '@mariozechner/pi-ai'
import type { AgentTool } from '@mariozechner/pi-agent-core'
import { canonicalUrl } from '../shared/types'
import type { Bookmark } from '../shared/types'
import { formatSnapshot, type BrowserPane } from './browser'
import { addBookmark, editBookmark, listBookmarks, removeBookmark } from './bookmarkStore'

export const TOOL_LABELS: Record<string, string> = {
  browser_snapshot: '页面快照',
  browser_screenshot: '页面截图',
  browser_navigate: '打开网页',
  browser_click: '点击元素',
  browser_drag: '拖拽元素',
  browser_type: '输入文本',
  browser_press_key: '按键',
  browser_scroll: '滚动页面',
  browser_read_text: '读取文本',
  browser_logs: '页面日志',
  browser_wait: '等待',
  browser_back: '后退',
  browser_forward: '前进',
  browser_reload: '刷新页面',
  browser_bookmark_add: '收藏网页',
  browser_bookmark_list: '查看收藏',
  browser_bookmark_edit: '编辑收藏',
  browser_bookmark_remove: '移除收藏'
}

/** The bookmarks a url/title refers to: url matches exactly, title by substring. */
function matchBookmarks(all: Bookmark[], url?: string, title?: string): Bookmark[] {
  const byUrl = url ? canonicalUrl(url) : ''
  const byTitle = title?.trim().toLowerCase() ?? ''
  return all.filter((bookmark) => {
    if (byUrl) return canonicalUrl(bookmark.url) === byUrl
    if (byTitle) return bookmark.title.toLowerCase().includes(byTitle)
    return false
  })
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function textResult(text: string, details: Record<string, unknown> = {}) {
  return { content: [{ type: 'text' as const, text }], details }
}

/** Tell the model which coordinate space the screenshot uses. */
function coordinateHint(image: {
  width: number
  height: number
  viewportWidth: number
  viewportHeight: number
}): string {
  return `截图尺寸 ${image.width}x${image.height}，视口 ${image.viewportWidth}x${image.viewportHeight}（拖拽坐标按截图上的像素填写，程序自动换算成页面坐标）`
}

/** A drag endpoint: either an element or a point on the last screenshot. */
function dragPointSchema() {
  return Type.Object({
    ref: Type.Optional(Type.String({ description: '快照中的元素 ref，如 e48' })),
    role: Type.Optional(Type.String({ description: 'ARIA 角色，如 button' })),
    name: Type.Optional(Type.String({ description: '元素的可访问名称' })),
    text: Type.Optional(Type.String({ description: '元素可见文字' })),
    nth: Type.Optional(Type.Number({ description: '第几个匹配（从 1 开始）' })),
    imageX: Type.Optional(Type.Number({ description: '截图上的横坐标（像素）' })),
    imageY: Type.Optional(Type.Number({ description: '截图上的纵坐标（像素）' }))
  })
}

/** Human-readable description of how an element was addressed. */
function describeTarget(target: {
  ref?: string
  role?: string
  name?: string
  text?: string
  nth?: number
}): string {
  if (target.ref) return `[${target.ref}]`
  if (target.role) return `role=${target.role}${target.name ? ` name=${target.name}` : ''}`
  const base = `text=${target.text ?? ''}`
  return target.nth !== undefined ? `${base} 第${target.nth}个` : base
}

/** Helper so each tool's execute() gets params typed from its TypeBox schema. */
function tool<P extends TSchema, D = Record<string, unknown>>(definition: AgentTool<P, D>): AgentTool<any> {
  return definition as AgentTool<any>
}

export function createBrowserTools(browser: BrowserPane): AgentTool<any>[] {
  return [
    tool({
      name: 'browser_snapshot',
      label: TOOL_LABELS.browser_snapshot!,
      description:
        '获取当前网页的可交互元素列表（带编号）、页面文本和截图。执行点击、输入等操作前必须先调用本工具；页面跳转或内容变化后元素编号会失效，需要重新快照。',
      parameters: Type.Object({}),
      execute: async () => {
        const snapshot = await browser.snapshot()
        const image = await browser.screenshotBase64()
        return {
          content: [
            { type: 'text' as const, text: `${formatSnapshot(snapshot)}\n${coordinateHint(image)}` },
            { type: 'image' as const, data: image.data, mimeType: 'image/jpeg' }
          ],
          details: { url: snapshot.url, elementCount: snapshot.elements.length }
        }
      }
    }),
    tool({
      name: 'browser_screenshot',
      label: TOOL_LABELS.browser_screenshot!,
      description: '截取当前页面视口的截图，用于视觉确认页面状态。',
      parameters: Type.Object({}),
      execute: async () => {
        const image = await browser.screenshotBase64()
        return {
          content: [
            { type: 'text' as const, text: `已截取当前页面截图。${coordinateHint(image)}` },
            { type: 'image' as const, data: image.data, mimeType: 'image/jpeg' }
          ],
          details: {}
        }
      }
    }),
    tool({
      name: 'browser_navigate',
      label: TOOL_LABELS.browser_navigate!,
      description: '在浏览器中打开指定 URL（未写协议时自动补 https://），等待页面加载完成。',
      parameters: Type.Object({
        url: Type.String({ description: '要打开的网址，例如 https://www.baidu.com' })
      }),
      execute: async (_id, params) => {
        const state = await browser.navigate(params.url)
        return textResult(`已打开: ${state.url}\n标题: ${state.title}`, { url: state.url })
      }
    }),
    tool({
      name: 'browser_click',
      label: TOOL_LABELS.browser_click!,
      description:
        '点击页面上的元素。寻址方式：ref（browser_snapshot 返回的唯一编号，如 e48，优先用）、role+name（如 role=button, name=登录）、text（元素可见文字，必须唯一）。' +
        '文字或角色匹配到多个元素时会报错并列出候选，此时改用 ref 或加 nth（第几个匹配，从 1 开始）。点击后如触发页面跳转会自动等待加载。',
      parameters: Type.Object({
        ref: Type.Optional(Type.String({ description: '快照中的元素 ref，如 e48' })),
        role: Type.Optional(Type.String({ description: 'ARIA 角色，如 button / link / textbox' })),
        name: Type.Optional(Type.String({ description: '元素的可访问名称（按钮文字等）' })),
        text: Type.Optional(Type.String({ description: '元素可见文字' })),
        nth: Type.Optional(Type.Number({ description: '第几个匹配（从 1 开始），仅当匹配到多个时使用' }))
      }),
      execute: async (_id, params) => {
        const target = {
          ref: params.ref,
          role: params.role,
          name: params.name,
          text: params.text,
          nth: params.nth
        }
        await browser.clickElement(target)
        const state = browser.getState()
        return textResult(`已点击元素 ${describeTarget(target)}。当前页面: ${state.url}`, {
          ...target,
          url: state.url
        })
      }
    }),
    tool({
      name: 'browser_drag',
      label: TOOL_LABELS.browser_drag!,
      description:
        '按住鼠标从一个点拖到另一个点再松开，用于滑块、拖拽排序、画布上的操作。' +
        '起点和终点都可以是元素（ref/role/name/text/nth），也可以是截图上的像素坐标（imageX/imageY，与截图尺寸一致，程序自动换算成页面坐标）。' +
        '滑块和画布不在可访问性树里，只能用坐标：先 browser_screenshot 看图，拿滑块把手的位置当起点、目标位置当终点。',
      parameters: Type.Object({
        from: dragPointSchema(),
        to: dragPointSchema(),
        steps: Type.Optional(Type.Number({ description: '轨迹步数，默认按距离自动' }))
      }),
      execute: async (_id, params) => {
        const result = await browser.dragElement(params.from, params.to, params.steps)
        const state = browser.getState()
        return textResult(
          `已从 (${Math.round(result.from.x)}, ${Math.round(result.from.y)}) 拖到 (${Math.round(result.to.x)}, ${Math.round(result.to.y)})。当前页面: ${state.url}`,
          { url: state.url }
        )
      }
    }),
    tool({
      name: 'browser_type',
      label: TOOL_LABELS.browser_type!,
      description:
        '在输入框、文本域或下拉框中输入内容。寻址方式：ref（快照返回的唯一编号，如 e48，优先用）或 role+name。text 为要输入的内容（下拉框则填写选项文本或 value）。' +
        '匹配到多个元素时会报错并列出候选，此时改用 ref 或加 nth（第几个匹配，从 1 开始）。submit=true 时输入后按回车（常用于搜索）。',
      parameters: Type.Object({
        ref: Type.Optional(Type.String({ description: '快照中的元素 ref，如 e48' })),
        role: Type.Optional(Type.String({ description: 'ARIA 角色，如 textbox / combobox' })),
        name: Type.Optional(Type.String({ description: '元素的可访问名称' })),
        text: Type.String({ description: '要输入的文本；下拉框则填写选项文本或 value' }),
        nth: Type.Optional(Type.Number({ description: '第几个匹配（从 1 开始），仅当匹配到多个时使用' })),
        submit: Type.Optional(Type.Boolean({ description: '输入后是否按回车提交' }))
      }),
      execute: async (_id, params) => {
        const target = {
          ref: params.ref,
          role: params.role,
          name: params.name,
          nth: params.nth
        }
        await browser.typeIntoElement(target, params.text, params.submit === true)
        const state = browser.getState()
        return textResult(`已向元素 ${describeTarget(target)} 输入文本。当前页面: ${state.url}`, {
          ...target,
          url: state.url
        })
      }
    }),
    tool({
      name: 'browser_press_key',
      label: TOOL_LABELS.browser_press_key!,
      description: '向页面发送一次按键，例如 Enter、Escape、Tab、PageDown、ArrowDown。',
      parameters: Type.Object({
        key: Type.String({ description: '按键名，如 Enter / Escape / Tab / PageDown' })
      }),
      execute: async (_id, params) => {
        await browser.pressKey(params.key)
        await sleep(200)
        return textResult(`已按下按键 ${params.key}。`, { key: params.key })
      }
    }),
    tool({
      name: 'browser_scroll',
      label: TOOL_LABELS.browser_scroll!,
      description: '向下或向上滚动页面，amount 为像素数（默认 700）。',
      parameters: Type.Object({
        direction: Type.Union([Type.Literal('up'), Type.Literal('down')], {
          description: '滚动方向'
        }),
        amount: Type.Optional(Type.Number({ description: '滚动像素数，默认 700' }))
      }),
      execute: async (_id, params) => {
        await browser.scrollPage(params.direction, params.amount ?? 700)
        return textResult(`已向${params.direction === 'down' ? '下' : '上'}滚动页面。`, {
          direction: params.direction
        })
      }
    }),
    tool({
      name: 'browser_read_text',
      label: TOOL_LABELS.browser_read_text!,
      description:
        '读取整个页面或指定 CSS 选择器元素的可见文本（截断至 8000 字符）。适合提取列表、正文、搜索结果等。',
      parameters: Type.Object({
        selector: Type.Optional(Type.String({ description: '可选 CSS 选择器，缺省读取整页文本' }))
      }),
      execute: async (_id, params) => {
        const text = await browser.readText(params.selector)
        return textResult(text || '(无文本)', { selector: params.selector ?? null })
      }
    }),
    tool({
      name: 'browser_logs',
      label: TOOL_LABELS.browser_logs!,
      description:
        '查看内嵌页面最近的 console 输出、失败的请求和页面脚本错误。用于排查页面交互失败的原因（clear=true 可在读取后清空缓冲）。',
      parameters: Type.Object({
        clear: Type.Optional(Type.Boolean({ description: '读取后是否清空日志缓冲' }))
      }),
      execute: async (_id, params) => {
        const logs = browser.getLogs()
        if (params.clear === true) browser.clearLogs()
        return textResult(logs.length ? logs.join('\n') : '(无页面日志)', { count: logs.length })
      }
    }),
    tool({
      name: 'browser_wait',
      label: TOOL_LABELS.browser_wait!,
      description:
        '等待指定毫秒数，或等待页面上出现某段文本（最多 15 秒）。用于等待异步内容加载。',
      parameters: Type.Object({
        ms: Type.Optional(Type.Number({ description: '等待毫秒数，最大 15000' })),
        text: Type.Optional(Type.String({ description: '等待页面上出现的文本' }))
      }),
      execute: async (_id, params) => {
        if (params.text) {
          const found = await browser.waitForText(params.text)
          return textResult(found ? `已找到文本: ${params.text}` : `等待超时，未找到文本: ${params.text}`, {
            found
          })
        }
        const ms = Math.min(Math.max(params.ms ?? 1000, 0), 15_000)
        await sleep(ms)
        return textResult(`已等待 ${ms} 毫秒。`, { ms })
      }
    }),
    tool({
      name: 'browser_back',
      label: TOOL_LABELS.browser_back!,
      description: '浏览器后退一页。',
      parameters: Type.Object({}),
      execute: async () => {
        const state = await browser.back()
        return textResult(`已后退，当前页面: ${state.url}`, { url: state.url })
      }
    }),
    tool({
      name: 'browser_forward',
      label: TOOL_LABELS.browser_forward!,
      description: '浏览器前进一页。',
      parameters: Type.Object({}),
      execute: async () => {
        const state = await browser.forward()
        return textResult(`已前进，当前页面: ${state.url}`, { url: state.url })
      }
    }),
    tool({
      name: 'browser_reload',
      label: TOOL_LABELS.browser_reload!,
      description: '刷新当前页面。',
      parameters: Type.Object({}),
      execute: async () => {
        const state = await browser.reload()
        return textResult(`页面已刷新: ${state.url}`, { url: state.url })
      }
    }),
    tool({
      name: 'browser_bookmark_add',
      label: TOOL_LABELS.browser_bookmark_add!,
      description:
        '把一个网址收藏到收藏夹。url 省略时收藏当前页面，title 省略时用页面标题（没有标题则用域名）。' +
        '同一个网址不会重复收藏。',
      parameters: Type.Object({
        url: Type.Optional(Type.String({ description: '要收藏的网址；省略则收藏当前页面' })),
        title: Type.Optional(Type.String({ description: '收藏名称；省略则用页面标题' }))
      }),
      execute: async (_id, params) => {
        const target = params.url?.trim() || browser.getState().url
        if (!target) throw new Error('当前没有可收藏的页面')
        const title = params.title?.trim() || browser.getState().title
        const bookmark = addBookmark({ url: target, title: title || undefined })
        return textResult(`已收藏: ${bookmark.title}\n${bookmark.url}`, {
          id: bookmark.id,
          url: bookmark.url
        })
      }
    }),
    tool({
      name: 'browser_bookmark_list',
      label: TOOL_LABELS.browser_bookmark_list!,
      description: '列出收藏夹里的全部收藏。',
      parameters: Type.Object({}),
      execute: async () => {
        const all = listBookmarks()
        if (all.length === 0) return textResult('收藏夹是空的。', { count: 0 })
        const lines = all.map((bookmark, index) => `${index + 1}. ${bookmark.title}\n   ${bookmark.url}`)
        return textResult(lines.join('\n'), { count: all.length })
      }
    }),
    tool({
      name: 'browser_bookmark_remove',
      label: TOOL_LABELS.browser_bookmark_remove!,
      description:
        '从收藏夹移除一条收藏。用 url 精确匹配，或用 title 做包含匹配。匹配到多条时会报错并列出候选，请改用 url 指定。',
      parameters: Type.Object({
        url: Type.Optional(Type.String({ description: '要移除的网址' })),
        title: Type.Optional(Type.String({ description: '要移除的收藏名称（包含匹配）' }))
      }),
      execute: async (_id, params) => {
        const all = listBookmarks()
        const hits = matchBookmarks(all, params.url, params.title)
        if (hits.length === 0) {
          const current = all.map((bookmark) => `- ${bookmark.title} (${bookmark.url})`).join('\n')
          throw new Error(`没有找到匹配的收藏。当前收藏夹：\n${current || '(空)'}`)
        }
        if (hits.length > 1) {
          const candidates = hits.map((bookmark) => `- ${bookmark.title} → ${bookmark.url}`).join('\n')
          throw new Error(`匹配到 ${hits.length} 条收藏，无法确定删哪一条。请改用 url 指定：\n${candidates}`)
        }
        const hit = hits[0]!
        removeBookmark(hit.id)
        return textResult(`已移除收藏: ${hit.title}`, { url: hit.url })
      }
    }),
    tool({
      name: 'browser_bookmark_edit',
      label: TOOL_LABELS.browser_bookmark_edit!,
      description:
        '修改一条收藏的名称或网址。先用 url（精确匹配）或 title（包含匹配）找到要改的那条收藏，再用 newTitle / newUrl 指定新内容；' +
        '匹配到多条时会报错并列出候选，请改用 url 指定。新网址不能与已有收藏重复。',
      parameters: Type.Object({
        url: Type.Optional(Type.String({ description: '要修改的收藏（当前网址，精确匹配）' })),
        title: Type.Optional(Type.String({ description: '要修改的收藏（当前名称，包含匹配）' })),
        newTitle: Type.Optional(Type.String({ description: '新的收藏名称' })),
        newUrl: Type.Optional(Type.String({ description: '新的网址' }))
      }),
      execute: async (_id, params) => {
        const all = listBookmarks()
        const hits = matchBookmarks(all, params.url, params.title)
        if (hits.length === 0) {
          const current = all.map((bookmark) => `- ${bookmark.title} (${bookmark.url})`).join('\n')
          throw new Error(`没有找到匹配的收藏。当前收藏夹：\n${current || '(空)'}`)
        }
        if (hits.length > 1) {
          const candidates = hits.map((bookmark) => `- ${bookmark.title} → ${bookmark.url}`).join('\n')
          throw new Error(`匹配到 ${hits.length} 条收藏，无法确定改哪一条。请改用 url 指定：\n${candidates}`)
        }
        if (params.newTitle === undefined && params.newUrl === undefined) {
          throw new Error('请提供 newTitle 或 newUrl，说明要改成什么')
        }
        const updated = editBookmark(hits[0]!.id, {
          title: params.newTitle,
          url: params.newUrl
        })
        return textResult(`已修改收藏: ${updated.title}\n${updated.url}`, { url: updated.url })
      }
    })
  ]
}
