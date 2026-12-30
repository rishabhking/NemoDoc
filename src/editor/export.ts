import type { ImageAccess } from './images'

const exportStyles = `
body{font:16px/1.55 system-ui,sans-serif;color:#202723;margin:32px auto;max-width:820px;padding-inline:16px;overflow-wrap:anywhere}
img{max-width:100%;max-height:660px;height:auto}table{width:100%;border-collapse:collapse}
th,td{border:1px solid #aeb7b0;padding:.35em .55em;vertical-align:top}thead{display:table-header-group}
pre{white-space:pre-wrap}blockquote{border-inline-start:3px solid #b5beb6;padding-inline-start:1em}
[data-page-break]{border-top:1px dashed #b5beb6}
@media print{body{margin:0;padding:0;max-width:none}img{max-height:215mm}tr{break-inside:avoid}[data-page-break]{border:0;break-after:page}}
`

export async function exportDocument(html: string, title: string, paper: string, imageAccess?: ImageAccess) {
  const template = document.createElement('template')
  template.innerHTML = html
  await Promise.all(Array.from(template.content.querySelectorAll('img[data-image-id]'), async image => {
    const id = image.getAttribute('data-image-id')
    if (!id || !imageAccess) throw new Error('An image could not be included in the export.')
    const blob = await imageAccess.load(id)
    const source = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    image.setAttribute('src', source)
    image.removeAttribute('data-image-id')
  }))
  const titleElement = document.createElement('title')
  titleElement.textContent = title
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' + titleElement.outerHTML
    + '<style>@page{size:' + (paper === 'letter' ? 'letter' : 'A4') + ';margin:20mm}' + exportStyles
    + '</style></head><body>' + template.innerHTML + '</body></html>'
}

export function downloadHtml(html: string, title: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = (title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'NemoDoc') + '.html'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function printHtml(html: string) {
  const frame = document.createElement('iframe')
  frame.title = 'Print document'
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.className = 'print-frame'
  frame.onload = () => {
    const target = frame.contentWindow
    if (!target) { frame.remove(); return }
    target.addEventListener('afterprint', () => frame.remove(), { once: true })
    target.focus()
    target.print()
  }
  frame.srcdoc = html
  document.body.appendChild(frame)
}
