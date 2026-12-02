// Playwright's accessibility tree is the source of truth for addressing
// elements: every node it can reference gets a unique id ("e48"), which
// Playwright resolves through the `aria-ref=` selector. The "ai" mode also
// folds cursor-driven custom widgets (div/span with a click handler) into the
// tree and marks them `[cursor=pointer]`, which is what course outlines and
// dashboards are built from.
//
// The tree is verbose, so it is reduced to one line per interactive node,
// keeping the text of the nearest preceding sibling - that is what tells two
// identical entries (two "作业" nodes) apart.

export interface SnapshotElement {
  ref: string
  role: string
  name: string
  ctx: string
}

/** ARIA roles that imply the user can interact with the node. */
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'listbox',
  'option',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem'
])

interface AriaNode {
  indent: number
  role: string
  ref: string
  cursor: boolean
  text: string
  named: boolean
  kids: AriaNode[]
}

/** Icon fonts render as private-use characters; they carry no meaning. */
const cleanText = (s: string): string =>
  (s ?? '').replace(/[\uE000-\uF8FF\uFFFD]/g, ' ').replace(/\s+/g, ' ').trim()

/** Parse the YAML-ish a11y tree into nodes, keeping Playwright's refs. */
export function parseAriaTree(yaml: string): AriaNode {
  const root: AriaNode = { indent: -1, role: '', ref: '', cursor: false, text: '', named: false, kids: [] }
  const stack: AriaNode[] = [root]
  for (const raw of yaml.split('\n')) {
    if (!raw.trim()) continue
    const trimmed = raw.trim()
    if (!trimmed.startsWith('- ')) continue
    const indent = raw.length - raw.trimStart().length
    let head = trimmed.slice(2)
    const ref = (head.match(/\[ref=([^\]]+)\]/) ?? [])[1] ?? ''
    const cursor = head.includes('[cursor=pointer]')
    head = head.replace(/\[[^\]]*\]/g, '').trim().replace(/:\s*$/, '')
    let role = head
    let text = ''
    let named = false
    const quoted = head.match(/^(\w+)\s+"([\s\S]*)"$/)
    const colon = head.indexOf(': ')
    if (quoted) {
      role = quoted[1]
      text = quoted[2]
      named = true
    } else if (colon >= 0) {
      role = head.slice(0, colon).trim()
      text = head.slice(colon + 2).trim().replace(/^"(.*)"$/, '$1')
    }
    role = role.trim()
    const node: AriaNode = { indent, role, ref, cursor, text: cleanText(text), named, kids: [] }
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
    stack[stack.length - 1].kids.push(node)
    stack.push(node)
  }
  return root
}

/** Text of a node and everything below it, in document order. */
function leafTexts(node: AriaNode, out: string[] = []): string[] {
  if (node.text) out.push(node.text)
  for (const kid of node.kids) leafTexts(kid, out)
  return out
}

/** Flatten the tree into the list the agent picks from. */
export function collectElements(root: AriaNode, limit: number): SnapshotElement[] {
  const elements: SnapshotElement[] = []
  const walk = (node: AriaNode, ctx: string): void => {
    let prev = ctx
    for (const kid of node.kids) {
      if (kid.ref && (kid.cursor || INTERACTIVE_ROLES.has(kid.role)) && elements.length < limit) {
        const leaves = leafTexts(kid)
        const name = kid.named ? kid.text : [...new Set(leaves)].join(' ')
        elements.push({ ref: kid.ref, role: kid.role, name: name.slice(0, 60), ctx: prev.slice(0, 40) })
      }
      const last = leafTexts(kid).slice(-1)[0] ?? ''
      walk(kid, last || prev)
      prev = last || prev
    }
  }
  walk(root, '')
  return elements
}
