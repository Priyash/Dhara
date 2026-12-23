import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveMetrics, monthlyEquivalentPaise } from '../src/services/businessMetrics.js'

const base = { activationCohort: 0, activatedOfCohort: 0, conversionCohort: 0, everPaidOfCohort: 0, dau: 0, mau: 0, mrrPaise: 0, payingNow: 0, cancelledPending: 0 }

test('empty product yields nulls, not NaN or Infinity', () => {
  const m = deriveMetrics(base)
  assert.equal(m.activationRate, null)
  assert.equal(m.paidConversion, null)
  assert.equal(m.stickiness, null)
  assert.equal(m.arpu, null)
  assert.equal(m.churnRisk, null)
})

test('ratios are percentages with one decimal', () => {
  const m = deriveMetrics({ ...base, activationCohort: 8, activatedOfCohort: 3, dau: 1, mau: 3, payingNow: 4, mrrPaise: 239600, cancelledPending: 1 })
  assert.equal(m.activationRate, 37.5)
  assert.equal(m.stickiness, 33.3)
  assert.equal(m.arpu, 59900)
  assert.equal(m.churnRisk, 25)
})

test('annual plans are spread over twelve months for MRR', () => {
  assert.equal(monthlyEquivalentPaise('annual', 599900), 49992)
  assert.equal(monthlyEquivalentPaise('monthly', 59900), 59900)
  assert.equal(monthlyEquivalentPaise('mystery', 100), 100)
})
