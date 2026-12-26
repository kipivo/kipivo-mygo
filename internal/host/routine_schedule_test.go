package host

import (
	"testing"
	"time"
)

func instant(t *testing.T, s string) int64 {
	t.Helper()
	v, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return v.UnixMilli()
}

func TestRoutineCalendar(t *testing.T) {
	for _, tc := range []struct {
		rule        Schedule
		after, want string
	}{
		{Schedule{Kind: "daily", Zone: "America/New_York", Minute: 150}, "2026-03-07T13:00:00Z", "2026-03-09T06:30:00Z"},
		{Schedule{Kind: "daily", Zone: "America/New_York", Minute: 90}, "2026-11-01T00:00:00Z", "2026-11-01T05:30:00Z"},
		{Schedule{Kind: "daily", Zone: "America/New_York", Minute: 90}, "2026-11-01T05:30:00Z", "2026-11-02T06:30:00Z"},
		{Schedule{Kind: "monthly", Zone: "UTC", MonthDay: 31}, "2026-01-31T00:00:00Z", "2026-03-31T00:00:00Z"},
		{Schedule{Kind: "weekdays", Zone: "Asia/Shanghai", Minute: 540}, "2026-12-25T01:00:00Z", "2026-12-28T01:00:00Z"},
		{Schedule{Kind: "weekly", Zone: "Asia/Kathmandu", Minute: 480, Weekdays: []int{0, 4}}, "2026-12-23T15:00:00Z", "2026-12-24T02:15:00Z"},
	} {
		next, err := tc.rule.next(instant(t, tc.after), 0)
		if err != nil || next != instant(t, tc.want) {
			t.Errorf("%v after %s got %s, %v", tc.rule, tc.after, time.UnixMilli(next).UTC(), err)
		}
	}
	s := Schedule{Kind: "interval", Zone: "UTC", Interval: 15}
	if v, err := s.next(61*60_000, 60_000); err != nil || v != 76*60_000 {
		t.Fatal("interval lost phase")
	}
}

func TestRoutineRulesAreClosed(t *testing.T) {
	for _, s := range []Schedule{
		{Kind: "cron", Zone: "UTC"}, {Kind: "daily", Zone: "Local"}, {Kind: "daily", Zone: "../../etc/passwd"}, {Kind: "daily", Zone: "Mars/Kipivo"},
		{Kind: "daily", Zone: "UTC", Minute: 1440}, {Kind: "monthly", Zone: "UTC", MonthDay: 32}, {Kind: "interval", Zone: "UTC", Interval: 4},
		{Kind: "weekly", Zone: "UTC", Weekdays: []int{2, 2}}, {Kind: "weekly", Zone: "UTC", Weekdays: []int{-1}},
		{Kind: "daily", Zone: "UTC", Interval: 5}, {Kind: "monthly", Zone: "UTC", MonthDay: 1, Weekdays: []int{0}},
	} {
		if _, err := s.next(time.Now().UnixMilli(), 0); err != errInvalid {
			t.Errorf("accepted %+v", s)
		}
	}
}
