import * as monaco from 'monaco-editor'

const EXT_LANG_MAP: Record<string, string> = {
  py: 'python', ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
  vue: 'html', html: 'html', css: 'css', scss: 'scss', less: 'less',
  json: 'json', md: 'markdown', yaml: 'yaml', yml: 'yaml',
  toml: 'ini', ini: 'ini', sql: 'sql', sh: 'shell', bash: 'shell',
  go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', rb: 'ruby',
  php: 'php', c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp',
  dockerfile: 'dockerfile', makefile: 'makefile',
}

export function detectLanguage(path: string): string {
  const name = path.split('/').pop() || ''
  const lower = name.toLowerCase()
  if (lower === 'dockerfile') return 'dockerfile'
  if (lower === 'makefile') return 'makefile'
  if (lower === '.gitignore' || lower === '.env') return 'plaintext'
  const ext = lower.split('.').pop() || ''
  return EXT_LANG_MAP[ext] || 'plaintext'
}

let themeRegistered = false

function ensureTheme() {
  if (themeRegistered) return
  themeRegistered = true
  monaco.editor.defineTheme('quorum-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#1a1b26',
      'editor.foreground': '#a9b1d6',
      'editorLineNumber.foreground': '#3b4261',
      'editor.lineHighlightBackground': '#1f2335',
      'editor.selectionBackground': '#33467c',
      'editorCursor.foreground': '#c0caf5',
    },
  })
}

export function createEditor(
  container: HTMLElement,
  options?: monaco.editor.IStandaloneEditorConstructionOptions,
): monaco.editor.IStandaloneCodeEditor {
  ensureTheme()
  return monaco.editor.create(container, {
    theme: 'quorum-dark',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
    lineNumbers: 'on',
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    padding: { top: 8 },
    ...options,
  })
}

export function createDiffEditor(
  container: HTMLElement,
  options?: monaco.editor.IDiffEditorConstructionOptions,
): monaco.editor.IStandaloneDiffEditor {
  ensureTheme()
  return monaco.editor.createDiffEditor(container, {
    theme: 'quorum-dark',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
    scrollBeyondLastLine: false,
    renderSideBySide: true,
    ...options,
  })
}

export function setDiffModel(
  editor: monaco.editor.IStandaloneDiffEditor,
  original: string,
  modified: string,
  language: string,
) {
  editor.setModel({
    original: monaco.editor.createModel(original, language),
    modified: monaco.editor.createModel(modified, language),
  })
}

export function setModel(
  editor: monaco.editor.IStandaloneCodeEditor,
  content: string,
  language: string,
) {
  editor.setModel(monaco.editor.createModel(content, language))
}
