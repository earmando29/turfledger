package schedule

import (
	"testing"
	"time"

	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

func d(year int, month time.Month, day int) time.Time {
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

func TestGenerateDatesBiweeklyParity(t *testing.T) {
	tue := int16(time.Tuesday)
	rule := Rule{
		Kind:       sqlc.RecurrenceKindBiweekly,
		DayOfWeek:  &tue,
		AnchorDate: d(2026, time.April, 7), // Tuesday
	}
	// Query a later 4-week window: parity must still land on May 5 & May 19 (not May 12!)
	got := GenerateDates(rule, d(2026, time.May, 1), d(2026, time.May, 31))
	want := []time.Time{d(2026, time.May, 5), d(2026, time.May, 19)}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if !got[i].Equal(want[i]) {
			t.Fatalf("idx %d: got %s want %s", i, got[i].Format("2006-01-02"), want[i].Format("2006-01-02"))
		}
	}
}

func TestGenerateDatesMonthlyClamping(t *testing.T) {
	rule := Rule{
		Kind:       sqlc.RecurrenceKindMonthly,
		AnchorDate: d(2026, time.January, 31),
	}
	got := GenerateDates(rule, d(2026, time.January, 1), d(2026, time.April, 30))
	want := []time.Time{
		d(2026, time.January, 31),
		d(2026, time.February, 28), // Clamped for non-leap Feb
		d(2026, time.March, 31),
		d(2026, time.April, 30), // Clamped for 30-day April
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if !got[i].Equal(want[i]) {
			t.Fatalf("idx %d: got %s want %s", i, got[i].Format("2006-01-02"), want[i].Format("2006-01-02"))
		}
	}
}

func TestGenerateDatesPausedAndEffectiveUntil(t *testing.T) {
	paused := d(2026, time.June, 15)
	until := d(2026, time.June, 25)
	rule := Rule{
		Kind:           sqlc.RecurrenceKindEveryNDays,
		IntervalDays:   10,
		AnchorDate:     d(2026, time.June, 1),
		PausedUntil:    &paused,
		EffectiveUntil: &until,
	}
	// Raw dates: Jun 1, Jun 11 (paused), Jun 21 (valid), Jul 1 (past effective_until)
	got := GenerateDates(rule, d(2026, time.June, 1), d(2026, time.July, 15))
	if len(got) != 1 || !got[0].Equal(d(2026, time.June, 21)) {
		t.Fatalf("expected only 2026-06-21, got %v", got)
	}
}
