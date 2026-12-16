import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The theory planilla screen is src/pages/PlanillaPage.tsx plus the pieces it renders and the hooks it owns state
// through (src/components/planilla/*). The source checks read them as one text: what they pin is the screen, not which
// file a control lives in.
export function readPlanillaSource(root) {
  const dir = resolve(root, 'src/components/planilla')
  const files = ['src/pages/PlanillaPage.tsx', ...readdirSync(dir).sort().map((name) => `src/components/planilla/${name}`)]
  return files.map((file) => readFileSync(resolve(root, file), 'utf8')).join('\n')
}
