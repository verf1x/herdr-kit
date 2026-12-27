# Mobile design goals

English · [Русский](mobile-design.ru.md)

Agreed on 27 December 2026 for Herdr Kit. These are targets for the [two clients](adr/0001-mobile-clients.md). See [phone access](mobile.md) for what ships today.

## Scope

- Give the PWA and Android equal priority. Both should support projects, threads, child agents, Claude Code, Codex, ACP, models, permissions, usage and multiple computers.
- Extend both to files, code, Git diffs, review comments, terminals, attachments, images and voice input. Plan the rollout in stages.
- Keep QR pairing, end-to-end encryption and the owner's VPS. Add a direct route on a trusted local network. Preserve device approval on both routes.
- Keep an active connection where the platform allows. Support power saving and notifications about finished tasks and requests for approval.
- Cache history, projects, drafts and last known agent states locally. Restore the thread and scroll position before fetching missed changes. Distinguish stale information from live updates.
- Queue messages sent offline. If the computer accepted a message and the acknowledgement was lost, recovery must never start the same task twice.

## Performance targets

Measure both clients separately under documented network and device conditions. These numbers are goals. The network profile, percentile and test datasets still need agreement.

| Operation | Target |
| --- | --- |
| Show a saved chat | ≤ 100 ms |
| Switch between loaded chats | ≤ 50 ms |
| Cold launch to first screen | ≤ 500 ms |
| Restore connection | ≤ 1 s |
| Initial connection after pairing | ≤ 2 s |
| Display an outgoing message locally | ≤ 50 ms |
| Added server processing time for a small message | ≤ 10 ms |
| Scroll a conversation | 60–120 frames/s |
