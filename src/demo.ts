import * as Y from 'yjs'

export const demoRoom = 'day-one'
export const collaborationPath = '/api/collaboration'
export const documentField = 'content'

export const isLoopback = (hostname: string) =>
  hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'

export function createDemoDocument() {
  const document = new Y.Doc()
  const paragraph = new Y.XmlElement('paragraph')
  const text = new Y.XmlText()

  text.insert(0, 'Start writing here.')
  paragraph.insert(0, [text])
  document.getXmlFragment(documentField).insert(0, [paragraph])

  return document
}
