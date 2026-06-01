---
status: accepted
---

# Lightweight Debian LXC Runtime

The bot will run as a single Node.js TypeScript process inside a Debian LXC container on Proxmox, using system-installed `ffmpeg` and `yt-dlp` for audio handling and YouTube resolution. This keeps the runtime lightweight and avoids Docker, Lavalink, a database, and broad music frameworks until the project has a proven need for that extra operational weight.
