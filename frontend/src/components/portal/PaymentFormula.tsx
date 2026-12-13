import { Fragment } from 'react'

import { cn } from '@/lib/utils'
import { formatBs, type PaymentFormula as PaymentFormulaValues } from '@/lib/docentePortal'

type TermTone = 'plain' | 'negative' | 'adjustment' | 'result'

interface FormulaTerm {
  /** Operator written before the term: ×, =, − or +. */
  operator?: '×' | '=' | '−' | '+'
  value: string
  caption: string
  tone?: TermTone
}

const TERM_TONE: Record<TermTone, string> = {
  plain: 'bg-muted/40 text-foreground',
  negative: 'bg-destructive/10 text-destructive-foreground',
  adjustment: 'bg-warning/10 text-warning-foreground',
  result: 'bg-primary/10 text-foreground ring-1 ring-primary/30',
}

function FormulaRow({ terms, label }: { terms: FormulaTerm[]; label?: string }) {
  return (
    <div>
      {label && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>}
      <div className="flex flex-col gap-1.5 tabular-nums sm:flex-row sm:flex-wrap sm:items-stretch sm:gap-2">
        {terms.map((term) => (
          <Fragment key={`${term.operator ?? 'first'}-${term.caption}`}>
            {term.operator && (
              <span aria-hidden="true" className="hidden self-center text-lg font-semibold text-muted-foreground sm:block">
                {term.operator}
              </span>
            )}
            <div
              className={cn(
                'flex min-w-0 items-center justify-between gap-3 rounded-lg px-3 py-2 sm:flex-1 sm:basis-28 sm:flex-col sm:items-start sm:justify-start sm:gap-0.5 sm:py-2.5',
                TERM_TONE[term.tone ?? 'plain'],
              )}
            >
              <small className="min-w-0 text-xs text-muted-foreground sm:order-2">
                {term.operator && (
                  <span aria-hidden="true" className="mr-1.5 font-semibold sm:hidden">
                    {term.operator}
                  </span>
                )}
                {term.caption}
              </small>
              <b className="whitespace-nowrap text-base font-semibold sm:order-1 sm:text-lg">{term.value}</b>
            </div>
          </Fragment>
        ))}
      </div>
    </div>
  )
}

const KIND_LABEL = { regular: 'Teóricas', practice: 'Prácticas' } as const

function closingTerms(formula: PaymentFormulaValues, first: FormulaTerm): FormulaTerm[] {
  const terms: FormulaTerm[] = [first]
  if (formula.showRetention) {
    terms.push({
      operator: '−',
      value: formatBs(formula.retention),
      caption: formula.retentionPercent > 0 ? `RC-IVA, retención del ${formula.retentionPercent}%` : 'RC-IVA, retención',
      tone: 'negative',
    })
  }
  if (formula.showAdjustment) {
    terms.push({
      operator: formula.adjustment >= 0 ? '+' : '−',
      value: formatBs(Math.abs(formula.adjustment)),
      caption: 'Ajuste administrativo',
      tone: 'adjustment',
    })
  }
  terms.push({ operator: '=', value: formatBs(formula.net), caption: 'Líquido pagable: lo que recibes', tone: 'result' })
  return terms
}

/** hours × rate = gross − RC-IVA ± adjustment = net, one line per step; stacked as a receipt on phones. */
export function PaymentFormula({ formula, monthLabel }: { formula: PaymentFormulaValues; monthLabel: string }) {
  const [only] = formula.lines
  const rows =
    formula.lines.length === 1 && only
      ? [
          {
            terms: closingTerms(formula, { value: `${only.hours} h`, caption: 'Horas académicas dictadas' }).flatMap(
              (term, index): FormulaTerm[] =>
                index === 0
                  ? [
                      term,
                      { operator: '×', value: formatBs(only.rate), caption: 'Tarifa por hora académica' },
                      { operator: '=', value: formatBs(only.gross), caption: 'Bruto, antes de descuentos' },
                    ]
                  : [term],
            ),
          },
        ]
      : [
          ...formula.lines.map((line) => ({
            label: KIND_LABEL[line.kind],
            terms: [
              { value: `${line.hours} h`, caption: 'Horas académicas dictadas' },
              { operator: '×' as const, value: formatBs(line.rate), caption: 'Tarifa por hora académica' },
              { operator: '=' as const, value: formatBs(line.gross), caption: 'Bruto' },
            ],
          })),
          {
            label: 'Total del mes',
            terms: closingTerms(formula, { value: formatBs(formula.gross), caption: 'Bruto de teóricas y prácticas' }),
          },
        ]

  return (
    <div role="group" aria-label={`Cálculo del pago de ${monthLabel}`} data-testid="payment-formula" className="space-y-3">
      {rows.map((row, index) => (
        <FormulaRow key={index} terms={row.terms} label={'label' in row ? row.label : undefined} />
      ))}
    </div>
  )
}
