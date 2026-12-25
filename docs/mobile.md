# Herdr Kit on a phone

English · [Русский](mobile.ru.md)

The phone shows open chats, streams answers and lets you send messages, answer questions and stop work. Open a chat and tap **New thread** to use the same folder and agent. Start the first chat on the computer. Files, terminals and changes stay on the desktop.

## Appearance

By default, **Match desktop** follows the active Herdr layout. After sign-in the computer sends palette colors as they change. The phone remembers the last palette. Until the first sync it uses the phone's appearance. Custom JSON themes supply their own colors. Built-in dark themes without a palette file use Graphite as a base, and light themes use Paper.

Tap the sliders at the top right to follow the phone instead, or pick Graphite, Paper or Catppuccin Mocha. An explicit choice stays on this device until you select **Match desktop** again.

The thread list shows the project, agent, time and last reply. Search also matches the reply. Use **Active** to see work in progress or **Awaiting reply** to find questions.

## Connect through your VPS

Keep the computer awake with Herdr Kit running. Use a trusted VPS with HTTPS and SSH key access. The VPS terminates TLS and can see messages and the access key. Anyone with the key can give your agents instructions. Use a separate web origin for Kit.

1. From a source checkout with Node.js 22.18+ or 24.2+ and OpenSSH, run `npm ci --prefix mobile`.
2. Adapt [the nginx example](../mobile/nginx.conf) to your host and certificate. Install it on the VPS, check with `sudo nginx -t`, reload nginx and allow TCP 8743. Keep SSH remote forwarding on loopback. Do not expose port 8741.
3. On the computer run `node mobile/tunnel.js vps https://shop.example:8743` with your SSH alias and exact HTTPS origin. Leave the terminal open. SSH reconnects if interrupted.
4. Open that address in the phone browser and add it to the home screen. Launch from the icon and enter the key printed on the computer. The browser remembers it until you sign out. Restarting the server invalidates all previous keys.

The app caches only its interface. If the connection drops, it reloads the chat when the computer returns. Check the last message before sending again. Stop the launcher with Ctrl+C. For local testing, run `node mobile/server.js` and open `http://localhost:8741`. Run `node --test mobile/server.test.js` for the bridge tests.
