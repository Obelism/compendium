import { describe, expect, it } from 'vitest'
import {
	dayHeading,
	groupByDay,
	shortDate,
	stamp,
	time,
} from '../client/src/when'

const at = (year: number, month: number, day: number, hour = 12) =>
	new Date(year, month - 1, day, hour).toISOString()

const now = new Date(2027, 0, 1, 9)

describe('dates', () => {
	it('names today and yesterday by calendar day', () => {
		expect(shortDate(at(2027, 1, 1, 0), now)).toBe('Today')
		expect(shortDate(at(2026, 12, 31, 23), now)).toBe('Yesterday')
		expect(dayHeading(at(2026, 12, 31), now)).toBe('Yesterday')
	})

	it('leaves the year out only for recent dates', () => {
		expect(shortDate(at(2026, 12, 29), now)).not.toContain('2026')
		expect(shortDate(at(2025, 3, 2), now)).toContain('2025')
	})

	it('treats a time slightly ahead as today', () => {
		expect(shortDate(at(2027, 1, 2), now)).toBe('Today')
	})

	it('stamps today with the time and older changes with the day', () => {
		expect(stamp(at(2027, 1, 1, 8), now)).toBe(time(at(2027, 1, 1, 8)))
		expect(stamp(at(2026, 12, 31), now)).toBe('Yesterday')
	})

	it('groups neighbouring changes by day', () => {
		const items = [
			{ updated_at: at(2027, 1, 1, 8) },
			{ updated_at: at(2027, 1, 1, 1) },
			{ updated_at: at(2026, 12, 31) },
		]
		expect(groupByDay(items).map((group) => group.length)).toEqual([2, 1])
	})
})
