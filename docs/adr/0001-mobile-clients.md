# One mobile protocol for two equal clients

The Android app and the PWA need the same conversations, permissions and recovery behaviour. Both will use one protocol with a Rust gateway on the computer and a Rust relay on the owner's VPS to remove the mobile server's Node.js dependency. Keep the protocol independent of the desktop window so a future Herdr fork can use it without requiring a second implementation.
