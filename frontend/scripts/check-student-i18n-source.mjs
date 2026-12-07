// Helper of the student source checks: the sources keep dictionary keys (t('home.history')), the checks pin the Spanish
// text. `expandMessages` swaps each key of a source for its Spanish text so the existing text assertions still read naturally.
import { es } from '../src/i18n/student/es.ts'

const quote = (text) => `'${text.replaceAll("'", "\\'")}'`

export function expandMessages(source) {
  return source
    // attr={t('key')} is the attribute string.
    .replace(/(\s[\w-]+)=\{t\('([\w.]+)'\)\}/g, (whole, attr, key) => (key in es ? `${attr}="${es[key]}"` : whole))
    // {t('key')} between tags is plain JSX text.
    .replace(/\{t\('([\w.]+)'\)\}/g, (whole, key) => (key in es ? es[key] : whole))
    // t('key', { params }) keeps its params as a trailing comment so assertions on the values still see them.
    .replace(/\bt\('([\w.]+)', (\{[^}]*\})\)/g, (whole, key, params) => (key in es ? `${quote(es[key])}/*${params}*/` : whole))
    // t('key') elsewhere, and bare 'key' literals (label: 'nav.home').
    .replace(/\bt\('([\w.]+)'\)/g, (whole, key) => (key in es ? quote(es[key]) : whole))
    .replace(/'([a-z][\w]*\.[\w.]+)'/g, (whole, key) => (key in es ? quote(es[key]) : whole))
}

export const readExpanded = (readFile) => (path) => expandMessages(readFile(path))
