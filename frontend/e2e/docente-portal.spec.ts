import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { mockAuthenticatedDocente, type DocenteMockOptions } from './support/api'
import {
  PORTAL_NOW,
  novemberAttendance,
  octoberAttendance,
  paidInFullPracticeAttendance,
  unregisteredPracticeAttendance,
  octoberInvoice,
  octoberPractice,
  octoberRetention,
  octoberWithoutDetail,
  septemberRetention,
  unprocessedAttendance,
} from './support/docente-portal'
import { collidingMondaySchedule } from './support/fixtures'
import { FIRST_RENDER_MS } from './support/timing'

const BS_3043 = /Bs 3\.?043,20/

async function openPortal(page: Page, path: string, options: DocenteMockOptions = {}, requests: Parameters<typeof mockAuthenticatedDocente>[2] = []) {
  await page.clock.setFixedTime(PORTAL_NOW)
  const log = await mockAuthenticatedDocente(page, collidingMondaySchedule, requests, options)
  await page.goto(path)
  return log
}

async function hasHorizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
}

// ─── Inicio ──────────────────────────────────────────────────────────────────

test.describe('Inicio', () => {
  test('leads with the latest published payment, what to do and how it is calculated', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [octoberRetention, septemberRetention], unreadMessages: 1, unreadNotifications: 3 })

    await expect(page.getByRole('heading', { level: 1, name: 'Inicio' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hola, E2E' })).toBeVisible()

    const hero = page.getByRole('region', { name: 'Tu pago del mes' })
    await expect(hero.getByText('Tu pago de octubre 2026')).toBeVisible()
    await expect(hero.getByText('Publicada el 3/Nov')).toBeVisible()
    await expect(hero.getByTestId('payment-amount')).toHaveText(BS_3043)
    await expect(hero.getByText(/Bs 120,00 más que en septiembre/)).toBeVisible()

    await expect(hero.getByRole('heading', { name: 'Qué debes hacer' })).toBeVisible()
    await expect(hero.getByText('No emites factura')).toBeVisible()
    await expect(hero.getByRole('link', { name: 'Generar carta de retención' })).toHaveAttribute('href', '/portal/retention-letter')

    await expect(hero.getByRole('heading', { name: 'Cómo se calcula' })).toBeVisible()
    const formula = hero.getByRole('group', { name: 'Cálculo del pago de octubre 2026' })
    await expect(formula).toContainText('56 h')
    await expect(formula).toContainText(/Bs 60,00/)
    await expect(formula).toContainText(/Bs 3\.?360,00/)
    await expect(formula).toContainText(/Bs 436,80/)
    await expect(formula).toContainText(/Bs 120,00/)
    await expect(formula).toContainText(BS_3043)

    await expect(page.getByText('Noviembre: corte abierto hasta el 20/Nov')).toBeVisible()

    const pending = page.getByRole('region', { name: 'Pendientes' })
    await expect(pending.getByText('Firmar la carta de retención de octubre en rectorado')).toBeVisible()
    await expect(pending.getByText('Responder el mensaje sin leer')).toBeVisible()
    const spaces = page.getByRole('region', { name: 'Tus espacios' })
    await expect(spaces.getByRole('link', { name: /Mi dictado/ })).toContainText('Lunes 08:00')
    await expect(spaces.getByRole('link', { name: /Exámenes/ })).toHaveAttribute('href', '/portal/examenes')
    await expect(spaces.getByRole('link', { name: /Comunicación/ })).toContainText('1 mensaje nuevo')
  })

  test('"Ver detalle de la planilla" opens the payroll page', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [octoberRetention, septemberRetention] })
    await page.getByRole('link', { name: 'Ver detalle de la planilla' }).click()
    await expect(page).toHaveURL('/portal/planilla')
    await expect(page.getByRole('heading', { name: 'Planilla de octubre 2026' })).toBeVisible()
  })

  test('shows both types and combines them when the month has theory and practice', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [octoberPractice, octoberRetention, septemberRetention] })
    const hero = page.getByRole('region', { name: 'Tu pago del mes' })
    await expect(hero.getByTestId('payment-amount')).toHaveText(/Bs 3\.?543,20/)
    const formula = hero.getByRole('group', { name: 'Cálculo del pago de octubre 2026' })
    await expect(formula).toContainText('Teóricas')
    await expect(formula).toContainText('Prácticas')
  })

  test('a teacher without retention is told to invoice', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [octoberInvoice], hasRetention: false })
    const hero = page.getByRole('region', { name: 'Tu pago del mes' })
    await expect(hero.getByText('Emites factura')).toBeVisible()
    await expect(hero.getByText(/emite tu factura de octubre/i)).toBeVisible()
    await expect(hero.getByRole('link', { name: 'Generar carta de retención' })).toHaveCount(0)
  })

  test('explains when nothing has been published yet', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [] })
    const hero = page.getByRole('region', { name: 'Tu pago del mes' })
    await expect(hero.getByText('Monto por publicar')).toBeVisible()
    await expect(hero.getByText('Sin publicar')).toBeVisible()
    await expect(hero.getByText(/Te avisamos por notificación/)).toBeVisible()
    await expect(hero.getByText('Noviembre: corte abierto hasta el 20/Nov')).toBeVisible()
  })

  test('a published month without detail says so and offers the hours summary', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistory: [octoberWithoutDetail] })
    const hero = page.getByRole('region', { name: 'Tu pago del mes' })
    await expect(hero.getByText('Monto no disponible por ahora')).toBeVisible()
    await expect(hero.getByText('Facturación publicada sin detalle disponible')).toBeVisible()
    await expect(hero.getByRole('link', { name: 'Pedir resumen de horas' })).toHaveAttribute('href', '/portal/requests')
  })

  test('a failed payment request can be retried', async ({ page }) => {
    await openPortal(page, '/portal', { billingHistoryStatus: 500 })
    await expect(page.getByText('No pudimos cargar tu pago')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  })

  test('answered requests show up as pending', async ({ page }) => {
    await openPortal(
      page,
      '/portal',
      { billingHistory: [octoberInvoice], hasRetention: false },
      [
        {
          id: 1,
          teacher_ci: '12345678',
          month: 10,
          year: 2026,
          request_type: 'hours_summary',
          status: 'approved',
          admin_response: 'Listo',
          responded_at: '2026-11-11T09:00:00',
          created_at: '2026-11-10T09:00:00',
        },
      ],
    )
    await expect(page.getByRole('region', { name: 'Pendientes' }).getByText('Leer la respuesta a tu solicitud')).toBeVisible()
  })
})

// ─── Planilla del mes ────────────────────────────────────────────────────────

test.describe('Planilla del mes', () => {
  const history = [octoberPractice, octoberRetention, septemberRetention]

  test('shows the month, the formula, the timeline and the per-subject detail', async ({ page }, testInfo) => {
    await openPortal(page, '/portal/planilla', { billingHistory: history })

    await expect(page.getByRole('heading', { level: 1, name: 'Planilla del mes' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Planilla de octubre 2026' })).toBeVisible()
    await expect(page.getByText('Corte del 21/Sep al 20/Oct · publicada el 3/Nov · Teóricas y prácticas')).toBeVisible()

    await expect(page.getByRole('group', { name: 'Cálculo del pago de octubre 2026' })).toContainText(/Bs 3\.?543,20/)
    const timeline = page.getByRole('list', { name: 'Estado de la planilla' })
    await expect(timeline).toContainText('Corte cerrado · 20/Oct')
    await expect(timeline).toContainText('Publicada · 3/Nov')
    await expect(timeline).toContainText('Falta firmar la carta de retención en rectorado')

    await expect(page.getByRole('link', { name: 'Generar carta de retención' }).first()).toHaveAttribute('href', '/portal/retention-letter')
    await expect(page.getByText('Líquido pagable — no emite factura')).toBeVisible()

    await expect(page.getByRole('region', { name: 'Días sin clases del corte' })).toBeVisible()
    await expect(page.getByText('Jornada institucional')).toBeVisible()
    await expect(page.getByText('¿Algo no cuadra?')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ir a Solicitudes' })).toHaveAttribute('href', '/portal/requests')
    await expect(page.getByRole('img', { name: /Neto por mes: Sep .*Oct / })).toBeVisible()
    await expect(page.getByText('Pago ajustado por administración')).toBeVisible()

    if (testInfo.project.name === 'desktop-chromium') {
      const table = page.getByRole('table', { name: 'Detalle del mes por materia y grupo' })
      await expect(table.getByRole('row', { name: /Anatomía Humana I/ })).toBeVisible()
      await expect(table.getByRole('row', { name: /Anatomía Práctica/ })).toContainText('Práctica')
      await expect(table.getByRole('row', { name: /TOTAL/ })).toContainText('66h')
      await page.getByRole('button', { name: 'Prácticas' }).click()
      await expect(table.getByRole('row', { name: /Anatomía Humana I/ })).toHaveCount(0)
      await expect(table.getByRole('row', { name: /TOTAL/ })).toContainText('10h')
    } else {
      await expect(page.getByTestId('designation-mobile-list')).toBeVisible()
      await expect(page.getByTestId('billing-mobile-totals')).toContainText('66h')
      await expect(page.getByRole('table')).toHaveCount(0)
    }
  })

  test('the month selector switches to another published month', async ({ page }) => {
    await openPortal(page, '/portal/planilla', { billingHistory: history })
    await page.getByRole('combobox', { name: 'Mes de la planilla' }).click()
    await page.getByRole('option', { name: 'Septiembre 2026' }).click()
    await expect(page.getByRole('heading', { name: 'Planilla de septiembre 2026' })).toBeVisible()
    await expect(page.getByText('Corte del 21/Ago al 20/Sep · publicada el 3/Oct · Teóricas')).toBeVisible()
    await expect(page).toHaveURL(/mes=2026-9/)
    // An older month is history: its timeline does not ask for the letter or the invoice again.
    const timeline = page.getByRole('list', { name: 'Estado de la planilla' })
    await expect(timeline).toContainText('Publicada · 3/Oct')
    await expect(timeline).not.toContainText('Falta firmar la carta')
    await expect(timeline).not.toContainText('Emite tu factura')
  })

  test('says so when nothing has been published', async ({ page }) => {
    await openPortal(page, '/portal/planilla', { billingHistory: [] })
    await expect(page.getByText('Facturación aún no publicada')).toBeVisible()
    await expect(page.getByText('Noviembre: corte abierto hasta el 20/Nov')).toBeVisible()
  })

  test('a month without detail shows the notice instead of amounts', async ({ page }) => {
    await openPortal(page, '/portal/planilla', { billingHistory: [octoberWithoutDetail] })
    await expect(page.getByText('Facturación publicada sin detalle disponible')).toBeVisible()
    await expect(page.getByRole('group', { name: /Cálculo del pago/ })).toHaveCount(0)
  })

  test('a failed request offers a retry', async ({ page }) => {
    await openPortal(page, '/portal/planilla', { billingHistoryStatus: 500 })
    await expect(page.getByText('No hay información de facturación disponible')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  })
})

// ─── Mi asistencia ───────────────────────────────────────────────────────────

test.describe('Mi asistencia', () => {
  const attendance = { '2026-11': novemberAttendance, '2026-10': octoberAttendance }

  test('labels the open month as provisional and lists theory and practice', async ({ page }, testInfo) => {
    const log = await openPortal(page, '/portal/asistencia', { attendance })

    await expect(page.getByRole('heading', { level: 1, name: 'Mi asistencia' })).toBeVisible()
    await expect(page.getByText('Provisional: puede cambiar hasta que se publique la planilla')).toBeVisible()
    await expect(page.getByText('Corte del 21/Oct al 20/Nov')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Mes de la asistencia' })).toContainText('Noviembre 2026 (provisional)')

    await expect(page.getByRole('heading', { name: 'Clases teóricas' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Clases prácticas' })).toBeVisible()
    const theory = page.getByRole('region', { name: 'Clases teóricas' })
    await expect(theory.getByText('1 (12 min)')).toBeVisible()
    await expect(theory.getByText('Asistió').filter({ visible: true }).first()).toBeVisible()
    await expect(theory.getByText('Atraso de 12 min').filter({ visible: true }).first()).toBeVisible()
    await expect(theory.getByText('Falta', { exact: true }).filter({ visible: true }).first()).toBeVisible()
    const practice = page.getByRole('region', { name: 'Clases prácticas' })
    await expect(practice.getByText('Anatomía Práctica').filter({ visible: true }).first()).toBeVisible()
    await expect(practice.getByText('Asistió').filter({ visible: true }).first()).toBeVisible()
    await expect(practice.getByText('Justificada').filter({ visible: true }).first()).toBeVisible()
    await expect(practice.getByText('Justificadas')).toBeVisible()
    await expect(page.getByText('Provisional', { exact: true })).toHaveCount(2)
    await expect(page.getByRole('link', { name: 'Solicitudes' }).last()).toHaveAttribute('href', '/portal/requests')

    if (testInfo.project.name === 'mobile-chromium') {
      await expect(page.getByTestId('attendance-theory-cards')).toBeVisible()
      await expect(page.getByRole('table')).toHaveCount(0)
    } else {
      await expect(page.getByRole('table', { name: /teóricas del corte/ })).toBeVisible()
    }
    // First load asks for the latest month; the page never sends a teacher parameter.
    expect(log.attendanceQueries[0]).toBe('')
  })

  test('another month drops the provisional label', async ({ page }) => {
    const log = await openPortal(page, '/portal/asistencia', { attendance })
    await page.getByRole('combobox', { name: 'Mes de la asistencia' }).click()
    await page.getByRole('option', { name: 'Octubre 2026' }).click()

    await expect(page.getByRole('combobox', { name: 'Mes de la asistencia' })).toContainText('Octubre 2026')
    await expect(page.getByText('Provisional: puede cambiar hasta que se publique la planilla')).toHaveCount(0)
    await expect(page.getByText('Corte del 21/Sep al 20/Oct')).toBeVisible()
    expect(log.attendanceQueries).toContain('month=10&year=2026')
    // The teacher has no practice classes this month: the section is simply not there.
    await expect(page.getByRole('region', { name: 'Clases teóricas' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Clases prácticas' })).toHaveCount(0)
    await expect(page.getByText('Sin datos todavía')).toHaveCount(0)
    await expect(page.getByText('Sin clases en este corte')).toHaveCount(0)
  })

  test('a month with nothing registered shows one clear message and no sections', async ({ page }) => {
    await openPortal(page, '/portal/asistencia', { attendance: { '2026-11': unprocessedAttendance } })
    await expect(page.getByText('Todavía no hay asistencia registrada para este mes')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Clases teóricas' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Clases prácticas' })).toHaveCount(0)
    await expect(page.getByText('Provisional: puede cambiar hasta que se publique la planilla')).toHaveCount(0)
    await expect(page.getByText('Sin datos todavía')).toHaveCount(0)
  })

  test('hides the theory section when the teacher has no theory records', async ({ page }) => {
    await openPortal(page, '/portal/asistencia', {
      attendance: { '2026-11': { ...novemberAttendance, theory: { ...unprocessedAttendance.theory } } },
    })
    await expect(page.getByRole('heading', { name: 'Clases teóricas' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Clases prácticas' })).toBeVisible()
    await expect(page.getByText('Todavía no hay asistencia registrada para este mes')).toHaveCount(0)
  })

  test('practice rows nobody marked read «Sin registrar», never as a fault', async ({ page }) => {
    await openPortal(page, '/portal/asistencia', { attendance: { '2026-11': unregisteredPracticeAttendance } })
    const practice = page.getByRole('region', { name: 'Clases prácticas' })
    await expect(practice.getByText('Sin registrar', { exact: true }).filter({ visible: true }).first()).toBeVisible()
    await expect(practice.getByText('Falta', { exact: true })).toHaveCount(0)
    await expect(practice.getByText('Horas según lo registrado')).toBeVisible()
    await expect(practice.getByText(/no cuenta como falta/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Clases teóricas' })).toHaveCount(0)
  })

  test('a month paid without attendance discount says so and shows the paid hours', async ({ page }) => {
    await openPortal(page, '/portal/asistencia', { attendance: { '2026-11': paidInFullPracticeAttendance } })
    const practice = page.getByRole('region', { name: 'Clases prácticas' })
    await expect(practice.getByText('Este mes se pagó completo, sin descontar asistencia')).toBeVisible()
    await expect(practice.getByText('59 h')).toBeVisible()
    await expect(practice.getByText('Horas pagadas', { exact: true })).toBeVisible()
    await expect(practice.getByText('Sin registrar', { exact: true }).filter({ visible: true }).first()).toBeVisible()
    await expect(practice.getByText('Falta', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Provisional', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Provisional: puede cambiar hasta que se publique la planilla')).toHaveCount(0)
  })

  test('a failed request offers a retry', async ({ page }) => {
    await openPortal(page, '/portal/asistencia', { attendanceStatus: 500 })
    await expect(page.getByText('No pudimos cargar tu asistencia')).toBeVisible({ timeout: FIRST_RENDER_MS })
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  })
})

// ─── Exámenes ────────────────────────────────────────────────────────────────

test.describe('Exámenes', () => {
  test('does not open the exam system until the teacher presses the button', async ({ page }) => {
    const log = await openPortal(page, '/portal/examenes')

    await expect(page.getByRole('heading', { level: 1, name: 'Exámenes' })).toBeVisible()
    await expect(page.getByText('Listo para abrir')).toBeVisible()
    await expect(page.getByText('Se abre con tu sesión de UPDS Cobija: no necesitas otra contraseña.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Qué puedes hacer ahí' })).toBeVisible()
    await page.waitForTimeout(300)
    expect(log.handoffCalls).toBe(0)
    await expect(page).toHaveURL('/portal/examenes')

    await page.getByRole('button', { name: 'Abrir sistema de exámenes' }).click()
    await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
    expect(log.handoffCalls).toBe(1)
  })

  test('not configured (503) explains it and keeps the button disabled', async ({ page }) => {
    const log = await openPortal(page, '/portal/examenes', { examsHandoff: { status: 503, body: { detail: 'No configurado' } } })
    await page.getByRole('button', { name: 'Abrir sistema de exámenes' }).click()

    await expect(page.getByText('Acceso todavía no disponible')).toBeVisible()
    await expect(page.getByText('No configurado', { exact: true })).toBeVisible()
    await expect(page.getByText('El acceso al sistema de exámenes todavía no está configurado. Avisa al administrador de UPDS Cobija.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Escribir un mensaje' })).toHaveAttribute('href', '/portal/chat')
    const button = page.getByRole('button', { name: 'Abrir sistema de exámenes' })
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    await button.click({ force: true })
    await page.waitForTimeout(200)
    expect(log.handoffCalls).toBe(1)
  })

  test('a failure can be retried', async ({ page }) => {
    const log = await openPortal(page, '/portal/examenes', { examsHandoff: { status: 500 } })
    await page.getByRole('button', { name: 'Abrir sistema de exámenes' }).click()

    await expect(page.getByText('No se abrió el sistema de exámenes')).toBeVisible()
    await expect(page.getByText('No se pudo abrir', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute('href', '/portal')
    await page.getByRole('button', { name: 'Intentar de nuevo' }).click()
    await expect.poll(() => log.handoffCalls).toBe(2)
  })

  test('the standalone /examenes route still asks for one ticket on load, for old links', async ({ page }) => {
    await page.clock.setFixedTime(PORTAL_NOW)
    const log = await mockAuthenticatedDocente(page, collidingMondaySchedule, [], {})
    // The ticket is answered only once the page has been seen saying where it is going.
    let answer = () => {}
    const seen = new Promise<void>((resolve) => { answer = resolve })
    await page.route('**/api/integrations/exams/handoff', async (route) => {
      await seen
      await route.fallback()
    })
    // Not waiting for `load`: the whole handoff can finish before it fires.
    await page.goto('/examenes', { waitUntil: 'commit' })
    await expect(page.getByText('Te estamos llevando al sistema de exámenes…')).toBeVisible()
    answer()
    await expect.poll(() => log.handoffCalls).toBe(1)
  })
})

// ─── Old links and layout ────────────────────────────────────────────────────

test('/portal is the new Inicio and the payroll answers at /portal/planilla', async ({ page }) => {
  await openPortal(page, '/portal', { billingHistory: [octoberRetention, septemberRetention] })
  await expect(page.getByRole('region', { name: 'Tu pago del mes' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Planilla de octubre 2026' })).toHaveCount(0)
  await page.goto('/portal/planilla')
  await expect(page.getByRole('heading', { name: 'Planilla de octubre 2026' })).toBeVisible()
})

test.describe('narrow screens', () => {
  for (const width of [320, 390]) {
    test(`no horizontal overflow at ${width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'mobile-chromium', 'Narrow layout')
      await page.setViewportSize({ width, height: 780 })
      await page.clock.setFixedTime(PORTAL_NOW)
      await mockAuthenticatedDocente(page, collidingMondaySchedule, [], {
        billingHistory: [octoberPractice, octoberRetention, septemberRetention],
        attendance: { '2026-11': novemberAttendance, '2026-10': octoberAttendance },
        unreadMessages: 2,
        unreadNotifications: 3,
      })
      for (const [path, ready] of [
        ['/portal', 'Qué debes hacer'],
        ['/portal/planilla', 'Detalle por materia'],
        ['/portal/asistencia', 'Clases prácticas'],
        ['/portal/examenes', 'Qué pasa al abrirlo'],
      ] as const) {
        await page.goto(path)
        await expect(page.getByRole('heading', { name: ready })).toBeVisible()
        expect(await hasHorizontalOverflow(page), `${path} overflows at ${width}px`).toBe(false)
      }
    })
  }
})
