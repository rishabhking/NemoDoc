import { Extension, Mark, Node } from '@tiptap/core'
import { tableEditing } from '@tiptap/pm/tables'

export const fonts = ['Arial', 'Georgia', 'Courier New', 'Times New Roman', 'Verdana']
export const fontSizes = ['10', '12', '14', '16', '18', '24', '32']
export const alignments = ['left', 'center', 'right', 'justify']
export const lineHeights = ['1', '1.25', '1.5', '1.75', '2']
export const indents = ['0', '24', '48', '72', '96']

export function safeColor(value: unknown) {
  if (typeof value !== 'string') return null
  if (/^#[\da-f]{6}$/i.test(value)) return value.toLowerCase()
  if (/^#[\da-f]{3}$/i.test(value)) return '#' + [...value.slice(1).toLowerCase()].map(channel => channel.repeat(2)).join('')
  const rgb = /^rgb\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\s*\)$/.exec(value)
  if (!rgb || rgb.slice(1).some(channel => +channel > 255)) return null
  return '#' + rgb.slice(1).map(channel => (+channel).toString(16).padStart(2, '0')).join('')
}

export function safeFont(value: unknown) {
  if (typeof value !== 'string') return null
  const first = value.split(',')[0].trim().replace(/^['"]|['"]$/g, '')
  return fonts.find(font => font.toLowerCase() === first.toLowerCase()) ?? null
}

export function safeSize(value: unknown) {
  if (typeof value !== 'string') return null
  const match = /^(\d+(?:\.\d+)?)(px|pt)?$/.exec(value)
  if (!match) return null
  const size = Math.round(Number(match[1]) * (match[2] === 'pt' ? 4 / 3 : 1))
  return size >= 8 && size <= 72 ? String(size) : null
}

const textStyles = [
  ['fontFamily', 'font-family', safeFont, ''],
  ['fontSize', 'font-size', safeSize, 'px'],
  ['color', 'color', safeColor, ''],
  ['highlight', 'background-color', safeColor, ''],
] as const

export const TextFormatting = Mark.create({
  name: 'textStyle',
  addAttributes() {
    return Object.fromEntries(textStyles.map(([key, property, validate, unit]) => [key, {
      default: null,
      parseHTML: (element: HTMLElement) => validate(element.style.getPropertyValue(property)),
      renderHTML: (attributes: Record<string, unknown>) => {
        const value = validate(attributes[key])
        return value ? { style: property + ': ' + value + unit } : {}
      },
    }]))
  },
  parseHTML: () => [{
    tag: 'span[style], font[style], mark[style]',
    getAttrs: node => textStyles.some(([, property, validate]) => validate((node as HTMLElement).style.getPropertyValue(property))) ? {} : false,
  }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
})

const blockStyles = [
  ['alignment', 'text-align', alignments, ''],
  ['lineSpacing', 'line-height', lineHeights, ''],
  ['indentation', 'padding-inline-start', indents, 'px'],
] as const

export const BlockFormatting = Extension.create({
  name: 'blockFormatting',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading'],
      attributes: Object.fromEntries(blockStyles.map(([key, property, values, unit]) => [key, {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.style.getPropertyValue(property).replace(/px$/, '')
          return (values as readonly string[]).includes(value) ? value : null
        },
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = attributes[key]
          return typeof value === 'string' && (values as readonly string[]).includes(value) ? { style: property + ': ' + value + unit } : {}
        },
      }])),
    }]
  },
})

const tableRoles = { table: 'table', tableRow: 'row', tableCell: 'cell', tableHeader: 'header_cell' } as const

const Table = Node.create({
  name: 'table', group: 'block', content: 'tableRow+', isolating: true,
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['table', ['tbody', 0]],
  extendNodeSchema(node) {
    return { tableRole: tableRoles[node.name as keyof typeof tableRoles] }
  },
  addProseMirrorPlugins: () => [tableEditing()],
})

const Row = Node.create({
  name: 'tableRow', content: '(tableCell | tableHeader)+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
})

function tableCell(name: string, tag: string) {
  return Node.create({
    name, content: 'block+', isolating: true,
    addAttributes: () => ({
      colspan: { default: 1, parseHTML: element => Math.min(20, Math.max(1, Number(element.getAttribute('colspan')) || 1)) },
      rowspan: { default: 1, parseHTML: element => Math.min(50, Math.max(1, Number(element.getAttribute('rowspan')) || 1)) },
      colwidth: { default: null, rendered: false },
    }),
    parseHTML: () => [{ tag }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })
}

export const tableExtensions = [Table, Row, tableCell('tableCell', 'td'), tableCell('tableHeader', 'th')]

export function safeLink(value: string) {
  try {
    const address = new URL(value)
    return ['https:', 'http:', 'mailto:'].includes(address.protocol) ? address.href : null
  } catch {
    return null
  }
}

const tags = new Set('p div span b strong i em u s strike del code pre h1 h2 h3 blockquote ul ol li a br hr table tbody thead tfoot tr td th mark font img'.split(' '))
const discard = new Set('script style iframe object embed template svg math form input textarea select button video audio link meta'.split(' '))

export function cleanPastedHtml(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const node of Array.from(template.content.querySelectorAll('*'))) {
    if (!template.content.contains(node)) continue
    const tag = node.localName
    const asset = tag === 'img' ? node.getAttribute('data-image-id') : null
    if (discard.has(tag) || (tag === 'img' && (!asset || !/^[a-f0-9-]{36}$/.test(asset)))) {
      node.remove()
      continue
    }
    if (!tags.has(tag) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      node.replaceWith(...node.childNodes)
      continue
    }
    const element = node as HTMLElement
    const styles: [string, string][] = []
    for (const [, property, validate, unit] of textStyles) {
      const fallback = tag === 'font' ? element.getAttribute(property === 'font-family' ? 'face' : property) : null
      const value = validate(element.style.getPropertyValue(property) || fallback)
      if (value) styles.push([property, value + unit])
    }
    for (const [, property, values, unit] of blockStyles) {
      const value = element.style.getPropertyValue(property).replace(/px$/, '')
      if ((values as readonly string[]).includes(value)) styles.push([property, value + unit])
    }
    for (const [property, allowed] of [
      ['font-weight', /^(normal|bold|[1-9]00)$/], ['font-style', /^(normal|italic)$/],
      ['text-decoration-line', /^(underline|line-through|underline line-through)$/],
    ] as const) {
      const value = element.style.getPropertyValue(property)
      if (allowed.test(value)) styles.push([property, value])
    }
    const href = tag === 'a' ? safeLink(element.getAttribute('href') ?? '') : null
    const spans = (tag === 'td' || tag === 'th') ? ['colspan', 'rowspan'].map(name => [name, element.getAttribute(name)] as const) : []
    const isBreak = tag === 'div' && element.hasAttribute('data-page-break')
    const taskList = tag === 'ul' && element.getAttribute('data-type') === 'taskList'
    const taskItem = tag === 'li' && element.getAttribute('data-type') === 'taskItem'
    const checked = element.getAttribute('data-checked') === 'true'
    const alt = asset ? element.getAttribute('alt') : null
    const dimensions = asset ? ['width', 'height'].map(name => [name, element.getAttribute(name)] as const) : []
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name)
    if (href) element.setAttribute('href', href)
    if (isBreak) element.setAttribute('data-page-break', '')
    if (taskList) element.setAttribute('data-type', 'taskList')
    if (taskItem) {
      element.setAttribute('data-type', 'taskItem')
      element.setAttribute('data-checked', String(checked))
    }
    if (asset) element.setAttribute('data-image-id', asset)
    if (alt) element.setAttribute('alt', alt.slice(0, 200))
    for (const [name, value] of dimensions) if (value && /^\d{1,4}$/.test(value) && +value <= 2048) element.setAttribute(name, value)
    for (const [name, value] of spans) if (value && /^[1-9]\d?$/.test(value)) element.setAttribute(name, value)
    for (const [property, value] of styles) element.style.setProperty(property, value)
    if (['p', 'h1', 'h2', 'h3'].includes(tag)) {
      const inherited = styles.filter(([property]) => !blockStyles.some(([, blockProperty]) => blockProperty === property))
      if (inherited.length) {
        const span = document.createElement('span')
        for (const [property, value] of inherited) span.style.setProperty(property, value)
        for (const child of Array.from(element.childNodes)) span.appendChild(child)
        element.appendChild(span)
      }
    }
  }
  return template.innerHTML
}
