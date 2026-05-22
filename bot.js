// Discord Music Bot with yt-dlp
// Required dependencies (install with npm):
// npm install discord.js @discordjs/voice @discordjs/opus @snazzah/davey yt-dlp-wrap ffmpeg-static

const { Client, GatewayIntentBits } = require("discord.js");
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  entersState,
  VoiceConnectionStatus,
  StreamType,
} = require("@discordjs/voice");
const YTDlpWrap = require("yt-dlp-wrap").default;
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
  ],
});

const TOKEN = process.env.DISCORD_TOKEN; // set in .env

// Store active connections per guild
const connections = new Map();

// Initialize yt-dlp
const ytDlpWrap = new YTDlpWrap();

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);

  // Download yt-dlp binary if not present
  try {
    await YTDlpWrap.downloadFromGithub();
    console.log("yt-dlp ready");
  } catch (error) {
    console.log("yt-dlp already downloaded or error:", error.message);
  }

  // Register slash command
  const command = {
    name: "play",
    description: "Play a song from YouTube",
    options: [
      {
        name: "url",
        type: 3, // STRING type
        description: "YouTube URL",
        required: true,
      },
    ],
  };

  try {
    await client.application.commands.create(command);
    console.log("Slash command registered!");
  } catch (error) {
    console.error("Error registering command:", error);
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "play") {
    await interaction.deferReply();

    let url = interaction.options.getString("url");
    url = url.trim();

    console.log("Received URL:", url);

    // Check if user is in a voice channel
    const voiceChannel = interaction.member.voice.channel;
    if (!voiceChannel) {
      return interaction.editReply(
        "You need to be in a voice channel to play music!"
      );
    }

    try {
      // Get video info
      console.log("Getting video info...");
      const info = await ytDlpWrap.getVideoInfo(url);
      const title = info.title;
      console.log("Video title:", title);

      // Get direct audio URL
      console.log("Getting direct audio URL...");
      const audioUrl = await ytDlpWrap.execPromise([
        url,
        "-f",
        "bestaudio",
        "-g",
        "--no-playlist",
      ]);

      console.log("Audio URL obtained");

      // Join voice channel
      const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: interaction.guildId,
        adapterCreator: interaction.guild.voiceAdapterCreator,
      });

      connections.set(interaction.guildId, connection);

      // Wait for connection to be ready
      await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
      console.log("Voice connection ready");

      // Create audio player
      const player = createAudioPlayer();

      player.on(AudioPlayerStatus.Playing, () => {
        console.log("Audio player is now playing");
      });

      player.on(AudioPlayerStatus.Idle, () => {
        console.log("Audio finished playing");
        setTimeout(() => {
          const conn = connections.get(interaction.guildId);
          if (conn) {
            try {
              conn.destroy();
              connections.delete(interaction.guildId);
            } catch (e) {
              console.error("Error destroying connection:", e);
            }
          }
        }, 500);
      });

      player.on("error", (error) => {
        console.error("Player error:", error);
        const conn = connections.get(interaction.guildId);
        if (conn) {
          try {
            conn.destroy();
            connections.delete(interaction.guildId);
          } catch (e) {
            console.error("Error destroying connection:", e);
          }
        }
      });

      // Subscribe connection to player
      connection.subscribe(player);

      // Create audio stream using ffmpeg
      console.log("Creating audio stream with ffmpeg...");
      const ffmpeg = spawn(ffmpegPath, [
        "-i",
        audioUrl.trim(),
        "-analyzeduration",
        "0",
        "-loglevel",
        "0",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "pipe:1",
      ]);

      ffmpeg.on("error", (err) => {
        console.error("FFmpeg error:", err);
      });

      const resource = createAudioResource(ffmpeg.stdout, {
        inputType: StreamType.Raw,
      });

      // Play the resource
      player.play(resource);

      await interaction.editReply(`🎵 Now playing: **${title}**`);
    } catch (error) {
      console.error("Error playing audio:", error);
      console.error("Full error:", error.stack);
      await interaction.editReply(
        `An error occurred: ${error.message}\nPlease try again or use a different video.`
      );

      // Clean up on error
      const connection = connections.get(interaction.guildId);
      if (connection) {
        try {
          connection.destroy();
          connections.delete(interaction.guildId);
        } catch (e) {
          console.error("Error destroying connection:", e);
        }
      }
    }
  }
});

client.login(TOKEN);
