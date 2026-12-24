# Kipivo documentation

## Use the desktop

- [Open a project and choose a model](../README.md#start-here-desktop)
- [Connect Codex, Pi CLI or an ACP agent](../README.md#connect-local-tools)
- [Check what the desktop stores and who can access it](./scope.md#persistence-and-isolation)

## Work on the implementation

- [Find the owner of a desktop operation](../ARCHITECTURE.md#desktop-ownership)
- [Trace a model request and a native tool call](./agent-runtime.md)
- [Diagnose a stopped turn or a lost session](./agent-runtime.md#when-a-turn-stops)
- [Build and verify the desktop](./scope.md#development-and-rust)
- [Set up PostgreSQL and authentication](./database.md)

## Design notes

[Run identity and cancellation](./design/run-identity.md) explains how Kipivo distinguishes retries at the same workspace revision and how Mako influenced the design.
