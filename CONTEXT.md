# Discord Music Bot

This context describes the language of a Discord bot that plays shared music in voice channels.

## Language

**Home Server**:
The single Discord server where v1 of the bot is intended to run.
_Avoid_: Guild, workspace, community

**Playback Request**:
A request from a Discord user to play YouTube music from a direct URL or search query. V1 resolves one Playback Request to at most one Track and does not accept playlists.
_Avoid_: Play command, song request

**Playback Response**:
A public message confirming that a Track is now playing or has been added to the Queue.
_Avoid_: Bot reply, status message

**Track**:
A single playable music item resolved from a Playback Request. V1 excludes livestreams and items longer than two hours.
_Avoid_: Song, video

**Queue**:
The ordered list of Tracks waiting to play in a Music Session. New Playback Requests join the Queue when a Track is already playing, the Queue only lives for the current bot process, v1 holds at most 25 Tracks, and duplicate Tracks are allowed.
_Avoid_: Playlist, backlog

**Queue Summary**:
A user-facing view of the current Track, Repeat state, and up to the next 10 queued Tracks in a Music Session.
_Avoid_: Full queue dump, playlist view

**Voice Channel**:
The Discord voice channel where a Music Session is heard by connected users.
_Avoid_: Room, call

**Music Text Channel**:
The configured Discord text channel where v1 music commands and public Playback Responses belong.
_Avoid_: Bot channel, command channel

**Channel Participant**:
A Discord user currently connected to the Voice Channel for a Music Session.
_Avoid_: Listener, member, audience

**Music Session**:
The bot's active music playback context for one Voice Channel in the Home Server, including the current Track and Queue.
_Avoid_: Player, stream

**Idle Session**:
A Music Session with no current Track and an empty Queue, kept briefly so Channel Participants can add another Track before the bot disconnects.
_Avoid_: Empty player, waiting room

**Playback Control**:
A request from a Channel Participant to change a Music Session, such as skipping, pausing, resuming, or stopping playback.
_Avoid_: Admin action, DJ command

**User Error**:
A private user-facing problem caused by the command context, such as requesting playback without being connected to a Voice Channel or using a music command outside the Music Text Channel.
_Avoid_: Failure, exception, crash

**Resolution Failure**:
A user-facing problem where a Playback Request cannot be resolved to a playable Track. The Music Session stays unchanged when this happens.
_Avoid_: Download error, extraction crash

**Stop**:
A Playback Control that ends the Music Session by stopping the current Track, clearing the Queue, clearing Repeat, and disconnecting the bot from the Voice Channel.
_Avoid_: Quit, leave, kill

**Pause**:
A Playback Control that temporarily suspends the current Track while preserving the Music Session and Queue.
_Avoid_: Stop, mute, hold

**Repeat**:
A Playback Control that toggles repeated playback of the current Track within the active Music Session.
_Avoid_: Loop, replay, duplicate

**Skip**:
A Playback Control that moves the Music Session past the current Track and clears Repeat.
_Avoid_: Next, jump
