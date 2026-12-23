import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'

import ts from 'typescript'

// ux-wave3-polish S1: every staff screen speaks «tú» (the register of the student portal): no voseo, no «usted» imperatives,
// and the accents and spelling the audit named. Only the text a person reads is checked (string literals, template text and
// JSX text, never comments, identifiers or import paths), so code and data keys cannot trip it.

const SRC = new URL('../src/', import.meta.url).pathname

/** The student portal is already «tú» in its own i18n catalogue; fixtures and tests hold stored data, not UI copy. */
const EXCLUDED = [/^pages\/student\//, /^components\/student\//, /^i18n\/student\//, /^styles\//, /(^|\/)(__fixtures__|fixtures|__tests__)\//, /\.(test|spec)\.tsx?$/]

/**
 * Text that mirrors a document instead of speaking to the user. The retention letter preview must read exactly like the PDF the
 * backend prints (retention_letter_pdf.py, a document addressed to the university authority, which keeps its own spelling), so the
 * register and spelling rules do not apply to those sentences. Each entry names the file and the fragment of the mirrored text.
 */
const DOCUMENT_MIRRORS = [{ file: 'pages/RetentionLetterPage.tsx', fragment: 'contrato del Periodo' }]

/** Attributes whose value is a token or an address, not text. */
const NON_TEXT_ATTRIBUTES = new Set(['className', 'key', 'id', 'htmlFor', 'to', 'href', 'src', 'type', 'variant', 'size', 'name', 'value', 'role', 'path', 'tone', 'side', 'align', 'viewBox', 'd', 'fill', 'stroke'])

const word = (alternatives) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{N}_])`, 'giu')

// Voseo imperatives, taken from a grep of the staff sources. «Estás», «verás», «podrás» (future) and the like are plain tú and not listed.
const VOSEO_IMPERATIVES = [
  'abrí', 'activá', 'administrá', 'agregá', 'ajustá', 'aprobá', 'arrastrá', 'asigná', 'buscá', 'cambiá', 'cargá', 'cerrá', 'comprobá', 'completá',
  'configurá', 'confirmá', 'consultá', 'contactá', 'corregí', 'creá', 'dejá', 'definí', 'describí', 'descargá', 'editá', 'elegí', 'emití', 'escribí',
  'establecé', 'generá', 'hacé', 'importá', 'indicá', 'ingresá', 'intentá', 'liberá', 'marcá', 'mantené', 'modificá', 'organizá', 'partí', 'pedí',
  'presentá', 'presioná', 'probá', 'procesá', 'publicá', 'quitá', 'recibí', 'reducí', 'regenerá', 'registrá', 'repetí', 'revisá', 'seleccioná', 'soltá',
  'subí', 'tocá', 'usá', 'verificá', 'volvé',
]
// Voseo present tense («vos podés»): the -és/-ás/-ís forms that are not the tú future or an ordinary word.
const VOSEO_PRESENT = [
  'aplicás', 'cambiás', 'debés', 'dejás', 'descargás', 'emitís', 'generás', 'importás', 'marcás', 'movés', 'necesitás', 'necesités', 'podés', 'publicás',
  'querés', 'repetís', 'sabés', 'tenés', 'vos',
]
// «Usted» imperative with a pronoun attached («corríjalos», «revíselos»); it always carries a written accent.
const USTED_WITH_PRONOUN = /(?<![\p{L}\p{N}_])(?:corríja|revíse|inténte|úse|genére|cámbie|verifíque|regístre|elíja|seleccióne|actíve|elimíne|complé?te|confírme|descárgue|súba|ábra|suélte|guárde|vuélva)(?:lo|la|los|las|le|les)(?![\p{L}\p{N}_])/giu

const VOSEO_REGIONAL = ['acá']
// Voseo imperative with a pronoun attached («corregilo», «probalo»): the stem lost its accent.
const VOSEO_WITH_PRONOUN = /(?<![\p{L}\p{N}_])(?:abri|activa|agrega|ajusta|aproba|arrastra|asigna|busca|cambia|carga|cerra|completa|configura|confirma|consulta|corregi|crea|deja|descarga|edita|elegi|emiti|escribi|genera|importa|indica|ingresa|intenta|marca|modifica|proba|procesa|publica|quita|regenera|registra|revisa|selecciona|subi|toca|usa|verifica|volve|clasifica|finaliza|permiti|solta|guarda|observa|entrega|copia|firma|elimina|cancela|mira|pega|mueve|movel|dale|revisa|pasa)(?:lo|la|los|las|le|les)(?![\p{L}\p{N}_])/giu

/** Where an order to the reader can start: the beginning of a sentence or clause, or after «y», «o», «luego»…. */
const IMPERATIVE_POSITION = /(?:^|[.:;,!?¿¡«»"'(\-—–·\n>]\s*|(?<![\p{L}\p{N}_])(?:y|o|e|u|luego|después|primero|ahora|entonces|también|solo|no)\s+)$/iu

// «Usted» imperatives. Forms that are also a noun («ajuste», «cierre») or an English word in code are left out on purpose.
const USTED_IMPERATIVES = [
  'abra', 'adjunte', 'agregue', 'asegúrese', 'cambie', 'cargue', 'complete', 'confirme', 'consulte', 'contacte', 'corrija', 'cree', 'descargue', 'elija',
  'elimine', 'escoja', 'escriba', 'espere', 'genere', 'guarde', 'haga', 'importe', 'indique', 'ingrese', 'inténtelo', 'intente', 'marque', 'presione', 'publique',
  'pulse', 'quite', 'registre', 'regenere', 'revise', 'seleccione', 'suba', 'termine', 'tome', 'utilice', 'verifique', 'vuelva',
]
// Ambiguous forms: an imperative only when a determiner or preposition follows («Use el mismo Excel», «Active o registre»).
const USTED_BEFORE_ARTICLE = /(?<![\p{L}\p{N}_])(?:use|active|observe|compare|clone)\s+(?:el|la|los|las|un|una|unos|unas|este|esta|estos|estas|otro|otra|solo|o|y|su|sus|una?|con|en|para|de|al)(?![\p{L}\p{N}_])/giu
// «desea» addresses the reader as usted; «¿Seguro que quieres …?» is the tú form.
const USTED_PRONOUN = word('desea|desee|usted|ustedes')

const SPELLING = [
  // Capitalised, so a lower-case data key or URL parameter («practicas», «anio») never matches.
  { re: /(?<![\p{L}\p{N}_])(Practicas|Anio|Anios|Dia|Dias|Miercoles|Sabado|Periodos?|Telefono|Teoricas?|Basico|Academico|Numero|Codigo|Descripcion|Informacion|Operacion|Configuracion|Asignacion|Designacion|Rematricula|Matricula|Inscripcion|Facturacion|Notificacion|Observacion|Revision)(?![\p{L}\p{N}_])/gu, why: 'missing accent or ñ' },
  { re: /(?<![\p{L}\p{N}_])[A-ZÁÉÍÓÚÑ]{3,}(?:CION|SION|CIONES|SIONES)(?![\p{L}\p{N}_])/gu, why: 'capitals keep the accent («OBSERVACIÓN»)' },
  { re: /(?<![\p{L}\p{N}_])[Ee]specifica(?![\p{L}\p{N}_])/gu, why: '«Específica» is the adjective; the verb is «especifica» only mid-sentence', capitalOnly: true },
  { re: /(?<![\p{L}\p{N}_])[Aa]sistencia te[oó]ricas(?![\p{L}\p{N}_])/gu, why: '«Asistencia teórica» (singular)' },
  { re: /(?<![\p{L}\p{N}_])1 bloques(?![\p{L}\p{N}_])/gu, why: '«1 bloque» (agreement)' },
  // Whole phrases (a space in the text), so a lower-case data value or key is not a «word».
  { re: /(?<![\p{L}\p{N}_])(navegacion|boton|periodo|periodos|configuracion|descripcion|informacion|operacion|asignacion|designacion|rematricula|matricula|inscripcion|facturacion|notificacion|observacion|revision|ultimo|ultima|telefono|dia|dias|numero|codigo|pagina|titulo|academico)(?![\p{L}\p{N}_])/gu, why: 'missing accent', phraseOnly: true },
]

function sourceFiles(dir = SRC) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(path))
    else if (/\.tsx?$/.test(entry.name) && !EXCLUDED.some((pattern) => pattern.test(relative(SRC, path)))) out.push(path)
  }
  return out.sort()
}

/** The text a person can read in one file, with the line it is on. */
export function readableText(file) {
  return readableTextOf(readFileSync(file, 'utf8'), file)
}

export function readableTextOf(source, file) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found = []
  const add = (node, text) => {
    if (text.trim()) found.push({ line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, text })
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node) || ts.isLiteralTypeNode(node)) return
    if (ts.isJsxAttribute(node) && (NON_TEXT_ATTRIBUTES.has(node.name.getText(tree)) || node.name.getText(tree).startsWith('data-'))) return
    if (ts.isElementAccessExpression(node)) { visit(node.expression); return }
    // A value compared with a string is data («=== 'RETENCION'»), not text on screen.
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
      for (const side of [node.left, node.right]) if (!ts.isStringLiteral(side)) visit(side)
      return
    }
    if (ts.isCaseClause(node)) { node.statements.forEach(visit); return }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text)
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) add(node, node.text)
    else if (ts.isJsxText(node)) add(node, node.text)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

/** Every register or spelling problem in a piece of readable text. */
export function copyProblems(text) {
  const problems = []
  // A lower-case token with no space is a code value («complete», «complete-block-reason»), not a sentence.
  const codeToken = !/\s/.test(text.trim()) && /^[a-z]/.test(text.trim())
  const scan = (re, why, only, imperative) => {
    if (imperative && codeToken) return
    for (const match of text.matchAll(re)) {
      if (only && !only(match[0])) continue
      // «que suba», «se publique», «cuando el docente escriba» are the third-person subjunctive, not an order to the reader.
      if (imperative && !IMPERATIVE_POSITION.test(text.slice(0, match.index))) continue
      problems.push(`${match[0]} (${why})`)
    }
  }
  scan(word(VOSEO_IMPERATIVES.join('|')), 'voseo: use «tú»')
  scan(word(VOSEO_PRESENT.join('|')), 'voseo: use «tú»')
  scan(word(VOSEO_REGIONAL.join('|')), 'regional: «aquí»')
  scan(VOSEO_WITH_PRONOUN, 'voseo: use «tú»')
  scan(USTED_WITH_PRONOUN, '«usted»: use «tú»')
  scan(word(USTED_IMPERATIVES.join('|')), '«usted»: use «tú»', undefined, true)
  scan(USTED_BEFORE_ARTICLE, '«usted»: use «tú»', undefined, true)
  scan(USTED_PRONOUN, '«usted»: use «tú»')
  const multiword = /\s/.test(text.trim())
  for (const { re, why, capitalOnly, phraseOnly } of SPELLING) {
    if (phraseOnly && !multiword) continue
    scan(re, why, (hit) => !capitalOnly || /^[A-ZÁÉÍÓÚ]/.test(hit))
  }
  return problems
}

export function staffCopyHits() {
  const hits = []
  for (const file of sourceFiles()) {
    for (const { line, text } of readableText(file)) {
      if (DOCUMENT_MIRRORS.some((mirror) => mirror.file === relative(SRC, file) && text.includes(mirror.fragment))) continue
      for (const problem of copyProblems(text)) hits.push(`${relative(SRC, file)}:${line}: ${problem} in «${text.trim().replace(/\s+/g, ' ').slice(0, 90)}»`)
    }
  }
  return hits
}

test('S1 no staff screen uses voseo, «usted» imperatives or the misspellings the audit named', () => {
  const hits = staffCopyHits()
  assert.deepEqual(hits, [], `${hits.length} staff copy problem(s):\n${hits.join('\n')}`)
})

test('S1: «Observación» in practice attendance, and the retention preview matches the PDF', () => {
  const page = readFileSync(new URL('../src/pages/PracticeAttendancePage.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(page, /<TableHead>Observacion</)
  const word = /contrato del ([A-Za-zÁÉÍÓÚáéíóú]+)/
  const preview = readFileSync(new URL('../src/pages/RetentionLetterPage.tsx', import.meta.url), 'utf8').match(word)[1]
  const pdf = readFileSync(new URL('../../backend/app/services/retention_letter_pdf.py', import.meta.url), 'utf8').match(word)[1]
  assert.equal(preview, pdf)
})

test('S1 the mirrored document text of the retention preview is the only text outside the rules', () => {
  assert.deepEqual(DOCUMENT_MIRRORS.map((mirror) => mirror.file), ['pages/RetentionLetterPage.tsx'])
  for (const { file, fragment } of DOCUMENT_MIRRORS) {
    assert.ok(readableText(join(SRC, file)).some((piece) => piece.text.includes(fragment)), `${file} no longer contains «${fragment}»: drop the entry`)
  }
})

test('S1 the rules recognise each register and spelling case of the audit', () => {
  const flagged = (text) => copyProblems(text).length > 0
  for (const bad of ['Elegí el mes', 'Subí el archivo', 'Podés cambiarlo', 'Tenés que revisar', 'Querés seguir', 'Arrastrá y soltá', 'Presentá la carta', 'Importá el Excel',
    'Seleccione un docente', 'Complete los campos', 'Revise los datos', 'Ingrese el código', 'Suba el archivo', 'Elija una fecha', 'Verifique el CI', 'Intente nuevamente',
    'Use el mismo Excel', 'Confirme que desea cancelar', 'Practicas', 'Anio', 'Dia', 'OBSERVACION', 'Observacion', 'el periodo de pago', 'Miercoles', 'Asistencia teóricas', 'Se cargaron 1 bloques', 'Especifica',
    'Usá la navegacion', 'Corregilo a mano', 'Clasificala como troncal', 'Corríjalos en el planificador', 'el boton de abajo', 'el periodo activo']) {
    assert.ok(flagged(bad), `«${bad}» should be flagged`)
  }
  for (const good of ['Elige el mes', 'Sube el archivo', 'Puedes cambiarlo', 'Tienes que revisar', 'Arrastra y suelta', 'Presenta la carta', 'Prácticas', 'Año', 'Día', 'OBSERVACIÓN',
    'Miércoles', 'Observación', 'Observaciones', 'Asistencia teórica', '1 bloque', 'Específica', 'Estás aquí', 'Verás el resumen', 'La navegación y el botón del período', 'Cierre mensual', 'Ajuste administrativo',
    'Por qué está en uso', 'Potosí', 'Regenerará la vista previa', 'complete-block-reason', 'Aparecerán cuando un docente escriba', 'hasta que se publique la planilla', 'Para que suba el documento', 'Corrígelo y cámbialo; Úsalo si quieres']) {
    assert.ok(!flagged(good), `«${good}» should pass: ${copyProblems(good).join(', ')}`)
  }
})

test('S1 only readable text counts: comments, identifiers, keys, import paths and data attributes never trip it', () => {
  const sample = `// Elegí el mes
import x from './practicas/Dia'
const dia = 'dia'
const params = { anio: 'x', Seleccione: 1 } /* Seleccione */
export const view = <div className="Subí" data-label="Elegí">Elige el mes</div>
`
  const text = readableTextOf(sample, 'sample.tsx').map((piece) => piece.text)
  assert.deepEqual(text.filter((piece) => copyProblems(piece).length > 0), [])
  assert.ok(text.includes('Elige el mes'))
  assert.deepEqual(readableTextOf("const a = 'Elegí el mes'", 'sample.ts').flatMap((piece) => copyProblems(piece.text)).length, 1)
})

test('S1 the mirrored retention sentence is word for word the PDF sentence', () => {
  const squash = (text) => text.replace(/\s+/g, ' ').trim()
  const py = readFileSync(new URL('../../backend/app/services/retention_letter_pdf.py', import.meta.url), 'utf8')
  const pdf = squash([...py.match(/body_text = \(([\s\S]*?)\{periodo\}/)[1].matchAll(/f"([^"]*)/g)].map((m) => m[1]).join(''))
  const tsx = readFileSync(new URL('../src/pages/RetentionLetterPage.tsx', import.meta.url), 'utf8')
  const preview = squash(tsx.match(/<p className="mb-6 text-justify">([\s\S]*?)\{' '\}/)[1])
  assert.equal(preview, pdf)
})
