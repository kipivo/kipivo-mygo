package host

import "kipivo-mygo/internal/agent"

// Event is the shared shape for adapter updates and saved activity.
type Event = agent.Event

// TurnEvent adds host-owned identity only on the live WebView channel.
// Workers cannot supply it and saved exchanges contain plain events.
type TurnEvent struct {
	RunID string `json:"runId"`
	Event
}

type Exchange struct {
	Proposals []Proposal `json:"proposals,omitempty"`
	Question  string     `json:"question"`
	Answer    string     `json:"answer"`
	Steps     []Event    `json:"steps"`
	Error     string     `json:"error"`
}
