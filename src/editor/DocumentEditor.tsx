import type { ChainedCommands, Editor, JSONContent } from '@tiptap/core'
import Collaboration from '@tiptap/extension-collaboration'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { addColumnAfter, addRowAfter, deleteTable } from '@tiptap/pm/tables'
import { useEffect, useRef, useState } from 'react'
import type { Doc } from 'yjs'
import { documentField } from '../demo'
import { downloadHtml, exportDocument, printHtml } from './export'
import { alignments, BlockFormatting, cleanPastedHtml, fonts, fontSizes, indents, lineHeights, safeLink, tableExtensions, TextFormatting } from './formatting'
import { InlineImage, type ImageAccess } from './images'
import { PageBreak, Pagination } from './pagination'
import { ReviewPanel, type ReviewAccess } from './ReviewPanel'
import { SearchPanel } from './SearchPanel'
import { localTextPosition, showTextPeers, TextPresence } from './text-presence'
import type { PeerActivity, TextPosition } from '../presence-model'

const preserveSelection = (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault()
const table: JSONContent = {
  type: 'table',
  content: Array.from({ length: 3 }, (_, row) => ({
    type: 'tableRow',
    content: Array.from({ length: 3 }, () => ({
      type: row === 0 ? 'tableHeader' : 'tableCell',
      content: [{ type: 'paragraph' }],
    })),
  })),
}

type FormatAction = { label: string; active?: string; run: (chain: ChainedCommands) => ChainedCommands }
const formatting: FormatAction[] = [
  { label: 'Bold', active: 'bold', run: chain => chain.toggleBold() },
  { label: 'Italic', active: 'italic', run: chain => chain.toggleItalic() },
  { label: 'Underline', active: 'underline', run: chain => chain.toggleUnderline() },
  { label: 'Strikethrough', active: 'strike', run: chain => chain.toggleStrike() },
  { label: 'Bullet list', active: 'bulletList', run: chain => chain.toggleBulletList() },
  { label: 'Numbered list', active: 'orderedList', run: chain => chain.toggleOrderedList() },
  { label: 'Checklist', active: 'taskList', run: chain => chain.toggleTaskList() },
  { label: 'Quote', active: 'blockquote', run: chain => chain.toggleBlockquote() },
  { label: 'Code block', active: 'codeBlock', run: chain => chain.toggleCodeBlock() },
  { label: 'Insert table', run: chain => chain.insertContent(table) },
  { label: 'Clear formatting', run: chain => chain.unsetAllMarks().clearNodes().resetAttributes('paragraph', ['alignment', 'lineSpacing', 'indentation']) },
]

function preference(key: string, value?: string) {
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function setBlockStyle(editor: Editor, name: string, value: string) {
  const chain = editor.chain().focus()
  for (const type of ['paragraph', 'heading']) chain.updateAttributes(type, { [name]: value || null })
  chain.run()
}

export function DocumentEditor({ document, editable = true, title = 'Sample document', images, review, peers, onTextActivity }: {
  document: Doc; editable?: boolean; title?: string; images?: ImageAccess; review?: ReviewAccess
  peers?: PeerActivity[]; onTextActivity?: (position: TextPosition | null) => void
}) {
  const [mode, setMode] = useState(() => preference('nemodoc-page-mode') === 'paged' ? 'paged' : 'continuous')
  const [paper, setPaper] = useState(() => preference('nemodoc-paper') === 'letter' ? 'letter' : 'a4')
  const [searchOpen, setSearchOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const imagePicker = useRef<HTMLInputElement>(null)
  const editor = useEditor({
    editable,
    extensions: [
      StarterKit.configure({ undoRedo: false, heading: { levels: [1, 2, 3] }, link: { openOnClick: false } }),
      Collaboration.configure({ document, field: documentField }),
      PageBreak, Pagination, TextPresence, TextFormatting, BlockFormatting, TaskList, TaskItem.configure({ nested: true }),
      ...tableExtensions, InlineImage.configure({ load: images?.load }),
    ],
    editorProps: {
      attributes: { 'aria-label': 'Document body', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true' },
      transformPastedHTML: cleanPastedHtml,
    },
  }, [document])
  useEffect(() => { editor?.setEditable(editable) }, [editor, editable])
  const publishText = useRef(onTextActivity)
  const textActivityEnabled = Boolean(onTextActivity)
  publishText.current = onTextActivity
  useEffect(() => {
    if (!editor || !textActivityEnabled) return
    const update = () => { if (editor.isFocused) publishText.current?.(localTextPosition(editor)) }
    const clear = () => publishText.current?.(null)
    editor.on('selectionUpdate', update).on('focus', update).on('blur', clear)
    const timer = window.setInterval(update, 4000)
    return () => {
      editor.off('selectionUpdate', update).off('focus', update).off('blur', clear)
      window.clearInterval(timer)
    }
  }, [editor, textActivityEnabled])
  useEffect(() => {
    if (editor && peers) showTextPeers(editor, peers)
  }, [editor, peers])

  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null
      const { doc } = editor.state
      const text = doc.textBetween(0, doc.content.size, ' ').trim()
      const block = editor.getAttributes(editor.isActive('heading') ? 'heading' : 'paragraph')
      const style = editor.getAttributes('textStyle')
      return {
        active: formatting.map(action => !!action.active && editor.isActive(action.active)),
        heading: editor.isActive('heading') ? String(block.level) : '',
        font: style.fontFamily ?? '',
        size: style.fontSize ?? '',
        color: style.color ?? '#242927',
        highlight: style.highlight ?? '#fff0a3',
        alignment: block.alignment ?? '',
        spacing: block.lineSpacing ?? '',
        indent: block.indentation ?? '',
        inTable: editor.isActive('table'),
        link: editor.isActive('link'),
        words: text ? text.split(/\s+/).length : 0,
      }
    },
  })

  if (!editor || !state) return null
  const current = editor

  async function exportAs(print: boolean) {
    setBusy(true)
    setNotice('')
    try {
      const html = await exportDocument(current.getHTML(), title, paper, images)
      if (current.isDestroyed) return
      if (print) printHtml(html)
      else downloadHtml(html, title)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not export the document.')
    } finally {
      setBusy(false)
    }
  }

  function setTextStyle(name: string, value: string) {
    current.chain().focus().setMark('textStyle', { [name]: value || null }).run()
  }

  function changeLink() {
    const entered = window.prompt('Link URL. Leave empty to remove the link.', current.getAttributes('link').href ?? '')
    if (entered === null) return
    const link = entered.trim() ? safeLink(entered.trim()) : null
    if (entered.trim() && !link) { setNotice('Use an HTTP, HTTPS, or mailto URL.'); return }
    const chain = current.chain().focus().extendMarkRange('link')
    if (link) chain.setLink({ href: link }).run()
    else chain.unsetLink().run()
    setNotice('')
  }

  async function uploadImage(file: File) {
    if (!images) return
    setBusy(true)
    setNotice('')
    try {
      const image = await images.upload(file)
      if (!current.isDestroyed && current.isEditable) current.chain().focus().insertContent({
        type: 'inlineImage', attrs: { imageId: image.id, width: image.width, height: image.height, alt: file.name },
      }).run()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to insert the image.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="editor-frame" aria-label="Document editor" data-page-mode={mode} data-paper={paper}>
    <div className="toolbar" role="group" aria-label="Page layout">
      <select aria-label="Editor mode" value={mode} onChange={event => {
        const value = event.target.value
        setMode(value)
        preference('nemodoc-page-mode', value)
      }}>
        <option value="continuous">Unpaginated</option><option value="paged">Paged</option>
      </select>
      <select aria-label="Paper size" value={paper} onChange={event => {
        const value = event.target.value
        setPaper(value)
        preference('nemodoc-paper', value)
      }}>
        <option value="a4">A4</option><option value="letter">US Letter</option>
      </select>
      {editable && <button type="button" onMouseDown={preserveSelection}
        onClick={() => current.chain().focus().insertContent({ type: 'pageBreak' }).run()}>Page break</button>}
      <button type="button" onClick={() => setSearchOpen(!searchOpen)} aria-expanded={searchOpen}>Find{editable ? ' and replace' : ''}</button>
      {review && <button type="button" onMouseDown={preserveSelection} onClick={() => setReviewOpen(!reviewOpen)}
        aria-expanded={reviewOpen}>Comments{review.threads.some(thread => thread.messages.some(message => message.mention?.you)) ? ' · Mentioned' : ''}</button>}
      <button type="button" disabled={busy} onClick={() => void exportAs(false)}>Download HTML</button>
      <button type="button" disabled={busy} onClick={() => void exportAs(true)}>Print / Save as PDF</button>
      <span className="word-count">{state.words} {state.words === 1 ? 'word' : 'words'}</span>
    </div>
    <div className="toolbar" hidden={!editable} role="group" aria-label="Text formatting">
      <select aria-label="Paragraph style" value={state.heading} onChange={event => {
        const value = event.target.value
        if (value === '1' || value === '2' || value === '3') current.chain().focus().setHeading({ level: +value as 1 | 2 | 3 }).run()
        else current.chain().focus().setParagraph().run()
      }}>
        <option value="">Body text</option><option value="1">Heading 1</option><option value="2">Heading 2</option><option value="3">Heading 3</option>
      </select>
      <select aria-label="Font family" value={state.font} onChange={event => setTextStyle('fontFamily', event.target.value)}>
        <option value="">Font family</option>{fonts.map(font => <option key={font}>{font}</option>)}
      </select>
      <select aria-label="Font size" value={state.size} onChange={event => setTextStyle('fontSize', event.target.value)}>
        <option value="">Font size</option>{Array.from(new Set([...fontSizes, ...(state.size ? [state.size] : [])])).map(size => <option key={size} value={size}>{size} px</option>)}
      </select>
      <label>Text color <input type="color" value={state.color} onChange={event => setTextStyle('color', event.target.value)} /></label>
      <label>Highlight <input type="color" value={state.highlight} onChange={event => setTextStyle('highlight', event.target.value)} /></label>
      <select aria-label="Text alignment" value={state.alignment} onChange={event => setBlockStyle(current, 'alignment', event.target.value)}>
        <option value="">Alignment</option>{alignments.map(value => <option key={value}>{value}</option>)}
      </select>
      <select aria-label="Line spacing" value={state.spacing} onChange={event => setBlockStyle(current, 'lineSpacing', event.target.value)}>
        <option value="">Line spacing</option>{lineHeights.map(value => <option key={value}>{value}</option>)}
      </select>
      <select aria-label="Indentation" value={state.indent} onChange={event => setBlockStyle(current, 'indentation', event.target.value)}>
        <option value="">Indentation</option>{indents.map(value => <option key={value} value={value}>{+value / 24}</option>)}
      </select>
      {formatting.map((action, index) => <button key={action.label} type="button" onMouseDown={preserveSelection}
        aria-pressed={action.active ? state.active[index] : undefined}
        onClick={() => action.run(current.chain().focus()).run()}>{action.label}</button>)}
      <button type="button" onMouseDown={preserveSelection} aria-pressed={state.link} onClick={changeLink}>Link</button>
      {state.inTable && <>
        <button type="button" onMouseDown={preserveSelection} onClick={() => addRowAfter(current.state, current.view.dispatch)}>Add table row</button>
        <button type="button" onMouseDown={preserveSelection} onClick={() => addColumnAfter(current.state, current.view.dispatch)}>Add table column</button>
        <button type="button" onMouseDown={preserveSelection} onClick={() => deleteTable(current.state, current.view.dispatch)}>Delete table</button>
      </>}
      {images && <><input ref={imagePicker} type="file" accept="image/png,image/jpeg" hidden onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void uploadImage(file)
      }} /><button type="button" disabled={busy} onMouseDown={preserveSelection} onClick={() => imagePicker.current?.click()}>Insert image</button></>}
    </div>
    {notice && <p className="editor-notice" role="alert">{notice}</p>}
    {searchOpen && <SearchPanel editor={current} editable={editable} />}
    <EditorContent className="editor-paper" editor={current} />
    {reviewOpen && review && <ReviewPanel editor={current} review={review} editable={editable} />}
  </section>
}
