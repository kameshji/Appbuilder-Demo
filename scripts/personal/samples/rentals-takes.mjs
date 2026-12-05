/**
 * The Rentals tutorial takes, recorded by record.mjs from a test copy where build.mjs first made every table but
 * Repairs (`--only tables --skip Repairs`); s03 makes Repairs on screen, then `build.mjs rentals` adds the rest.
 * Each take: prep (off camera) and run (on camera). r.mark(name) is where the voice-over line `name` starts.
 * DEVELOPER TOOL.
 */
const EDITOR = '[data-testid=column-editor]'
const selectAll = async (page) => { await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control') }

/** the voice-over, line by line: [take, mark, text]; the intro, plan and outro are cards, not takes */
export const VO = [
  ['s01-intro', 'i1', "This is Rentals, a rental properties manager built in PA Studio, starting from an empty workspace. Let's see how it's made, step by step."],
  ['s02-plan', 'n1', 'Start with a plan. Six tables. A property has units. A lease joins a tenant to a unit for a while. Rent hangs off the lease, one row each month. And repairs belong to a unit.'],
  ['s03-tables', 't1', "Five of the six tables are in already. Let's make the last one, Repairs, by hand."],
  ['s03-tables', 't2', 'New table. Give it a name, and a first column for the issue.'],
  ['s03-tables', 't3', 'Now a lookup to Units, so every repair belongs to a unit.'],
  ['s03-tables', 't4', 'And a choice column for priority: low, normal or urgent.'],
  ['s03-tables', 't5', 'The other columns, like cost and status, go in the same way.'],
  ['s04-data', 'd1', 'Each table holds sample data, all made up. Twenty-three units across five buildings.'],
  ['s04-data', 'd2', 'And six months of rent, one row for each lease each month.'],
  ['s05-model', 'm1', 'The data model shows how it all links up. Each line is a lookup from one table to another.'],
  ['s06-studio', 'a1', "Now the app. It's a canvas app: every screen is drawn from UI components. A side rail, stat cards, a chart and galleries."],
  ['s06-studio', 'a2', 'Select the list, and its formula shows in the formula bar.'],
  ['s06-studio', 'a3', 'Change the sort to put the biggest amounts first. The canvas updates at once.'],
  ['s06-studio', 'a4', 'The insert menu holds every UI component you can add.'],
  ['s06-studio', 'a5', 'And Preview runs the app right here.'],
  ['s07-run', 'p1', "Here it is, running. The overview has this month's numbers, and who still owes rent."],
  ['s07-run', 'p2', 'Properties shows each building, how full it is, and its units.'],
  ['s07-run', 'p3', 'Tenants lists everyone on a lease. Ends soon picks out the leases that finish within two months.'],
  ['s07-run', 'p4', 'On the rent screen, choose a late payment and record it.'],
  ['s07-run', 'p5', 'The sheet writes the payment straight back to the table.'],
  ['s07-run', 'p6', 'Repairs is a kanban board. Drag a card to move it along.'],
  ['s07-run', 'p7', 'Or log a new repair from the side sheet: building, unit, what is wrong, and how urgent it is.'],
  ['s08-flows', 'f1', 'Automations do the routine work. On the first of each month, this one adds a rent row for every active lease.'],
  ['s08-flows', 'f2', 'Test it, and the run shows each step and how it went. A test only simulates the changes.'],
  ['s09-dash', 'h1', 'And a dashboard shows the month at a glance.'],
  ['s10-outro', 'o1', "That's Rentals. Six tables, five screens, three automations and a dashboard, all in PA Studio."],
]

export const TAKES = {
  's03-tables': {
    async prep({ must, go }) {
      const w = await must('GET', '/workspace')
      const t = (w.tables ?? []).find((x) => x.name === 'Repairs')
      if (t) await must('DELETE', `/tables/${t.id}`)
      await go('#tables')
    },
    async run({ r, page, choose, sleep }) {
      r.mark('t1')
      await r.hold(1500)
      await r.to('[data-testid=nav-tables]')
      await r.hold(3500)
      await r.clickText('New table')
      r.mark('t2')
      await r.hold(600)
      await r.click('[data-testid=new-table-name]')
      await r.type('Repairs', 90)
      await r.click('[role=dialog] input[placeholder="Column name"]')
      await selectAll(page)
      await r.type('Issue', 90)
      await r.hold(700)
      await r.click('[data-testid=new-table-create]')
      await sleep(2500)
      await r.click('[data-testid=tab-columns]')
      await r.hold(1000)
      r.mark('t3')
      await r.click('[data-testid=add-column-button]')
      await r.click('[data-testid=col-display-name]')
      await r.type('Unit', 90)
      await choose(`${EDITOR} button[role=combobox]`, 'Lookup (link to table)')
      await choose('[data-testid=lookup-table]', 'Units')
      await r.hold(900)
      await r.click('[data-testid=col-save]')
      await r.hold(1500)
      r.mark('t4')
      await r.click('[data-testid=add-column-button]')
      await r.click('[data-testid=col-display-name]')
      await r.type('Priority', 90)
      await choose(`${EDITOR} button[role=combobox]`, 'Choice')
      await r.click('[data-testid=choice-input]')
      for (const c of ['Low', 'Normal', 'Urgent']) { await r.type(c, 90); await r.key('Enter') }
      await r.hold(900)
      await r.click('[data-testid=col-save]')
      await r.hold(1500)
      r.mark('t5')
      await r.to([700, 560])
      await r.hold(4500)
    },
  },
  's04-data': {
    async prep({ go }) { await go('#tables') },
    async run({ r, page }) {
      r.mark('d1')
      await r.hold(800)
      await r.clickText('Units')
      await r.hold(2500)
      await r.to([760, 520])
      await page.mouse.wheel({ deltaY: 240 }); await r.hold(1200)
      await page.mouse.wheel({ deltaY: -240 }); await r.hold(1200)
      await r.click('[data-testid=nav-tables]')
      await r.hold(1200)
      r.mark('d2')
      await r.clickText('Rent', null, true)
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
      await r.hold(4500)
    },
  },
  's06-studio': {
    async prep({ go, build, ids }) { build('app'); await go(`#studio-${ids().app}`, 7000) },
    async run({ r, page }) {
      r.mark('a1')
      await r.hold(2000)
      for (const p of [[420, 470], [560, 300], [700, 560]]) { await r.to(p); await r.hold(1300) }
      await r.hold(1500)
      const title = await page.evaluateHandle(() => [...document.querySelectorAll('[data-testid=screen-frame] *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Waiting for rent'))
      const b = await title.asElement().boundingBox()
      r.mark('a2')
      await r.click([b.x + 30, b.y + 90])
      await r.hold(1200)
      await r.to('[data-testid=formula-input]', -200)
      await r.hold(3000)
      r.mark('a3')
      await r.click('[data-testid=formula-input]')
      await selectAll(page)
      await r.type('Sort(Filter(Rent, Status <> "Paid"), AmountDue, SortOrder.Descending)', 45)
      await r.key('Enter')
      await r.to([b.x + 120, b.y + 200])
      await r.hold(4000)
      r.mark('a4')
      await r.click('[data-testid=insert-menu]')
      await r.hold(1200)
      await r.to([360, 560]); await r.hold(1500)
      await r.to([360, 700]); await r.hold(1500)
      await r.key('Escape')
      await r.hold(600)
      r.mark('a5')
      await r.click('[data-testid=preview-button]')
      await r.hold(5000)
    },
  },
  's07-run': {
    async prep({ go, build, ids }) { build('app,data', '--reset'); await go(`#run-${ids().app}`, 7000) },
    async run({ r, page, choose, sleep }) {
      r.mark('p1')
      await r.hold(1500)
      await r.to([420, 150]); await r.hold(1200)
      await r.to([1300, 400]); await r.hold(3000)
      r.mark('p2')
      await r.clickText('Properties', null, true)
      await r.hold(2000)
      await r.clickText('Lakeview Towers', null, true)
      await r.hold(3500)
      r.mark('p3')
      await r.clickText('Tenants', null, true)
      await r.hold(2500)
      await r.clickText('Ends soon', null, true)
      await r.hold(2200)
      await r.click([400, 210])
      await r.hold(3000)
      r.mark('p4')
      await r.clickText('Rent', null, true)
      await r.hold(1800)
      await r.clickText('Late', null, true)
      await r.hold(1500)
      const pay = await page.$$('button')
      const first = (await Promise.all(pay.map(async (h) => [h, await h.evaluate((e) => e.offsetParent && e.textContent.trim() === 'Record payment')]))).find(([, ok]) => ok)
      await r.click(first[0])
      await r.hold(1500)
      await r.clickText('Bank transfer')
      await r.hold(800)
      r.mark('p5')
      await r.clickText('Save payment')
      await r.hold(3000)
      r.mark('p6')
      await r.clickText('Repairs', null, true)
      await r.hold(2500)
      // drag the first Open card to In progress
      const card = await page.evaluate(() => { const c = document.querySelector('[data-kanban-col="0"] [data-kanban-card]').getBoundingClientRect(); const t = document.querySelector('[data-kanban-col="1"]').getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2, tx: t.x + t.width / 2, ty: t.y + 220 } })
      await r.to([card.x, card.y])
      await page.mouse.down(); await sleep(150)
      await r.to([card.x + 12, card.y + 10])
      await r.to([card.tx, card.ty])
      await sleep(250); await page.mouse.up()
      await r.hold(2200)
      r.mark('p7')
      await r.clickText('+ New repair')
      await r.hold(900)
      const combos = await page.$$('button[role=combobox]')
      await choose(combos[0], 'Lakeview Towers')
      await r.hold(500)
      await choose(combos[1], 'B-202')
      await r.click('input[placeholder="e.g. Kitchen tap leaking"]')
      await r.type('Water leaking from the ceiling', 60)
      await choose(combos[2], 'Plumbing')
      await r.clickText('Urgent')
      await r.hold(600)
      await r.clickText('Add repair')
      await r.hold(3500)
    },
  },
  's08-flows': {
    async prep({ go }) { await go('#flows') },
    async run({ r }) {
      r.mark('f1')
      await r.hold(1200)
      await r.clickText('Monthly rent rows', null, true)
      await r.hold(2500)
      await r.to([650, 470]); await r.hold(1500)
      await r.to([650, 740]); await r.hold(2000)
      r.mark('f2')
      await r.click('[data-testid=designer-test]')
      await r.hold(1200)
      await r.click('[data-testid=test-start]')
      await r.hold(2500)
      await r.to([700, 590]); await r.hold(1500)
      await r.click([600, 742])
      await r.hold(4000)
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
