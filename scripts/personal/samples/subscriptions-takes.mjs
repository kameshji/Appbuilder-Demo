/**
 * The Daily Rounds tutorial takes, recorded by record.mjs from a test copy where build.mjs first made every table but
 * Pauses (`--only tables --skip Pauses`); s03 makes Pauses on screen, then `build.mjs subscriptions` adds the rest.
 * Each take: prep (off camera) and run (on camera). r.mark(name) is where the voice-over line `name` starts.
 * DEVELOPER TOOL.
 */
const EDITOR = '[data-testid=column-editor]'
const selectAll = async (page) => { await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control') }

/** the voice-over, line by line: [take, mark, text]; the intro, plan and outro are cards, not takes */
export const VO = [
  ['s01-intro', 'i1', "This is Daily Rounds, an app for a milk and newspaper delivery business, built in PA Studio. Here's how it's made."],
  ['s02-plan', 'n1', 'The plan. Customers sit on delivery routes and subscribe to products. A pause stops a subscription for a while. Every morning makes one delivery row per drop, and the month\'s bill is the sum of what was actually delivered.'],
  ['s03-tables', 't1', "Seven of the eight tables are in. Let's make Pauses by hand."],
  ['s03-tables', 't2', 'New table, called Pauses, with a first column for the reason.'],
  ['s03-tables', 't3', 'A lookup to Subscriptions says which subscription is paused.'],
  ['s03-tables', 't4', 'And a date column for the day the pause starts. The end date and the customer go in the same way.'],
  ['s04-data', 'd1', 'The sample data is made up: thirty households on three routes.'],
  ['s04-data', 'd2', 'And every delivery since the first of November, about two thousand rows.'],
  ['s05-model', 'm1', 'In the data model, you can see how deliveries tie customers, products and routes together.'],
  ['s06-studio', 'a1', 'The app is a canvas app, drawn from UI components in the Studio: a rail, stat cards and a route sheet.'],
  ['s06-studio', 'a2', 'Select the route sheet, and its formula shows in the formula bar.'],
  ['s06-studio', 'a3', 'Add one more condition, delivered equals false, and the sheet shows only the drops still to go.'],
  ['s06-studio', 'a4', 'Every screen is built the same way. Here are the others.'],
  ['s07-run', 'p1', "Here it is running. Today shows the morning's numbers and the route sheet, in stop order."],
  ['s07-run', 'p2', 'Pick a route, and tick off each drop as it is delivered.'],
  ['s07-run', 'p3', 'Customers can be searched by name. Each one shows what they take, and any pauses.'],
  ['s07-run', 'p4', 'Going away for a week? Pause the subscription, with a start and an end date.'],
  ['s07-run', 'p5', 'Products shows the price of each, and how many households take it.'],
  ['s07-run', 'p6', "Billing has last month's bills. Record a payment, and the balance updates at once."],
  ['s07-run', 'p7', 'And Routes shows each rider\'s round, stop by stop.'],
  ['s08-flows', 'f1', 'Four automations run the business. At half past four every morning, this one makes the day\'s deliveries, skipping anyone on a pause.'],
  ['s08-flows', 'f2', 'A test run shows each step, without changing any data.'],
  ['s09-dash', 'h1', 'And a dashboard sums up the month.'],
  ['s10-outro', 'o1', "That's Daily Rounds. Eight tables, five screens, four automations and a dashboard, all in PA Studio."],
]

export const TAKES = {
  's03-tables': {
    async prep({ must, go }) {
      const w = await must('GET', '/workspace')
      const t = (w.tables ?? []).find((x) => x.name === 'Pauses')
      if (t) await must('DELETE', `/tables/${t.id}`)
      await go('#tables')
    },
    async run({ r, page, choose, sleep }) {
      r.mark('t1')
      await r.hold(1500)
      await r.to('[data-testid=nav-tables]')
      await r.hold(2500)
      await r.clickText('New table')
      r.mark('t2')
      await r.hold(600)
      await r.click('[data-testid=new-table-name]')
      await r.type('Pauses', 90)
      await r.click('[role=dialog] input[placeholder="Column name"]')
      await selectAll(page)
      await r.type('Reason', 90)
      await r.hold(700)
      await r.click('[data-testid=new-table-create]')
      await sleep(2500)
      await r.click('[data-testid=tab-columns]')
      await r.hold(1000)
      r.mark('t3')
      await r.click('[data-testid=add-column-button]')
      await r.click('[data-testid=col-display-name]')
      await r.type('Subscription', 90)
      await choose(`${EDITOR} button[role=combobox]`, 'Lookup (link to table)')
      await choose('[data-testid=lookup-table]', 'Subscriptions')
      await r.hold(900)
      await r.click('[data-testid=col-save]')
      await r.hold(1500)
      r.mark('t4')
      await r.click('[data-testid=add-column-button]')
      await r.click('[data-testid=col-display-name]')
      await r.type('From date', 90)
      await choose(`${EDITOR} button[role=combobox]`, 'Date')
      await r.hold(900)
      await r.click('[data-testid=col-save]')
      await r.hold(1500)
      await r.to([700, 560])
      await r.hold(4000)
    },
  },
  's04-data': {
    async prep({ go }) { await go('#tables') },
    async run({ r, page }) {
      r.mark('d1')
      await r.hold(800)
      await r.clickText('Customers', null, true)
      await r.hold(2500)
      await r.to([760, 520])
      await page.mouse.wheel({ deltaY: 240 }); await r.hold(1200)
      await page.mouse.wheel({ deltaY: -240 }); await r.hold(1000)
      await r.click('[data-testid=nav-tables]')
      await r.hold(1200)
      r.mark('d2')
      await r.clickText('Deliveries', null, true)
      await r.hold(5500)
    },
  },
  's05-model': {
    async prep({ go }) { await go('#datamodel', 5000) },
    async run({ r, page }) {
      r.mark('m1')
      await r.hold(1200)
      await r.to([640, 360])
      for (let i = 0; i < 3; i++) { await page.keyboard.down('Control'); await page.mouse.wheel({ deltaY: -120 }); await page.keyboard.up('Control'); await r.hold(350) }
      await r.hold(1500)
      await r.to([520, 600])
      await r.hold(5000)
    },
  },
  's06-studio': {
    async prep({ go, build, ids }) { build('app'); await go(`#studio-${ids().app}`, 7000) },
    async run({ r, page }) {
      r.mark('a1')
      await r.hold(2000)
      for (const p of [[420, 470], [560, 300], [760, 560]]) { await r.to(p); await r.hold(1200) }
      const title = await page.evaluateHandle(() => [...document.querySelectorAll('[data-testid=screen-frame] *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Route sheet'))
      const b = await title.asElement().boundingBox()
      r.mark('a2')
      await r.click([b.x + 60, b.y + 70])
      await r.hold(1200)
      await r.to('[data-testid=formula-input]', -200)
      await r.hold(3000)
      r.mark('a3')
      await r.click('[data-testid=formula-input]')
      await selectAll(page)
      await r.type('Sort(Filter(Deliveries, Date = Today(), Route = Coalesce(varRoute.id, "-"), Delivered = false), StopNo, SortOrder.Ascending)', 35)
      await r.key('Enter')
      await r.to([b.x + 160, b.y + 150])
      await r.hold(4500)
      r.mark('a4')
      for (const s of ['CustomersScreen', 'ProductsScreen', 'BillingScreen']) { await r.clickText(s); await r.hold(2200) }
    },
  },
  's07-run': {
    async prep({ go, build, ids }) { build('app,data', '--reset'); await go(`#run-${ids().app}`, 7000) },
    async run({ r, page, sleep }) {
      r.mark('p1')
      await r.hold(1500)
      await r.to([420, 150]); await r.hold(1200)
      await r.to([800, 500]); await r.hold(3000)
      r.mark('p2')
      await r.clickText('R2 Old town', null, true)
      await r.hold(2000)
      for (let i = 0; i < 2; i++) {
        const b = (await page.$$('button')).filter(Boolean)
        const tick = (await Promise.all(b.map(async (h) => [h, await h.evaluate((e) => !!e.offsetParent && e.textContent.trim() === 'Mark delivered')]))).find(([, ok]) => ok)
        if (tick) { await r.click(tick[0]); await r.hold(1800) }
      }
      r.mark('p3')
      await r.clickText('Customers', null, true)
      await r.hold(1800)
      await r.click('input[placeholder="Search by name"]')
      await r.type('Re', 160)
      await r.hold(1500)
      await r.clickText('Rekha Sinha', null, true)
      await r.hold(2500)
      r.mark('p4')
      await r.clickText('Pause…', null, true)
      await r.hold(1200)
      await r.click('input[placeholder="e.g. Holiday"]')
      await r.type('Family trip', 80)
      await r.hold(600)
      await r.clickText('Save pause')
      await r.hold(3000)
      r.mark('p5')
      await r.clickText('Products', null, true)
      await r.hold(2000)
      await r.to([1200, 500]); await r.hold(3500)
      r.mark('p6')
      await r.clickText('Billing', null, true)
      await r.hold(2500)
      const b = (await page.$$('button'))
      const pay = (await Promise.all(b.map(async (h) => [h, await h.evaluate((e) => !!e.offsetParent && e.textContent.trim() === 'Record payment')]))).find(([, ok]) => ok)
      await r.click(pay[0])
      await r.hold(1500)
      await r.clickText('Save payment')
      await r.hold(3500)
      r.mark('p7')
      await r.clickText('Routes', null, true)
      await r.hold(2000)
      await r.clickText('R3 Hill road', null, true)
      await r.hold(4000)
      await sleep(10)
    },
  },
  's08-flows': {
    async prep({ go }) { await go('#flows') },
    async run({ r }) {
      r.mark('f1')
      await r.hold(1200)
      await r.clickText('Morning deliveries', null, true)
      await r.hold(2500)
      await r.to([650, 470]); await r.hold(1500)
      await r.to([650, 740]); await r.hold(2500)
      r.mark('f2')
      await r.click('[data-testid=designer-test]')
      await r.hold(1200)
      await r.click('[data-testid=test-start]')
      await r.hold(3500)
      await r.to([700, 590]); await r.hold(3500)
    },
  },
  's09-dash': {
    async prep({ go, ids }) { await go(`#u-dashboards?d=${ids().dashboard}`, 5000) },
    async run({ r }) {
      r.mark('h1')
      await r.hold(1000)
      for (const p of [[420, 320], [1200, 560], [600, 650], [1220, 820]]) { await r.to(p); await r.hold(1100) }
    },
  },
}
