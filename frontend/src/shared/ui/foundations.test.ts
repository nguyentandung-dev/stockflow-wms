import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FactView } from '../../features/purchasing/FactView'
import { Table } from './controls'
import { isExactNumeric, exactGrouped, businessTimestamp } from './value-presentation'

describe('exact-value presentation foundations', () => {
  it('recognizes exact decimals without converting or rounding values', () => {
    for (const value of ['-1.000000', '150.000000000000', '9223372036854775807']) expect(isExactNumeric(value)).toBe(true)
    for (const value of ['DEMO-001', '2026-12-10', '', null]) expect(isExactNumeric(value)).toBe(false)
  })
  it('keeps all nested evidence available behind a compact disclosure', () => {
    const html = renderToStaticMarkup(h(FactView, {value: {factor: '1.000000000000', id: '9223372036854775807'}, compact: true}))
    expect(html).toContain('<summary>View evidence</summary>')
    expect(html).toContain('1.000000000000')
    expect(html).toContain('9223372036854775807')
    expect(html).not.toContain('<details open')
  })
  it('spans complex fact sections and provides semantic nested headers', () => {
    const html = renderToStaticMarkup(h(FactView, {value: {lines: [{quantity: '-1.000000', conversion: {factor: '1.000000000000'}}]}}))
    expect(html).toContain('class="fact-section"')
    expect(html).toContain('scope="col"')
    expect(html).toContain('class="numeric-cell"')
    expect(html).toContain('-1.000000')
  })
  it('names keyboard-scrollable tables and aligns exact primitive cells', () => {
    const html = renderToStaticMarkup(h(Table, {'aria-label': 'Balances'}, h('tbody', {}, h('tr', {}, h('td', {}, '150.000000000000'), h('td', {}, 'SKU-001')))))
    expect(html).toContain('Balances - scroll horizontally for more columns')
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('<td class="numeric-cell">150.000000000000</td>')
    expect(html).toContain('<td>SKU-001</td>')
  })
})

describe('UI.2 exact business formatting', () => {
 it('groups huge decimals without losing signs, scale or insignificant zeros', () => {
  expect(exactGrouped('-9223372036854775807.000001000000')).toBe('-9,223,372,036,854,775,807.000001000000')
  expect(exactGrouped('0.000000')).toBe('0.000000')
  expect(exactGrouped('15.000000')).toBe('15.000000')
  expect(exactGrouped('not available')).toBe('not available')
 })
 it('shows business time with every source fractional digit and keeps unknown dates intact', () => {
  expect(businessTimestamp('2026-12-09T20:01:02.123456Z')).toBe('10/12/2026, 03:01:02.123456 UTC+07 (Asia/Ho_Chi_Minh)')
  expect(businessTimestamp('2026-12-10')).toBe('2026-12-10')
  expect(businessTimestamp('unavailable')).toBe('unavailable')
 })
})
