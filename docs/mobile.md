# Herdr Kit on a phone

English · [Русский](mobile.ru.md)

## Feed and computers

The feed shows questions, connected computers and running tasks. Tap a computer to see its open threads grouped by project. The dots menu lets you rename the computer on this phone or forget its key. A computer stays in the list while offline. Other computers keep working.

Use **Projects** to browse folders across computers, **Threads** for all open chats and **Activity** for work in progress, questions and failures. Search matches computer, project, agent, title and latest reply. The plus button next to search starts a thread in an existing folder with its agent and model. Start the first chat on each computer in Herdr.

In a thread, expand work steps, copy a reply, answer questions or stop the agent. To attach a file, tap the plus in the message field, choose one file up to 5 MB and add a message. The receiving computer keeps a copy in its Kit state folder under `pasted`. After a disconnect, check the last message before sending again.

## Appearance

**Match desktop** follows the selected computer's palette. The feed uses the first online computer with a palette. Before the first sync the phone uses its own appearance. Custom JSON themes supply their colors. Built-in themes without palette files use Graphite or Paper as a base.

The sliders at the top right let you follow the phone instead or choose Graphite, Paper or Catppuccin Mocha. The choice stays on this device.

## Set up the VPS once

Use a trusted VPS with HTTPS and SSH. The VPS terminates TLS and can see messages, files and access keys. The gateway keeps live connections in memory. The phone stores keys locally and caches the interface. Anyone with a key can instruct agents on that computer.

1. On the VPS and each computer use a source checkout and Node.js 22.18+ or 24.2+. Run `npm ci --ignore-scripts --prefix mobile` in the repository root.
2. On the VPS run `node mobile/hub.js https://shop.example:8743` as a persistent service. Replace the example with the exact public origin, without a trailing slash. The gateway listens on loopback only. Port 8741 serves the app and 18740 accepts SSH forwards from computers.
3. Adapt [the nginx example](../mobile/nginx.conf) to your host and certificate. Check with `sudo nginx -t`, reload nginx and allow TCP 8743. Keep 8741 and 18740 private. Stop any previous single-computer reverse tunnel on 8741 first.

## Pair each computer

1. Run Herdr Kit. Check that the SSH alias `vps` works with key authentication and allows forwarding to `127.0.0.1:18740`.
2. Run `node mobile/computer.js vps https://shop.example:8743 "Laptop"` with your own alias, origin and optional name. Leave it running. The connector reconnects automatically. It prints the path to `~/.local/share/herdr-mobile/access.txt`, which holds the address and a random key. Each computer needs its own file.
3. Open the address on your phone, add it to the home screen and launch it. Enter the key from line two. For another computer choose **Feed → Pair computer** and enter its key. Previously paired computers reconnect automatically.

Signing out forgets all keys on this phone. To revoke access, stop the connector, move its access file to a private backup and restart the connector to generate a new key. Re-pair trusted phones. For a local single-computer test run `node mobile/server.js` and open `http://localhost:8741`. Run the tests with `npm test --prefix mobile`.
