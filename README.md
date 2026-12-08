# Personal AI Chat Twin (WhatsApp & Instagram)

A local web control panel that connects to your **WhatsApp** and **Instagram DMs** and replies to your friends **on your behalf like a normal human — or just like you**.

## Features

- **1-Click Connect & Disconnect**
  - **WhatsApp:** Scan a QR code directly inside the dashboard (via Baileys). Disconnect without unlinking (for fast 1-click reconnect later) or **Unlink Device** to wipe the session.
  - **Instagram DMs:** Built-in Meta Messaging Webhook (`/api/instagram/webhook`) with a 1-click Connect / Pause toggle and local DM simulator.
  - **Global Kill Switch:** Turn all auto-replies ON or OFF instantly from the top bar.
- **Safety & Human Controls**
  - **Auto-Pause on Manual Reply:** If you reply to a friend from your phone on WhatsApp, the AI automatically pauses for that friend (configurable minutes) so it never talks over you.
  - **Allowlist / Blocklist:** Reply to everyone, only selected friends, or everyone except specific contacts.
  - **Per-Chat Pause & Live Takeover:** Pause any conversation for 15 mins or indefinitely, or send manual replies straight from the Live Inbox.
- **Train "Talk Like Me"**
  - **Style & Persona:** Set your name, bio/current status, tone, lowercase mode, emoji level, typing delay, and multi-bubble text splitting.
  - **Few-Shot Examples & Bulk Chat Importer:** Add `Friend → You` pairs or paste WhatsApp exported chat snippets.
  - **Personal Knowledge Base:** Add facts/plans/rules retrieved automatically when relevant.
- **AI Providers:** Google Gemini API, OpenAI-compatible APIs (OpenAI, Groq, OpenRouter), Local Ollama, or built-in Demo Mode (no API key needed to test).

## Quick Start

```bash
npm install
npm start
```

Open `http://localhost:3847` in your browser.

## Run Tests

```bash
npm test
```
