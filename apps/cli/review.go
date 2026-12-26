package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"kipivo-mygo/internal/host"
)

// A proposal can only be applied in its original conversation. The Host
// rechecks the exact preview stamp and reopens the file after confirmation.
func (c *client) review(ctx context.Context, args []string, reject bool) error {
	if !c.interactive || c.json {
		return denied
	}
	if len(args) > 1 {
		return invalid
	}
	number := 0
	if len(args) > 0 {
		n, err := strconv.Atoi(args[0])
		if err != nil || n < 1 {
			return invalid
		}
		number = n
	}
	for i := len(c.state.Messages) - 1; i >= 0; i-- {
		proposals := c.state.Messages[i].Proposals
		// Only one turn per command. Skip fully resolved turns but never
		// apply a numeric selection to a different turn on a mismatch.
		if !slices.ContainsFunc(proposals, func(p host.Proposal) bool { return p.Status == "pending" }) {
			continue
		}
		processed := 0
		for j, p := range proposals {
			if p.Status != "pending" || number != 0 && number != j+1 {
				continue
			}
			req := host.PatchRequest{Message: i, Proposal: j, Locale: c.locale, Reject: reject}
			if !reject {
				view, err := c.host.Preview(c.state.Revision, req)
				if err != nil {
					return err
				}
				req.Stamp = view.Stamp
				c.reviewDiff = view.Diff
			}
			err := c.update(c.host.Decide(ctx, c.state.Revision, req))
			c.reviewDiff = ""
			if err != nil {
				return err
			}
			status := c.state.Messages[i].Proposals[j].Status
			if status == "pending" {
				return denied
			}
			if err = c.output(nil, fmt.Sprintf("%d · %s · %s", j+1, p.Path, status)); err != nil {
				return err
			}
			processed++
		}
		if processed == 0 {
			return notFound
		}
		return nil
	}
	return notFound
}

func (c *client) undo(ctx context.Context) error {
	batch := c.state.LastWrite
	if batch == nil || batch.Undone {
		return notFound
	}
	var paths []string
	for _, change := range batch.Files {
		paths = append(paths, change.Path)
	}
	if !c.confirm(ctx, "undo", c.locale, c.state.Project, strings.Join(paths, "\n")) {
		return denied
	}
	if err := c.update(c.host.UndoWrites(ctx, c.state.Revision, batch.ID)); err != nil {
		return err
	}
	if c.state.LastWrite != nil && !c.state.LastWrite.Undone {
		return errors.New("PATCH_CHANGED")
	}
	return c.output(nil, c.tr("Undone", "已撤销")+" · "+strings.Join(paths, ", "))
}
