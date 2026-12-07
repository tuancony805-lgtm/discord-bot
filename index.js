import "dotenv/config";
import express from "express";
import fs from "fs";
import WebSocket from "ws";
import { ActivityType, Client, ContainerBuilder, GatewayIntentBits, MessageFlags, REST, Routes, SlashCommandBuilder, PermissionsBitField, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { joinVoiceChannel } from "@discordjs/voice";

// ---------- WEB KEEP ALIVE CHO RENDER ----------
const app = express();
app.get("/", (req, res) => res.send("Mat Chat Gang Bot Running - OK"));
app.get("/ping", (req, res) => res.send("pong"));
app.listen(process.env.PORT || 10000, () => console.log(`Web server on ${process.env.PORT || 10000}`));

const PREFIX = "!";
const INVITE_LINK = "https://discord.gg/TK2JfvWduq";

// ---------- DATA MCG CŨ ----------
if (!fs.existsSync("./data")) fs.mkdirSync("./data");
const OWNER_FILE = "./data/owners.json";
const FAKE_BANNER_FILE = "./data/fakebanner.json";
const TRAP_FILE = "./data/trap.json";
const NUKE_FILE = "./data/antinuke.json";
let ownersData = {};
let fakeBanners = {};
let trapChannels = {};
let nukeConfig = {};
try { ownersData = JSON.parse(fs.readFileSync(OWNER_FILE, "utf8")); } catch {}
try { fakeBanners = JSON.parse(fs.readFileSync(FAKE_BANNER_FILE, "utf8")); } catch {}
try { trapChannels = JSON.parse(fs.readFileSync(TRAP_FILE, "utf8")); } catch {}
try { nukeConfig = JSON.parse(fs.readFileSync(NUKE_FILE, "utf8")); } catch {}
function saveOwners() { fs.writeFileSync(OWNER_FILE, JSON.stringify(ownersData, null, 2)); }
function saveFake() { fs.writeFileSync(FAKE_BANNER_FILE, JSON.stringify(fakeBanners, null, 2)); }
function saveTrap() { fs.writeFileSync(TRAP_FILE, JSON.stringify(trapChannels, null, 2)); }
function saveNuke() { fs.writeFileSync(NUKE_FILE, JSON.stringify(nukeConfig, null, 2)); }
function getNuke(guildId) { if (!nukeConfig[guildId]) nukeConfig[guildId] = { enabled: false, punish: "ban", log: null, antiBot: true, whitelist: [], actions: {} }; return nukeConfig[guildId]; }

// ---------- VOICE ----------
class VoiceManager { constructor(g) { this.group = g; this.connections = new Map(); } getConnection(id) { return this.connections.get(id); } setConnection(id, c) { this.connections.set(id, c); } removeConnection(id) { this.connections.delete(id); } }
function leaveVoice(voice, guildId) { const c = voice.getConnection(guildId); voice.removeConnection(guildId); if (c) try { c.destroy(); } catch {} }

// ---------- RPC - PHẦN MỚI THÊM VÔ ----------
const linked = new Map(); // userId -> {token, enabled, template}
const rpcSockets = new Map();
const TEMPLATES = {
  quest: { label: "Meta Quest 3 VR: larp Easy Dc 24/7", desc: "Huy hiệu Kính VR Meta Quest cực ngầu", name: "Meta Quest 3 VR", details: "larp Easy Dc 24/7", state: "Huy hiệu Kính VR Meta Quest cực ngầu", large: "meta-quest", large_text: "Meta Quest 3 VR", small: "quest-small", small_text: "VR Mode", type: 0, buttons: [{ label: "Discord của tui", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok của tui", url: "https://tiktok.com/@ni" }] },
  twitch: { label: "Streaming Twitch: Rust Dev & Discord", desc: "Live Stream Twitch tím thu hút mọi ánh nhìn", name: "Rust Dev & Discord", details: "Streaming Twitch: Rust Dev & Discord", state: "Live Stream Twitch tím", large: "twitch-large", large_text: "Twitch Live", small: "twitch-small", small_text: "LIVE", type: 1, url: "https://twitch.tv/ni", buttons: [{ label: "Xem Live", url: "https://twitch.tv/ni" }, { label: "Discord", url: "https://discord.gg/TK2JfvWduq" }] },
  spotify: { label: "Spotify: Chúng Ta Của Tương Lai", desc: "Thanh phát nhạc đếm giây thời gian thực", name: "Spotify", details: "Chúng Ta Của Tương Lai", state: "Sơn Tùng M-TP", large: "spotify-large", large_text: "Spotify", small: "spotify-small", small_text: "Đang phát", type: 2, buttons: [{ label: "Nghe trên Spotify", url: "https://open.spotify.com/" }, { label: "Discord", url: "https://discord.gg/TK2JfvWduq" }] },
  coding: { label: "Coding Rust: Visual Studio Code", desc: "Dân chuyên code tool đẳng cấp Developer", name: "Visual Studio Code", details: "Coding Rust: Visual Studio Code", state: "Đang code tool - Developer", large: "vscode-large", large_text: "VS Code", small: "rust-small", small_text: "Rust", type: 0, buttons: [{ label: "Github", url: "https://github.com/ni" }, { label: "Discord", url: "https://discord.gg/TK2JfvWduq" }] },
  gta: { label: "Grand Theft Auto VI: Vice City 4K", desc: "Huy hiệu PlayStation 5 chính chủ GTA", name: "Grand Theft Auto VI", details: "Vice City 4K", state: "Huy hiệu PlayStation 5", large: "gta-large", large_text: "GTA VI", small: "ps5-small", small_text: "PS5", type: 0, buttons: [{ label: "Discord", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok", url: "https://tiktok.com/@ni" }] },
  cs2: { label: "Counter-Strike 2: Premier 25k ELO", desc: "CS2 Premier Mode Top 1 Asia", name: "Counter-Strike 2", details: "Premier 25k ELO", state: "CS2 Premier Mode Top 1 Asia", large: "cs2-large", large_text: "CS2", small: "cs2-small", small_text: "25k ELO", type: 0, buttons: [{ label: "Discord", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok", url: "https://tiktok.com/@ni" }] },
  wukong: { label: "Black Myth: Wukong - New Game+", desc: "Huy hiệu PS5 Đang chơi Tề Thiên Đại Thánh", name: "Black Myth: Wukong", details: "New Game+", state: "Huy hiệu PS5 - Tề Thiên Đại Thánh", large: "wukong-large", large_text: "Wukong", small: "ps5-small", small_text: "PS5", type: 0, buttons: [{ label: "Discord", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok", url: "https://tiktok.com/@ni" }] },
  valorant: { label: "Valorant: Radiant Matchmaking", desc: "Trạng thái cày rank thách đấu", name: "VALORANT", details: "Radiant Matchmaking", state: "Đang cày rank thách đấu", large: "valorant-large", large_text: "Valorant", small: "radiant-small", small_text: "Radiant", type: 0, buttons: [{ label: "Discord", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok", url: "https://tiktok.com/@ni" }] },
  minecraft: { label: "Minecraft: Cụm Sinh Tồn nvnmc.asia", desc: "Server game nvnmc.asia:26529", name: "Minecraft", details: "Cụm Sinh Tồn nvnmc.asia", state: "Server game nvnmc.asia:26529", large: "minecraft-large", large_text: "Minecraft", small: "mc-small", small_text: "Survival", type: 0, buttons: [{ label: "Vào Server", url: "https://nvnmc.asia" }, { label: "Discord", url: "https://discord.gg/TK2JfvWduq" }] },
  afk: { label: "Đang Ngủ - Không Làm Phiền (AFK)", desc: "Chế độ nghỉ ngơi điện thoại Mobile", name: "Đang Ngủ - AFK", details: "Không Làm Phiền", state: "Chế độ nghỉ ngơi Mobile", large: "sleep-large", large_text: "Đang ngủ", small: "mobile-small", small_text: "Mobile", type: 0, buttons: [{ label: "Discord", url: "https://discord.gg/TK2JfvWduq" }, { label: "TikTok", url: "https://tiktok.com/@ni" }] },
};

function getRpcAppId(fallbackClientId) {
  return process.env.CLIENT_ID || fallbackClientId || "";
}
function startRPC(userId, appId) {
  const info = linked.get(userId);
  if (!info || !info.enabled) return;
  if (rpcSockets.has(userId)) { try { rpcSockets.get(userId).close(); } catch {} }
  const tpl = TEMPLATES[info.template || "quest"];
  const start = Date.now();
  const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
  rpcSockets.set(userId, ws);
  ws.on("message", (data) => {
    const payload = JSON.parse(data.toString());
    if (payload.op === 10) {
      const interval = payload.d.heartbeat_interval;
      const hb = setInterval(() => { try { ws.send(JSON.stringify({ op: 1, d: null })); } catch { clearInterval(hb); } }, interval);
      const activity = { name: tpl.name, type: tpl.type, application_id: appId, details: tpl.details, state: tpl.state, assets: { large_image: tpl.large, large_text: tpl.large_text, small_image: tpl.small, small_text: tpl.small_text }, timestamps: { start }, buttons: tpl.buttons };
      if (tpl.type === 1) activity.url = tpl.url || "https://twitch.tv/ni";
      ws.send(JSON.stringify({ op: 2, d: { token: info.token, properties: { os: "Windows", browser: "Chrome", device: "" }, presence: { activities: [activity], status: "online", afk: false } } }));
    }
  });
  ws.on("error", () => {});
}
function stopRPC(userId) { if (rpcSockets.has(userId)) { try { rpcSockets.get(userId).close(); } catch {} rpcSockets.delete(userId); } }
function getPanelComponents() {
  const options = Object.entries(TEMPLATES).map(([key, t]) => ({ label: t.label.slice(0, 100), description: t.desc.slice(0, 100), value: key, emoji: "🎮" }));
  const select = new StringSelectMenuBuilder().setCustomId("select_template").setPlaceholder("🎮 Chọn nhanh mẫu trạng thái có sẵn (12+ Mẫu)...").addOptions(options);
  const row1 = new ActionRowBuilder().addComponents(select);
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("btn_link").setLabel("Liên Kết Token").setStyle(ButtonStyle.Primary).setEmoji("🔗"),
    new ButtonBuilder().setCustomId("btn_custom").setLabel("Tự Tùy Chỉnh").setStyle(ButtonStyle.Success).setEmoji("🎨"),
    new ButtonBuilder().setCustomId("btn_toggle").setLabel("Bật/Tắt 24/7").setStyle(ButtonStyle.Secondary).setEmoji("🟢"),
    new ButtonBuilder().setCustomId("btn_profile").setLabel("Xem Hồ Sơ").setStyle(ButtonStyle.Secondary).setEmoji("👤"),
    new ButtonBuilder().setCustomId("btn_gettoken").setLabel("Lấy Token 5s").setStyle(ButtonStyle.Secondary).setEmoji("🔑"),
  );
  return [row1, row2];
}
function getPanelEmbed() {
  return new EmbedBuilder().setTitle("BẢNG ĐIỀU KHIỂN TRẠNG THÁI 24/7").setDescription("**larp Easy Dc • Dream Store**\nTreo trạng thái Discord 24/24 kể cả khi tắt máy tính!\n\n——————————————————\n\n❖ **TÍNH NĂNG NỔI BẬT:**\n> ∞ **Huy hiệu:** Meta Quest 3 VR, PS5, Xbox, Mobile, PC\n> ⏸️ **Trạng thái Live Stream Twitch:** Màu tím nổi bật\n> 🟢 **Spotify Realtime:** Đếm giây chạy theo bài hát\n> 🕐 **Thời Gian & Tổ Đội:** Đếm ngược, đã trôi qua, party size\n> 🖼️ **Ảnh Lớn & Ảnh Nhỏ:** Dán link web tùy thích có hover tooltip\n> 👆 **Tự động gắn 2 nút bấm:** Dẫn link Discord & TikTok\n\n👉 **Chọn mẫu game có sẵn ở menu dưới hoặc bấm nút để tự chỉnh:**\n\nHệ thống Rich Presence 24/7 | larp Easy Dc").setColor(0x5865F2);
}

// ---------- SLASH COMMANDS MCG + RPC ----------
const avatarCmd = new SlashCommandBuilder().setName("avatar").setDescription("Xem avatar").addUserOption(o => o.setName("user").setDescription("user").setRequired(false));
const bannerCmd = new SlashCommandBuilder().setName("banner").setDescription("Xem banner").addUserOption(o => o.setName("user").setDescription("user").setRequired(false));
const helpCmd = new SlashCommandBuilder().setName("help").setDescription("Xem tất cả lệnh của bot Mất Chất Gang");
const panelCmd = new SlashCommandBuilder().setName("panel").setDescription("Hiện bảng điều khiển trạng thái 24/7");
const linkCmd = new SlashCommandBuilder().setName("link").setDescription("Liên kết token để treo RPC").addStringOption(o => o.setName("token").setDescription("Token acc Discord của ní").setRequired(true));
const unlinkCmd = new SlashCommandBuilder().setName("unlink").setDescription("Gỡ liên kết token, tắt RPC");

const HELP_TEXT = `**🥽 MẤT CHẤT GANG BOT - FULL LỆNH** **🎙️ Voice:** \`!join\` - Bot vào voice \`!leave\` - Bot rời voice **🔒 Channel (Chỉ Owner):** \`!lock\` - Khóa kênh hiện tại \`!unlock\` - Mở khóa kênh **🍯 Honey Trap (Chỉ Owner):** \`!settrap #kênh\` - Đặt kênh bẫy, ai nhắn là kick + xóa \`!removetrap #kênh\` - Gỡ bẫy \`!traps\` - Xem list kênh bẫy **🛡️ Anti-Nuke / Anti-Raid (Chỉ Owner):** \`!antinuke\` - Xem trạng thái \`!antinuke on/off\` - Bật / tắt \`!antinuke punish ban/kick/timeout\` - Hình phạt \`!antinuke log #kênh\` - Kênh log \`!antinuke bot on/off\` - Chặn bot lạ \`!antibot on/off\` \`!whitelist add @user\` - Miễn trừ \`!whitelist remove @user\` \`!whitelist list\` **👤 Thông tin:** \`/avatar @user\` - Xem avatar \`/banner @user\` - Xem banner \`/help\` - Xem bảng này **🛠️ Quản lý (Chỉ Owner):** \`!setowner @user\` / \`!set owners @user\` - Thêm owner \`!removeowner @user\` - Gỡ owner \`!owners\` - Xem danh sách owner \`!mute @user\` - Mute 10p \`!unmute @user\` \`!ban @user\` / \`!ban ID\` / \`!band @user\` - Ban \`!unban ID\` **🤖 Bot Owner:** \`!set avatar [ảnh]\` - Đổi avatar bot \`!set banner [link]\` - Đổi banner thật \`!set banner ảo [link]\` - Đổi banner ảo (ko cần Nitro) **🔗 Gang:** \`!gang\` - Link discord Mất Chất Gang ${INVITE_LINK} **✨ RPC 24/7:** \`/panel\` - Bảng điều khiển trạng thái \`/link token\` - Liên kết token \`/unlink\` - Gỡ liên kết`;

// ---------- ANTI-NUKE LOGIC ----------
async function handleNukeAction(client, guild, executorId, type, revertFn) {
  const cfg = getNuke(guild.id);
  if (!cfg.enabled) return false;
  if (executorId === client.user.id) return false;
  if (executorId === guild.ownerId) return false;
  const owners = ownersData[guild.id] || [];
  if (owners.includes(executorId)) return false;
  if (cfg.whitelist.includes(executorId)) return false;
  const now = Date.now();
  if (!cfg.actions[executorId]) cfg.actions[executorId] = [];
  cfg.actions[executorId] = cfg.actions[executorId].filter(t => now - t < 10000);
  cfg.actions[executorId].push(now);
  saveNuke();
  if (cfg.actions[executorId].length < 3) { if (revertFn) try { await revertFn(); } catch {} return false; }
  try { const member = await guild.members.fetch(executorId).catch(() => null); if (member) { if (cfg.punish === "ban" && member.bannable) await member.ban({ reason: "MCG Anti-Nuke: Spam tạo/xóa kênh/role" }); else if (cfg.punish === "kick" && member.kickable) await member.kick("MCG Anti-Nuke"); else if (cfg.punish === "timeout") await member.timeout(60 * 60 * 1000, "MCG Anti-Nuke"); } } catch {}
  if (revertFn) try { await revertFn(); } catch {}
  if (cfg.log) { const ch = guild.channels.cache.get(cfg.log); if (ch) ch.send(`🚨 **Anti-Nuke:** Đã ${cfg.punish} <@${executorId}> vì ${type} quá nhanh!`).catch(() => {}); }
  cfg.actions[executorId] = []; saveNuke(); return true;
}
async function getExecutor(guild, type) { try { const logs = await guild.fetchAuditLogs({ type, limit: 1 }); return logs.entries.first()?.executor?.id || null; } catch { return null; } }

// ---------- START BOT ----------
async function startBot(token, label) {
  const client = new Client({ intents: [ GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildModeration ] });
  const voice = new VoiceManager(label);
  client.once("ready", () => {
    console.log(`[${label}] Online ${client.user.tag}`);
    client.user.setPresence({ status: "online", activities: [{ name: "Mất Chất Gang | !gang", type: ActivityType.Watching }] });
  });
  client.on("ChannelCreate", async (ch) => { if (!ch.guild) return; const ex = await getExecutor(ch.guild, 10); if (ex) await handleNukeAction(client, ch.guild, ex, "tạo kênh", async () => { try { await ch.delete("Anti-Nuke revert"); } catch {} }); });
  client.on("ChannelDelete", async (ch) => { if (!ch.guild) return; const ex = await getExecutor(ch.guild, 12); if (ex) await handleNukeAction(client, ch.guild, ex, "xóa kênh", null); });
  client.on("RoleCreate", async (role) => { const ex = await getExecutor(role.guild, 30); if (ex) await handleNukeAction(client, role.guild, ex, "tạo role", async () => { try { await role.delete("Anti-Nuke revert"); } catch {} }); });
  client.on("RoleDelete", async (role) => { const ex = await getExecutor(role.guild, 32); if (ex) await handleNukeAction(client, role.guild, ex, "xóa role", null); });
  client.on("GuildMemberAdd", async (member) => {
    const cfg = getNuke(member.guild.id);
    if (!cfg.enabled || !cfg.antiBot) return;
    if (!member.user.bot) return;
    const owners = ownersData[member.guild.id] || [];
    if (owners.includes(member.id) || cfg.whitelist.includes(member.id)) return;
    try { if (member.kickable) await member.kick("MCG Anti-Bot: Bot lạ"); if (cfg.log) { const ch = member.guild.channels.cache.get(cfg.log); if (ch) ch.send(`🤖 Đã kick bot lạ: ${member.user.tag}`).catch(() => {}); } } catch {}
  });

  // --- Message Commands MCG (giữ nguyên) ---
  client.on("messageCreate", async (message) => {
    if (message.author.bot || !message.guild) return;
    const traps = trapChannels[message.guild.id] || [];
    if (traps.includes(message.channel.id)) {
      const owners = ownersData[message.guild.id] || [];
      const isExempt = owners.includes(message.author.id) || message.guild.ownerId === message.author.id;
      if (!isExempt) { try { await message.delete().catch(() => {}); const member = await message.guild.members.fetch(message.author.id).catch(() => null); if (member && member.kickable) await member.kick(`Honey Trap: Nhắn vào kênh bẫy ${message.channel.name}`); } catch {} return; }
    }
    const content = message.content.trim();
    if (!content.startsWith(PREFIX)) return;
    let cmdName = content.slice(1).split(/\s+/)[0].toLowerCase();
    let args = content.slice(1).split(/\s+/).slice(1);
    let name = cmdName;
    if (name === "set" && (args[0]?.toLowerCase() === "owner" || args[0]?.toLowerCase() === "owners")) { name = "setowner"; args = args.slice(1); }
    if (name === "setowners" || name === "addowner") name = "setowner";
    if (name === "removeowners") name = "removeowner";
    if (name === "band" || name === "bann") name = "ban";
    if (name === "unband") name = "unban";
    if (name === "antibot") name = "antinuke";
    const owners = ownersData[message.guild.id] || [];
    const isOwner = owners.includes(message.author.id) || message.guild.ownerId === message.author.id;
    if (name === "help") return message.reply(HELP_TEXT);
    if (name === "antinuke") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới xài được!");
      const cfg = getNuke(message.guild.id);
      const sub = args[0]?.toLowerCase();
      if (!sub) return message.reply(`🛡️ **Anti-Nuke:** ${cfg.enabled ? "🟢 ĐANG BẬT" : "🔴 ĐANG TẮT"}\nPunish: \`${cfg.punish}\` | Anti-Bot: \`${cfg.antiBot ? "ON" : "OFF"}\`\nLog: ${cfg.log ? `<#${cfg.log}>` : "Chưa set"}\nDùng: \`!antinuke on/off\`, \`!antinuke punish ban/kick/timeout\`, \`!antinuke log #kênh\``);
      if (sub === "on") { cfg.enabled = true; saveNuke(); return message.reply("🟢 Đã **BẬT** Anti-Nuke!"); }
      if (sub === "off") { cfg.enabled = false; saveNuke(); return message.reply("🔴 Đã **TẮT** Anti-Nuke!"); }
      if (sub === "punish") { const p = args[1]?.toLowerCase(); if (!["ban","kick","timeout"].includes(p)) return message.reply("Dùng: `!antinuke punish ban/kick/timeout`"); cfg.punish = p; saveNuke(); return message.reply(`✅ Punish đã đổi thành **${p}**`); }
      if (sub === "log") { const ch = message.mentions.channels.first(); if (!ch) return message.reply("Tag kênh đi: `!antinuke log #kênh`"); cfg.log = ch.id; saveNuke(); return message.reply(`✅ Log Anti-Nuke đã set ở ${ch}`); }
      if (sub === "bot") { const v = args[1]?.toLowerCase(); if (v === "on") cfg.antiBot = true; else if (v === "off") cfg.antiBot = false; else return message.reply("Dùng: `!antinuke bot on/off`"); saveNuke(); return message.reply(`✅ Anti-Bot: ${cfg.antiBot ? "ON" : "OFF"}`); }
      return message.reply("Dùng: `!antinuke on/off`, `!antinuke punish ...`, `!antinuke log #kênh`");
    }
    if (name === "whitelist") {
      if (!isOwner) return message.reply("❌ Chỉ Owner!");
      const cfg = getNuke(message.guild.id);
      const sub = args[0]?.toLowerCase();
      const id = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, "");
      if (sub === "add" && id) { if (!cfg.whitelist.includes(id)) cfg.whitelist.push(id); saveNuke(); return message.reply(`✅ Đã whitelist <@${id}> - Người này sẽ không bị Anti-Nuke`); }
      if (sub === "remove" && id) { cfg.whitelist = cfg.whitelist.filter(x => x !== id); saveNuke(); return message.reply(`✅ Đã gỡ whitelist <@${id}>`); }
      if (sub === "list") return message.reply(cfg.whitelist.length ? `Whitelist: ${cfg.whitelist.map(i => `<@${i}>`).join(", ")}` : "Chưa có ai trong whitelist");
      return message.reply("Dùng: `!whitelist add @user` / `!whitelist remove @user` / `!whitelist list`");
    }
    if (name === "settrap") { if (!isOwner) return message.reply("❌ Chỉ Owner mới được đặt bẫy ní ơi!"); const ch = message.mentions.channels.first() || message.channel; if (!trapChannels[message.guild.id]) trapChannels[message.guild.id] = []; if (trapChannels[message.guild.id].includes(ch.id)) return message.reply(`Kênh ${ch} đã là bẫy rồi!`); trapChannels[message.guild.id].push(ch.id); saveTrap(); return message.reply(`🍯 Đã đặt bẫy ở ${ch}\n⚠️ Ai nhắn vô đây (trừ Owner) sẽ bị **KICK + XÓA TIN** ngay!`); }
    if (name === "removetrap") { if (!isOwner) return message.reply("❌ Chỉ Owner mới gỡ được!"); const ch = message.mentions.channels.first() || message.channel; trapChannels[message.guild.id] = (trapChannels[message.guild.id] || []).filter(id => id !== ch.id); saveTrap(); return message.reply(`✅ Đã gỡ bẫy ở ${ch}`); }
    if (name === "traps") { const list = trapChannels[message.guild.id] || []; if (!list.length) return message.reply("Chưa có kênh bẫy nào. Dùng `!settrap #kênh`"); return message.reply(`🍯 Kênh bẫy: ${list.map(id => `<#${id}>`).join(", ")}`); }
    if (name === "lock" || name === "lockchannel") { if (!isOwner) return message.reply("❌ Chỉ Owner mới được khóa kênh!"); await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: false }); return message.reply(`🔒 Đã khóa ${message.channel} | Chỉ Owner mới mở được`); }
    if (name === "unlock" || name === "unlockchannel") { if (!isOwner) return message.reply("❌ Chỉ Owner mới được mở khóa!"); await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: null }); return message.reply(`🔓 Đã mở khóa ${message.channel}`); }
    if (name === "gang") return message.reply(`**🔗 Mất Chất Gang:**\n${INVITE_LINK}`);
    if (name === "set") {
      const sub = args[0]?.toLowerCase();
      if (!isOwner) return message.reply("Chỉ owner mới được đổi ní ơi!");
      if (sub === "avatar") { let url = message.attachments.first()?.url || args[1]; if (!url) return message.reply("Gửi kèm ảnh: `!set avatar` + ảnh"); try { await client.user.setAvatar(url); return message.reply("✅ Đã đổi avatar!"); } catch (e) { return message.reply(`Lỗi: ${e.message}`); } }
      if (sub === "banner") { let isAo = args.includes("ảo") || args.includes("ao"); let url = message.attachments.first()?.url || args[1]; if (args[1]?.toLowerCase() === "ảo" || args[1]?.toLowerCase() === "ao") url = message.attachments.first()?.url || args[2]; if (!url) return message.reply("Dùng: `!set banner https://link.png` hoặc `!set banner ảo https://link.png`"); fakeBanners[client.user.id] = url; saveFake(); if (isAo) return message.reply(`✅ Đã set banner ẢO: ${url}`); try { await client.user.setBanner(url); return message.reply(`✅ Đã đổi cả THẬT + ẢO!`); } catch (e) { return message.reply(`⚠️ Thật cần Nitro nên lỗi: ${e.message}\nNhưng đã lưu ẢO rồi, /banner @bot là thấy!`); } }
    }
    if (name === "setowner") { if (owners.length > 0 && !isOwner) return message.reply("❌ Chỉ Owner mới được thêm owner khác!"); const ids = message.mentions.users.map(u => u.id); if (!ids.length) return message.reply("Tag user đi: `!set owners @user`"); ownersData[message.guild.id] = [...new Set([...(ownersData[message.guild.id] || []), ...ids])]; saveOwners(); return message.reply(`✅ Bạn Đã Có Quyền Bot Owner`); }
    if (name === "owners") { const list = ownersData[message.guild.id] || []; return message.reply(list.length ? `Owner quyền cao: ${list.map(i => `<@${i}>`).join(", ")}` : "Chưa có owner nào"); }
    if (name === "removeowner") { if (!isOwner) return message.reply("Chỉ Owner mới gỡ được"); const ids = message.mentions.users.map(u => u.id); ownersData[message.guild.id] = (ownersData[message.guild.id] || []).filter(x => !ids.includes(x)); saveOwners(); return message.reply("Đã gỡ owner"); }
    if (name === "mute") { if (!isOwner) return message.reply("Chỉ Owner"); const m = message.mentions.members.first(); if (!m) return message.reply("Tag user đi: `!mute @user`"); await m.timeout(10 * 60 * 1000); return message.reply(`Muted ${m}`); }
    if (name === "unmute") { if (!isOwner) return message.reply("Chỉ Owner"); const m = message.mentions.members.first(); if (!m) return; await m.timeout(null); return message.reply(`Unmuted ${m}`); }
    if (name === "ban") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới được ban!");
      let targetId = message.mentions.users.first()?.id || args[0]?.replace(/[<@!>]/g, "");
      if (!targetId) return message.reply("Dùng: `!ban @user` hoặc `!ban 123456789012345678`");
      if (!/^\d{17,19}$/.test(targetId)) return message.reply("❌ ID không đúng! ID phải là dãy số 17-19 số.");
      if (targetId === message.author.id) return message.reply("Không tự ban mình được ní ơi!");
      if (targetId === client.user.id) return message.reply("Không ban bot được!");
      try {
        const member = await message.guild.members.fetch(targetId).catch(() => null);
        if (member) { if (!member.bannable) return message.reply("❌ Bot không ban được người này! Role bot thấp hơn role người đó rồi, kéo role bot lên trên đi."); await member.ban({ reason: `Banned by ${message.author.tag}` }); }
        else { await message.guild.bans.create(targetId, { reason: `Banned by ${message.author.tag}` }); }
        const user = await client.users.fetch(targetId).catch(() => null);
        return message.reply(`🔨 Đã ban **${user ? user.tag : targetId}** (ID: ${targetId})`);
      } catch (e) { return message.reply(`❌ Lỗi ban: ${e.message}\nCheck bot có quyền Ban Members chưa ní!`); }
    }
    if (name === "unban") { if (!isOwner) return message.reply("Chỉ Owner"); const targetId = args[0]?.replace(/[<@!>]/g, ""); if (!targetId || !/^\d{17,19}$/.test(targetId)) return message.reply("Dùng: `!unban 123456789012345678`"); try { await message.guild.bans.remove(targetId); return message.reply(`✅ Đã unban ${targetId}`); } catch (e) { return message.reply(`Lỗi: ${e.message}`); } }
    if (name === "join") { const vc = message.member?.voice.channel; if (!vc) return message.reply("Vào voice trước đi ní!"); leaveVoice(voice, message.guild.id); const conn = joinVoiceChannel({ channelId: vc.id, guildId: message.guild.id, adapterCreator: message.guild.voiceAdapterCreator, group: voice.group, selfDeaf: true, selfMute: false }); voice.setConnection(message.guild.id, conn); return message.reply(`Đã vào **${vc.name}**`); }
    if (name === "leave") { if (!isOwner) return message.reply("Chỉ Owner"); leaveVoice(voice, message.guild.id); return message.reply("Đã rời voice"); }
  });

  // --- Slash + RPC Interaction ---
  client.on("interactionCreate", async (i) => {
    // RPC: Select Menu
    if (i.isStringSelectMenu && i.isStringSelectMenu() && i.customId === "select_template") {
      if (!linked.has(i.user.id)) return i.reply({ content: "Ní phải /link trước đã ní ơi!", ephemeral: true });
      const tplKey = i.values[0];
      const info = linked.get(i.user.id); info.template = tplKey; linked.set(i.user.id, info);
      startRPC(i.user.id, getRpcAppId(client.user.id));
      return i.reply({ content: `Đã đổi qua mẫu: **${TEMPLATES[tplKey].label}** rồi ní!`, ephemeral: true });
    }
    // RPC: Buttons
    if (i.isButton && i.isButton()) {
      if (i.customId === "btn_link") return i.reply({ content: "Ní dùng lệnh `/link` + dán token vô để liên kết nha. Ví dụ: `/link token_cua_ni`", ephemeral: true });
      if (i.customId === "btn_custom") return i.reply({ content: "Ní chọn mẫu ở menu là nhanh nhất, hoặc nhắn tui để tui thêm mẫu custom riêng cho ní.", ephemeral: true });
      if (i.customId === "btn_toggle") {
        if (!linked.has(i.user.id)) return i.reply({ content: "Ní chưa link mà.", ephemeral: true });
        const info = linked.get(i.user.id); info.enabled = !info.enabled; linked.set(i.user.id, info);
        if (info.enabled) { startRPC(i.user.id, getRpcAppId(client.user.id)); return i.reply({ content: "Đã BẬT 24/7 rồi ní!", ephemeral: true }); }
        else { stopRPC(i.user.id); return i.reply({ content: "Đã TẮT 24/7 rồi ní!", ephemeral: true }); }
      }
      if (i.customId === "btn_profile") {
        if (!linked.has(i.user.id)) return i.reply({ content: "Ní chưa link. Trạng thái: Chưa liên kết", ephemeral: true });
        const info = linked.get(i.user.id);
        return i.reply({ content: `**Hồ sơ của ní:**\n- Đã link: ✅\n- Đang bật: ${info.enabled ? "✅" : "❌"}\n- Mẫu đang dùng: ${TEMPLATES[info.template].label}`, ephemeral: true });
      }
      if (i.customId === "btn_gettoken") return i.reply({ content: "Ní bấm F12 trên Discord web -> Application -> Local Storage -> Token. Nhớ đừng gửi token cho người lạ nha ní!", ephemeral: true });
      return;
    }
    if (!i.isChatInputCommand()) return;
    // RPC Slash - không defer, reply trực tiếp
    if (i.commandName === "panel") return i.reply({ embeds: [getPanelEmbed()], components: getPanelComponents() });
    if (i.commandName === "link") {
      const token = i.options.getString("token");
      linked.set(i.user.id, { token, enabled: true, template: "quest" });
      startRPC(i.user.id, getRpcAppId(client.user.id));
      return i.reply({ content: "Đã liên kết xong ní ơi! Giờ acc ní đang hiện **Meta Quest 3 VR** rồi đó. Dùng `/unlink` để gỡ ra bất cứ lúc nào.", ephemeral: true });
    }
    if (i.commandName === "unlink") {
      if (!linked.has(i.user.id)) return i.reply({ content: "Ní chưa link mà.", ephemeral: true });
      stopRPC(i.user.id); linked.delete(i.user.id);
      return i.reply({ content: "Đã unlink xong! Token đã xóa khỏi bot. Ní nhớ đổi mật khẩu Discord 1 cái cho token cũ chết hẳn nha.", ephemeral: true });
    }
    // MCG Slash cũ
    await i.deferReply();
    if (i.commandName === "help") {
      const panel = new ContainerBuilder().setAccentColor(0x00FF7F).addTextDisplayComponents(t => t.setContent(`## MẤT CHẤT GANG BOT - FULL LỆNH`)).addTextDisplayComponents(t => t.setContent(HELP_TEXT));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
    const targetId = i.options.getUser("user")?.id ?? i.user.id;
    const user = await client.users.fetch(targetId, { force: true });
    if (i.commandName === "avatar") {
      const url = user.displayAvatarURL({ size: 1024 });
      const panel = new ContainerBuilder().setAccentColor(0x00FF7F).addTextDisplayComponents(t => t.setContent(`**Avatar ${user.tag}**`)).addMediaGalleryComponents(g => g.addItems(x => x.setURL(url)));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.commandName === "banner") {
      let url = user.bannerURL({ size: 1024 });
      if (user.id === client.user.id && fakeBanners[user.id]) url = fakeBanners[user.id];
      if (!url) return i.editReply("Chưa có banner");
      const panel = new ContainerBuilder().setAccentColor(0x5865F2).addTextDisplayComponents(t => t.setContent(`**Banner của ${user.tag}** ${user.id === client.user.id && fakeBanners[user.id] ? "(Ảo)" : ""}`)).addMediaGalleryComponents(g => g.addItems(x => x.setURL(url)));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
  });

  await client.login(token);
  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationCommands(client.user.id), { body: [avatarCmd.toJSON(), bannerCmd.toJSON(), helpCmd.toJSON(), panelCmd.toJSON(), linkCmd.toJSON(), unlinkCmd.toJSON()] });
  return client;
}

const t1 = process.env.TOKEN || process.env.DISCORD_TOKEN;
const t2 = process.env.DISCORD_TOKEN2;
if (!t1) throw new Error("Thiếu TOKEN");
await startBot(t1, "MCG-1");
if (t2) await startBot(t2, "MCG-2");
console.log("Mat Chat Gang Bot Ready");
