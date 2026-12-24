package host

import (
	"encoding/json"
	"path/filepath"
	"slices"
)

type RecentProject struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type savedChat struct {
	Chat
	Messages []Exchange
}

type savedProject struct {
	projectRef
	Chats []savedChat
}

// Only the library is serialized. Opt-in and conflict state belong to this window.
type library struct {
	Projects []savedProject
}

const maxRecentProjects = 100

func (current history) recent(active string) []RecentProject {
	recent := []RecentProject{}
	if !current.enabled {
		return recent
	}
	for _, p := range current.Projects {
		if p.Key == active {
			continue
		}
		recent = append(recent, RecentProject{ID: p.Key, Name: filepath.Base(p.Root), Count: len(p.Chats)})
		if len(recent) == maxRecentProjects {
			break
		}
	}
	return recent
}

func (current history) resolve(id, profile string) (identity, error) {
	if !current.enabled {
		return identity{}, errGone
	}
	for _, p := range current.Projects {
		if p.Key != id {
			continue
		}
		return p.resolveProject(profile)
	}
	return identity{}, errGone
}

func (current history) chatsFor(ref projectRef) []savedChat {
	if !current.enabled {
		return nil
	}
	for _, p := range current.Projects {
		if p.projectRef == ref {
			return p.Chats
		}
	}
	return nil
}

func (c *conversation) saved() savedChat {
	return savedChat{Chat: c.Chat, Messages: c.messages}
}

func (w *workspace) captureProject() {
	if w.folder.path == "" {
		return
	}
	p := savedProject{projectRef: w.folder.reference()}
	for _, c := range w.chats {
		if len(c.messages) > 0 {
			p.Chats = append(p.Chats, c.saved())
		}
	}
	w.history.record(p)
}

func (lib *library) record(p savedProject) {
	lib.Projects = slices.DeleteFunc(lib.Projects, func(item savedProject) bool { return item.Key == p.Key })
	if len(p.Chats) > 0 {
		lib.Projects = append([]savedProject{p}, lib.Projects...)
	}
}

func (w *workspace) merge(latest library) error {
	extra := latest.missingChats(w.folder.reference(), w.chats)
	if len(extra)+len(w.chats) > maxChats+1 {
		return errLimit
	}
	w.restoreChats(extra)
	return nil
}

func (lib library) missingChats(ref projectRef, local []*conversation) []savedChat {
	known := make(map[string]bool, len(local))
	for _, c := range local {
		known[c.saved().digest()] = true
	}
	var extra []savedChat
	for _, p := range lib.Projects {
		if p.projectRef != ref {
			continue
		}
		for _, c := range p.Chats {
			if !known[c.digest()] {
				extra = append(extra, c)
			}
		}
	}
	return extra
}

// A persisted handle has no meaning in another window. Never forward saved
// messages to a newly selected external binary, even after a conflict merge.
func (c savedChat) restored(id int) savedChat {
	c.ID = id
	if externalSource(c.Source) {
		c.Source = sourceDetached
	}
	return c
}

func (c savedChat) digest() string {
	data, _ := json.Marshal(c.restored(0))
	return fingerprint(data)
}

func (w *workspace) restoreChats(chats []savedChat) {
	for _, saved := range chats {
		w.next++
		item := saved.restored(w.next)
		c := &conversation{Chat: item.Chat, messages: item.Messages}
		for _, m := range c.messages {
			c.size += m.memory()
		}
		w.chats = append(w.chats, c)
	}
}
