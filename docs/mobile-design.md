# Mobile design goals

English · [Русский](mobile-design.ru.md)

Agreed on 27 December 2026 for Herdr Kit. These are targets for the [two clients](adr/0001-mobile-clients.md). See [phone access](mobile.md) for what ships today.

## Scope

- Give the PWA and Android equal priority. Both should support projects, threads, child agents, Claude Code, Codex, ACP, models, permissions, usage and multiple computers.
- Extend both to files, code, a Git diff viewer, terminals, attachments, images and voice input. Plan the rollout in stages.
- Use only the owner's VPS for now. Keep QR pairing, device approval and end-to-end encryption. Defer direct LAN and VPN routes.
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

## Connection and sync

The computer holds the full history and agent state. The VPS keeps routes and transient connection state and stores no chat history. The existing persistent SSH tunnel from the computer to the VPS is the baseline.

- The client records the last applied event number. If it has 1520 and the computer has 1600, send events 1521–1600. For a gap in the journal, send a snapshot followed by later events.
- Keep one submission ID across attempts. The computer recognizes repeat deliveries even after a restart. Distinguish queued, sending, accepted by the computer, running, failed and unknown outcomes. Reconcile a lost acknowledgement before retrying. Block another execution while the outcome remains unknown.
- While the computer is off, allow reading saved chats and downloaded files, editing drafts, queuing messages and cancelling unsent messages. Sync automatically on reconnect. Defer Wake-on-LAN.
- Evaluate versioned Protobuf with shared Rust, Kotlin and TypeScript schemas, binary attachments and selective compression of large payloads before encryption subject to security review. Adopt only after measuring a speedup on matched workloads, verifying both clients retain functionality and testing compatibility with the previous protocol during rollout.

## Data on the phone

Use SQLite on Android and IndexedDB in the PWA. Cache project and thread lists, the last 500 messages of recently opened threads and complete pinned threads. Download attachments on demand. Start with a configurable 1 GB limit subject to available storage. Evict old data automatically.

Encrypt history and attachments. Use Android Keystore and available browser key protection. Allow users to disable history storage. On sign-out or receipt of a revocation, clear the affected computer's local data. Remote deletion cannot take effect while offline.

## Diagnostics

Both clients show computer, connection status, route, latency, protocol version, sync progress, last disconnect, transfer volumes and cache size. Support a server check, manual reconnect and export of a report excluding conversations, keys and tokens.

## Clients and shared code

Use Kotlin, Jetpack Compose, Room over SQLite, Coroutines, Flow, Android Keystore and system notifications on Android. Keep the PWA on the web. Each platform owns its UI, key storage, background work and notifications.

Prototype one Rust library through JNI on Android and WebAssembly in the PWA. Exercise protocol handling, sync, outgoing queues and events with identical scenarios. Before adoption, compare WASM download size, cold startup on both clients and integration effort against separate implementations.

| Scenario | Android | PWA | Shared check |
| --- | --- | --- | --- |
| Resume a thread | Room | IndexedDB | Restore the previous position and show missed events once |
| Send offline | Local queue | Local queue | Cancelled messages stay unsent and accepted ones never start duplicate tasks |
| Open a notification | FCM | Web Push where supported | Open the right thread on the right computer |
| Manage cached data | App limit | Limit subject to browser quota | Eviction preserves pinned threads, drafts and pending messages |

Extend the table for each feature and test both clients. Allow exceptions only for platform limits. Keep the Herdr Kit style with bottom navigation, thread gestures, a project drawer and full-screen chat. Give files, changes and the terminal their own screens. Support tablets, landscape and light and dark themes synced with the computer.

## Navigation and agent controls

Show projects after the first pairing. On return, open the last active thread on this device. Provide four bottom tabs.

| Tab | Contents |
| --- | --- |
| Threads | Open chats grouped by project with nested child threads |
| Projects | Projects on all computers or one selected computer |
| Activity | Running agents, outstanding questions and completed tasks |
| Settings | Computers, connection, notifications and cache |

Distinguish projects with the same name by computer in the combined feed. Show connectivity and running agent count per computer. Keep offline computers visible with cached data. Open files, diffs and terminals from a project or chat.

- Show agent icon and status, title, last message, unread indicator and last activity time in each thread row. Support search and filters by agent, computer and state. Swipe to pin or close.
- Create the first thread from the phone even when the computer has no open chats. Choose computer, project, working directory, agent, model, reasoning effort and permissions. Remember the last settings per project.
- Show agent, model, status and context usage in the chat header. Stream replies. Support Markdown, tables, code blocks, copying messages and code, plans, progress, changed files and diffs. Collapse actions, tool calls, commands and results by default. Keep questions and approval requests visible.
- Near the composer, provide model, effort and permission controls, files, photos, dictation and stop. While the agent works, send a clarification now or queue a message for later. Support child threads and context handoff to another agent.
- Use Android system speech recognition and available browser capabilities. Insert the transcript into the composer for editing. The user sends it explicitly. Defer local Whisper transcription on the computer.

## Working across screens

Sync threads, messages, agent status, pins, read state, project names and model and agent settings. Theme sync is optional. Keep the selected thread, scroll position on each screen and drafts local to the device.

Run the same scenario on both clients. Open different threads on the computer and phone. On the phone, type a draft, open several files, a diff and terminals, switch between recent threads and return. Verify that the draft and scroll position survive, the desktop stays on its original thread and read markers agree.

Review an interactive prototype before implementation. Use two panes on tablets and show chat beside files on wide screens. Keep the Herdr palette and leave room for content. Support adjustable text size and density, system scaling, monospace code and terminals, smooth transitions and haptic feedback where available.

## Background work and notifications

Android defaults to adaptive mode. Try to stay connected while agents work and save power afterwards. Power saving mode switches to notifications when the app leaves the foreground. Persistent mode uses an ongoing system notification and stays connected as long as the OS permits. Recover from lost connections in every mode.

- Let users disable external notifications. Send only a minimal event signal through Firebase Cloud Messaging (FCM) and Web Push. Retrieve conversation text through the VPS.
- Enable completion, approval requests, agent questions and execution errors by default. Disable connection loss, low quota and per-message alerts by default. Provide separate switches and a mute option per thread.
- Tapping opens the thread. Defer inline replies, task cancellation and approval actions from notifications.

## Storage pressure and updates

Evict old unpinned attachments first, then history from long-unopened threads, then old messages from the remaining threads. Automatic eviction always skips pinned threads, drafts and pending messages. If space is still short, warn the user and offer to raise the limit or free storage.

Publish signed APKs through GitHub Releases in the mobile client repository. Offer stable and experimental channels, automatic update checks, release notes and server compatibility checks. Require system confirmation for installation. Installation works without Google Play.

## Mobile server

Run the gateway inside herdr-kitd in the fork. Separate transport, sync, sessions, notifications and transfers. Run herdr-relay independently on the VPS.

| Queue | Traffic |
| --- | --- |
| Critical | Stop agent, permissions, access revocation |
| High | Outgoing messages, agent replies and questions |
| Normal | History, status and project lists |
| Background | Files, images and prefetching |

Verify that a user can promptly stop an agent during a large transfer. Preserve ordering between dependent events. Batch text and state changes at 16–50 ms intervals depending on network quality. Send completion and important events immediately. Clients update only changed Markdown and syntax highlighting blocks.

## History and recovery

- Request the latest 50 messages on open. Fetch older pages separately and prefetch the next near the top. Render the visible range with a small buffer. Index available history for search. Remove the 2,000-item viewing cap. The first page size is independent of local cache size.
- On the computer, use SQLite in WAL mode for the event journal, accepted command IDs, device sync positions, transfer state and cache metadata. Keep Claude and Codex session files read-only.
- Start with seven days of events subject to a size cap. Send a snapshot if required events have expired. Decide the command deduplication period separately from event retention.
- Update the VPS and clients independently. Negotiate the protocol version and restore the session on connect. Preserve active agents and unanswered questions. Defer engine upgrades if a safe handover is unavailable. Test rollback of compatible server components.

## Files and media

Start with a configurable 250 MiB file transfer limit. Apply the selected agent's own limits to attachments. Transfer several chunks concurrently, adapt chunk sizes and control file bandwidth separately. Support cancellation, retries, resuming after interruptions and integrity checks.

Generate and cache thumbnails on Windows, Linux and macOS. Fetch originals on demand. Display images progressively and offer original or reduced uploads. Start video previews before the full download where the format allows.

## Bench and rollout

Compare baseline and candidate on matched data for latency, memory, CPU and traffic. Check for lost messages and duplicate task starts. Cover a 50,000-message conversation, 1,000 threads, 20 active agents, 10 devices, 300 ms network latency, 5% packet loss, a 30-minute disconnect, a 250 MiB file and a 24-hour continuous run.

Check performance and compatibility at every stage and retain a working version.

1. Build the bench, define metrics and record the baseline.
2. Optimize the existing PWA and Node.js components.
3. Integrate the Rust gateway into the engine.
4. Move the VPS relay to Rust.
5. Implement sync and evaluate the new protocol against the criteria above.
6. Test the shared Rust library prototype.
7. Deliver Android and the updated PWA with equal priority.
8. Add notifications and background modes.
9. Add the file manager, Git diff viewer and remote terminals.
10. Repeat all load scenarios on the integrated system and fix regressions.

## Phone access

The owner scans a QR code and approves the pairing on the computer. Every paired device gets the same access to all projects on that computer, including new ones. Preserve device keys, encryption and revocation. Defer permission profiles, project filters, an additional app lock and per-action reauthentication.

On the computer, show device name, platform, client version, pairing time, connection state, latency and last activity. Allow pairing, disconnecting one device, revoking its access or disconnecting all devices. Disconnecting preserves pairing. Revocation requires pairing again to reconnect. Exclude remote activity logs and computer administration controls.

## Terminals, files and Git

- Offer interactive shells installed on the connected computer. Support multiple sessions, keep processes alive across disconnects and restore terminal contents. Resize on rotation. Support external keyboards and an on-screen row with Ctrl, Alt, Tab, Esc and arrows.
- Show a directory tree. Support creating, renaming, moving, deleting, uploading and downloading files and searching by name or content. Include syntax highlighting and line numbers. Warn before overwriting a file changed on the computer. Preview images, video, Markdown and PDF. Let users attach files as agent context.
- Limit the mobile Git UI to viewing diffs. Exclude comments and repository operations from that view. The shell runs with the computer user's permissions. Git commands and operations outside the project remain available where the OS allows them.

## Installing the VPS relay

Provide a single install script that configures nginx, TLS and systemd and tests reachability. Offer Docker Compose as an alternative. Administer herdr-relay on the VPS separately from the mobile UI.

| Command | Purpose |
| --- | --- |
| `herdr-relay setup` | Initial setup |
| `herdr-relay status` | Service status |
| `herdr-relay update` | Upgrade |
| `herdr-relay logs` | Service logs |
| `herdr-relay doctor` | Configuration and connectivity checks |
| `herdr-relay rollback` | Restore a compatible version |

## Update source and versions

Changes stay in the owner's projects. The owner manually brings selected updates from [upstream Kit](https://github.com/KirillSachkov/herdr-kit) into the fork. Exclude upstream PRs and automatic synchronization.

Proposed split with working names for the two new repositories.

| Repository | Responsibility | Releases |
| --- | --- | --- |
| verf1x/herdr-kit | Engine, embedded gateway, agents, device access, event journal and desktop integration | Desktop Kit and a versioned protocol definition with test fixtures |
| verf1x/herdr-relay | VPS session routing, setup, diagnostics, Docker Compose and serving a built PWA | Linux server and installation tools |
| verf1x/herdr-mobile | Android and PWA, shared client core prototype and parity tests | Signed APK and standalone PWA archive |

Clients and relay pin the protocol definition. Check the current and previous versions. Defer a separate protocol repository.

Before moving the PWA, bundle required desktop assets and translations. Verify each project builds without sibling checkouts and deploy the PWA archive on a VPS without Kit sources. Keep the embedded Node.js gateway in the fork until its Rust replacement passes verification. Preserve licenses and attribution during extraction.

For mobile-enabled installations, we propose sourcing Kit from the fork and Relay and clients from their own repositories. Test that updates preserve the modified Kit build. Keep existing installations unchanged until compatible releases exist. Publish Preview builds first.

| Component | Version |
| --- | --- |
| Herdr Kit | The project's own semantic version |
| PWA, Android and Relay | Year, month and day, then daily build number. For example, 26.1228.1 is the first build on 28 December 2026 |
| Protocol | Separate number, supporting the current and previous versions |

Use Herdr Kit as the app name and com.verf1x.herdrkit as the Android application ID. Select Stable (tested releases), Preview (prereleases) or Main (latest successful main build) independently for computer, phone and VPS. Check Main artifact availability separately from branch test results.

## Development and verification

Follow the ten rollout stages above. Split each stage into linked issues with dependencies, acceptance criteria and checks. Keep the overall plan in the fork. Open development PRs in the repository that owns the component. Use a branch per task and separate worktrees for concurrent work. The agent takes an agreed task, implements it, runs checks, fixes failures, arranges independent review and updates documentation. The owner decides when to merge. Discuss architecture changes beyond the plan separately.

Compare against current upstream first. Version 0.21.0 already introduced continuous history and reading position restoration. Verify these on the latest version and measure remaining delays before redesigning them. Retain the 0.20.0 measurements as historical context.

- Check affected components on Windows, Linux and macOS. Run Rust tests and Clippy, PWA tests, Android builds and tests, protocol compatibility and SQLite migration checks according to the PR scope. Compare performance for mobile architecture changes.
- Test clean installation, upgrades and rollback before release. Run long load tests on a schedule and on demand. Schedule dependency checks.
- Prepare versions in dedicated PRs per project. Tags build only that project’s components. Include checksums, versions, compatibility information and English and Russian release notes. Keep Windows, Linux and macOS builds for x64 and ARM64 in Kit.
