import { describe, expect, it } from 'vitest'
import type { AppDef } from '../../../src/contracts.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { appOutline, applyChanges, planApp } from './apps.ts'

const app = (): AppDef => ({
  formatVersion: 2, name: 'Shop', width: 1280, height: 800, scaleMode: 'responsive', theme: { mode: 'light' }, dataSources: [],
  appProps: { OnStart: '=false' },
  screens: [{
    id: 's1', name: 'Home', type: 'Screen', props: { Fill: '=Color.White' }, children: [
      { id: 'l1', name: 'Title', type: 'Label', props: { X: '=20', Y: '=20', Width: '=300', Height: '=40', Text: '="Shop"' }, children: [] },
      { id: 'b1', name: 'Go', type: 'Button', props: { X: '=20', Y: '=80', Width: '=120', Height: '=40', Text: '=Title.Text' }, children: [] },
    ],
  }],
} as AppDef)
let n = 0
const id = () => `t${n++}`

describe('appOutline', () => {
  it('lists screens and UI components with their place and properties', () => {
    const o = appOutline(app())
    expect(o).toContain('Screen Home: Fill=Color.White')
    expect(o).toContain('- Title (Label) at 20,20,300,40: Text="Shop"')
    expect(o).toContain('- Go (Button) at 20,80,120,40: Text=Title.Text')
  })
  it('names the screens when the one asked for is not there', () => {
    expect(() => appOutline(app(), 'Report')).toThrow(/Its screens: Home/)
  })
})

describe('applyChanges', () => {
  it('sets a property, adds a UI component under the others and a screen, and says each in words', () => {
    const before = app()
    const { def, said } = applyChanges(before, [
      { do: 'set', target: 'title', property: 'color', formula: 'RGBA(79, 70, 229, 1)' },
      { do: 'add', type: 'label', screen: 'Home', props: { text: '"Total"' } },
      { do: 'add_screen', name: 'Report' },
      { do: 'set', target: 'App', property: 'onstart', formula: 'Set(x, 1)' },
    ], ['Orders'], id)
    const kids = def.screens[0]!.children
    expect(kids[0]!.props.Color).toBe('=RGBA(79, 70, 229, 1)')
    expect(kids[2]).toMatchObject({ type: 'Label', name: 'Label1', props: { Text: '="Total"', X: '=20', Y: '=132' } })
    expect(def.screens.map((s) => s.name)).toEqual(['Home', 'Report'])
    expect(def.appProps.OnStart).toBe('=Set(x, 1)')
    expect(said).toHaveLength(4)
    // the app given is not touched (nothing is saved until the whole list fits)
    expect(before.screens[0]!.children).toHaveLength(2)
  })
  it('keeps a property name as the app has it', () => {
    const { def } = applyChanges(app(), [{ do: 'set', target: 'Title', property: 'text', formula: '"Hi"' }], [], id)
    expect(def.screens[0]!.children[0]!.props.Text).toBe('="Hi"')
  })
  it('refuses a formula that does not parse, a taken name and an unknown type', () => {
    expect(() => applyChanges(app(), [{ do: 'set', target: 'Title', property: 'Text', formula: '"open' }], [], id)).toThrow(/does not work/)
    expect(() => applyChanges(app(), [{ do: 'add', type: 'Label', name: 'Orders' }], ['Orders'], id)).toThrow(/is taken/)
    expect(() => applyChanges(app(), [{ do: 'add', type: 'Rocket' }], [], id)).toThrow(/the type is one of/)
    expect(() => applyChanges(app(), [{ do: 'set', target: 'Nope', property: 'Text', formula: '1' }], [], id)).toThrow(/no UI component or screen "Nope"/)
  })
  it('does not remove what another formula names, unless that formula is changed first', () => {
    expect(() => applyChanges(app(), [{ do: 'remove', target: 'Title' }], [], id)).toThrow(/still used by Go.Text/)
    const { def } = applyChanges(app(), [{ do: 'set', target: 'Go', property: 'Text', formula: '"Go"' }, { do: 'remove', target: 'Title' }], [], id)
    expect(def.screens[0]!.children.map((c) => c.name)).toEqual(['Go'])
    expect(() => applyChanges(app(), [{ do: 'remove', target: 'Home' }], [], id)).toThrow(/only screen/)
  })
})

describe('planApp', () => {
  it('makes an app definition for a list', () => {
    const t = { id: 't1', name: 'Stock', displayName: 'Stock', columns: [{ name: 'id', displayName: 'Id', type: 'text', system: true }, { name: 'Item', displayName: 'Item', type: 'text' }, { name: 'Qty', displayName: 'Qty', type: 'number' }], primaryColumn: 'Item' } as unknown as TableDef
    const p = planApp([t], 'Stock app', [t], 'desktop')
    expect(p.def.width).toBe(1280)
    expect(p.screens.length).toBeGreaterThan(0)
  })
})
