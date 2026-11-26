package schedule

import (
	"time"

	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

// Rule defines the calendar parameters for generating recurring job dates.
type Rule struct {
	Kind           sqlc.RecurrenceKind
	IntervalDays   int
	DayOfWeek      *int16
	AnchorDate     time.Time // Pure calendar date (UTC midnight)
	PausedUntil    *time.Time
	EffectiveUntil *time.Time
}

// DateOnly normalizes any time.Time to UTC midnight YYYY-MM-DD for DST-safe calendar arithmetic.
func DateOnly(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// GenerateDates returns all scheduled calendar dates in [windowStart, windowEnd] inclusive.
// Dates strictly preserve the rule's anchor parity (e.g. biweekly even/odd weeks) so rain delays
// on individual job instances never drift the future schedule.
func GenerateDates(rule Rule, windowStart, windowEnd time.Time) []time.Time {
	start := DateOnly(windowStart)
	end := DateOnly(windowEnd)
	if end.Before(start) {
		return nil
	}

	anchor := DateOnly(rule.AnchorDate)
	if rule.EffectiveUntil != nil {
		eff := DateOnly(*rule.EffectiveUntil)
		if eff.Before(end) {
			end = eff
		}
	}
	if end.Before(anchor) || end.Before(start) {
		return nil
	}

	var pausedUntil time.Time
	hasPause := false
	if rule.PausedUntil != nil {
		pausedUntil = DateOnly(*rule.PausedUntil)
		hasPause = true
	}

	var out []time.Time
	emit := func(d time.Time) {
		if d.Before(start) || d.After(end) || d.Before(anchor) {
			return
		}
		if hasPause && d.Before(pausedUntil) {
			return
		}
		out = append(out, d)
	}

	switch rule.Kind {
	case sqlc.RecurrenceKindWeekly:
		// Align first occurrence on or after anchor to requested DayOfWeek (if specified).
		first := anchor
		if rule.DayOfWeek != nil {
			target := time.Weekday(*rule.DayOfWeek)
			delta := (int(target) - int(first.Weekday()) + 7) % 7
			first = first.AddDate(0, 0, delta)
		}
		cur := advanceByStepDays(first, start, 7)
		for !cur.After(end) {
			emit(cur)
			cur = cur.AddDate(0, 0, 7)
		}

	case sqlc.RecurrenceKindBiweekly:
		// Anchor locks even/odd week parity.
		first := anchor
		if rule.DayOfWeek != nil {
			target := time.Weekday(*rule.DayOfWeek)
			delta := (int(target) - int(first.Weekday()) + 7) % 7
			first = first.AddDate(0, 0, delta)
		}
		cur := advanceByStepDays(first, start, 14)
		for !cur.After(end) {
			emit(cur)
			cur = cur.AddDate(0, 0, 14)
		}

	case sqlc.RecurrenceKindEveryNDays:
		step := rule.IntervalDays
		if step <= 0 {
			step = 7
		}
		cur := advanceByStepDays(anchor, start, step)
		for !cur.After(end) {
			emit(cur)
			cur = cur.AddDate(0, 0, step)
		}

	case sqlc.RecurrenceKindMonthly:
		anchorDay := anchor.Day()
		year, month := anchor.Year(), anchor.Month()
		for {
			cur := clampMonthDay(year, month, anchorDay)
			if cur.After(end) {
				break
			}
			emit(cur)
			month++
			if month > time.December {
				month = time.January
				year++
			}
		}
	}

	return out
}

func advanceByStepDays(first, windowStart time.Time, stepDays int) time.Time {
	if !first.Before(windowStart) {
		return first
	}
	diffDays := int(windowStart.Sub(first).Hours() / 24)
	steps := diffDays / stepDays
	cur := first.AddDate(0, 0, steps*stepDays)
	if cur.Before(windowStart) {
		cur = cur.AddDate(0, 0, stepDays)
	}
	return cur
}

// clampMonthDay returns year-month-day, clamping e.g. Jan 31 -> Feb 28/29.
func clampMonthDay(year int, month time.Month, targetDay int) time.Time {
	// Day 0 of next month gives the last day of `month`.
	lastDay := time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
	day := targetDay
	if day > lastDay {
		day = lastDay
	}
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}
