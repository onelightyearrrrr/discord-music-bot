# Discord Music Bot

Lightweight private Discord music bot for one home server. It uses slash commands, in-memory queue state, `yt-dlp` for YouTube resolution, and system `ffmpeg` for Discord-ready audio.

## Install On Debian LXC

These steps assume a fresh Debian LXC and install the bot into `/opt/discord-music-bot`.

### 1. Install System Packages

```sh
sudo apt update
sudo apt install -y curl ca-certificates git ffmpeg python3 python3-pip pipx
```

### 2. Install Node.js 22 LTS

```sh
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

### 3. Download The Bot From GitHub

```sh
sudo git clone https://github.com/onelightyearrrrr/discord-music-bot.git /opt/discord-music-bot
sudo chown -R "$USER":"$USER" /opt/discord-music-bot
cd /opt/discord-music-bot
```

### 4. Install Bot Dependencies

```sh
npm install
```

### 5. Configure Discord Settings

Copy the example environment file:

```sh
cp .env.example .env
nano .env
```

Fill in these values:

- `DISCORD_TOKEN`: bot token from the Discord Developer Portal
- `DISCORD_CLIENT_ID`: application/client ID
- `DISCORD_HOME_SERVER_ID`: your private Discord server ID
- `DISCORD_MUSIC_TEXT_CHANNEL_ID`: the one text channel where music commands are allowed
- `VOICE_CONNECTION_TIMEOUT_MS`: how long to wait for Discord voice to become ready, default `30000`
- `VOICE_DEBUG`: set to `true` only while diagnosing Discord voice connection issues
- `YTDLP_BINARY`: set to `/opt/discord-music-bot/.local/bin/yt-dlp` when running under systemd

For systemd installs, use this `yt-dlp` path:

```env
YTDLP_BINARY=/opt/discord-music-bot/.local/bin/yt-dlp
```

Keep this recommended setting on Debian LXC if Discord voice has trouble connecting. It is used by the systemd service because the service loads `.env` before starting Node:

```env
NODE_OPTIONS=--dns-result-order=ipv4first
```

### 6. Register Slash Commands

```sh
npm run register
```

Run this again whenever slash commands are added or changed.

### 7. Build And Test Run

```sh
npm run build
npm start
```

The bot should log in. In Discord, join a voice channel and run `/play` in the configured music text channel.

If you need to test with IPv4-first DNS manually, run:

```sh
NODE_OPTIONS=--dns-result-order=ipv4first npm start
```

Press `Ctrl+C` after the test.

### 8. Create A Service User

```sh
sudo useradd --system --home /opt/discord-music-bot --shell /usr/sbin/nologin discord-music-bot
sudo chown -R discord-music-bot:discord-music-bot /opt/discord-music-bot
```

Install `yt-dlp` for the same user that systemd will run as:

```sh
sudo -u discord-music-bot env HOME=/opt/discord-music-bot pipx install yt-dlp
```

Verify systemd will be able to find it:

```sh
sudo -u discord-music-bot env HOME=/opt/discord-music-bot PATH="/opt/discord-music-bot/.local/bin:$PATH" which yt-dlp
```

The command should print:

```sh
/opt/discord-music-bot/.local/bin/yt-dlp
```

### 9. Install The Systemd Service

```sh
sudo cp deploy/discord-music-bot.service /etc/systemd/system/discord-music-bot.service
sudo systemctl daemon-reload
sudo systemctl enable --now discord-music-bot
```

### 10. Check Logs

```sh
sudo systemctl status discord-music-bot
sudo journalctl -u discord-music-bot -f -o cat
```

### Updating Later

```sh
cd /opt/discord-music-bot
sudo systemctl stop discord-music-bot
sudo -u discord-music-bot git pull
sudo -u discord-music-bot npm install
sudo -u discord-music-bot npm run build
sudo systemctl start discord-music-bot
```

## Commands

- `/play query:<YouTube URL or search>`: plays now or adds one track to the queue
- `/queue`: shows the current track, loop state, and next queued tracks
- `/skip`: skips the current track and clears loop
- `/pause`: pauses the current track
- `/resume`: resumes the current track
- `/stop`: ends the music session and disconnects the bot
- `/loop`: toggles looping for the current track
