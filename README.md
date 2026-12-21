# ChatAgent — Personal AI Chat Twin (WhatsApp & Instagram)

A mobile-installable (PWA) web app protected by **Google OAuth 2.0** sign-in that connects to your **WhatsApp** and **Instagram DMs** and replies to selected friends like a normal human.

## Features

- **Installable Mobile App (PWA):** Install directly on Android (Chrome → *Install app*) or iPhone (Safari → *Share → Add to Home Screen*) with a mobile-native bottom tab bar and dark `#000000` UI.
- **Google Account Login (OAuth 2.0):** Secure **Continue with Google** login using Google's official sign-in flow, with signed `HttpOnly` session cookies and Gmail owner-lock so only your account can access your chats.
- **1-Click Connect & Disconnect:**
  - **WhatsApp:** Link via QR code or 8-digit phone pairing code (`@whiskeysockets/baileys`). Disconnect anytime without wiping your session, or **Unlink** to clear credentials.
  - **Instagram DMs:** Official Meta Messaging Webhook (`/api/instagram/webhook`).
- **Selected Friends Only:** Defaults to `allowlist` mode so only contacts you enable receive auto-replies.
- **Multilingual & Shortcut Ready:** Understands English, Hindi/Hinglish, Telugu/Tenglish, and common texting shortcuts.

## Quick Start

```bash
npm install
npm start
```

Open `http://localhost:3847` in your browser (or via an HTTPS tunnel such as `npx cloudflared tunnel --url http://localhost:3847` to install and use from your phone anywhere).

## Run Tests

```bash
npm test
```


## Link For Installing (for both on mobiles and laptops)
```bash
https://chatagent-vf4t.onrender.com
```
