import "dotenv/config";
import express from "express";
import fs from "fs";
import { ActivityType, Client, ContainerBuilder, GatewayIntentBits, MessageFlags, REST, Routes, SlashCommandBuilder } from "discord.js";
import { joinVoiceChannel } from "@discordjs/voice";

const app = express();
app.get("/", (req, res) => res.send("Mat Chat Gang Bot Running - OK"));
app.get("/ping", (req, res) => res.send("pong"));
app.listen(process.env.PORT || 10000, () => console.log(`Web server on ${process.env.PORT || 10000}`));

const PREFIX = "!";
const INVITE_LINK = "https://discord.gg/TK2JfvWduq";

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

function getNuke(guildId) {
  if (!nukeConfig[guildId]) nukeConfig[guildId] = { enabled: false, punish: "ban", log: null, antiBot: true, whitelist: [], actions: {} };
  return nukeConfig[guildId];
}

class VoiceManager {
  constructor(g) { this.group = g; this.connections = new Map(); }
  getConnection(id) { return this.connections.get(id); }
  setConnection(id, c) { this.connections.set(id, c); }
  removeConnection(id) { this.connections.delete(id); }
}

function leaveVoice(voice, guildId) {
  const c = voice.getConnection(guildId);
  voice.removeConnection(guildId);
  if (c) try { c.destroy(); } catch {}
}

const avatarCmd = new SlashCommandBuilder().setName("avatar").setDescription("Xem avatar").addUserOption(o => o.setName("user").setDescription("user").setRequired(false));
const bannerCmd = new SlashCommandBuilder().setName("banner").setDescription("Xem banner").addUserOption(o => o.setName("user").setDescription("user").setRequired(false));
const helpCmd = new SlashCommandBuilder().setName("help").setDescription("Xem tất cả lệnh của bot Mất Chất Gang");
const uptimeCmd = new SlashCommandBuilder().setName("uptime").setDescription("Xem bot chạy được bao lâu rồi");

const HELP_TEXT = `**🥽 MẤT CHẤT GANG BOT - FULL LỆNH**
**🎙️ Voice:** \`!join\` - Bot vào voice \`!leave\` - Bot rời voice
**🔒 Kênh (Chỉ Owner):** \`!lock\` - Khóa kênh hiện tại \`!unlock\` - Mở khóa kênh
**🍯 Honey Trap (Chỉ Owner):** \`!settrap #kênh\` - Đặt kênh bẫy \`!removetrap #kênh\` - Gỡ bẫy \`!traps\` - Xem list kênh bẫy
**🛡️ Anti-Nuke (Chỉ Owner):** \`!antinuke\` - Xem trạng thái \`!antinuke on/off\` - Bật / tắt \`!antinuke punish ban/kick/timeout\` \`!antinuke log #kênh\` \`!antinuke bot on/off\` \`!whitelist add @user\` / \`!whitelist remove @user\` / \`!whitelist list\`
**👤 Thông tin:** \`/avatar @user\` - Xem avatar \`/banner @user\` - Xem banner \`/help\` - Xem bảng này \`/uptime\` - Xem bot chạy bao lâu rồi
**🛠️ Quản lý (Chỉ Owner):** \`!set owners @user\` - Thêm owner \`!removeowner @user\` - Gỡ owner \`!owners\` - Xem danh sách owner \`!mute @user\` - Mute 10p \`!unmute @user\` \`!ban @user\` / \`!ban ID\` - Ban cả tag và ID \`!unban ID\`
**🤖 Bot Owner:** \`!set avatar [ảnh]\` - Đổi avatar bot \`!set banner [link]\` - Đổi banner thật \`!set banner ảo [link]\` - Đổi banner ảo (không cần Nitro)
**🔗 Gang:** \`!gang\` - Link discord Mất Chất Gang ${INVITE_LINK}`;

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
  if (cfg.actions[executorId].length < 3) {
    if (revertFn) try { await revertFn(); } catch {}
    return false;
  }
  try {
    const member = await guild.members.fetch(executorId).catch(() => null);
    if (member) {
      if (cfg.punish === "ban" && member.bannable) await member.ban({ reason: "MCG Anti-Nuke" });
      else if (cfg.punish === "kick" && member.kickable) await member.kick("MCG Anti-Nuke");
      else if (cfg.punish === "timeout") await member.timeout(60 * 60 * 1000, "MCG Anti-Nuke");
    }
  } catch {}
  if (revertFn) try { await revertFn(); } catch {}
  if (cfg.log) {
    const ch = guild.channels.cache.get(cfg.log);
    if (ch) ch.send(`🚨 **Anti-Nuke:** Đã ${cfg.punish} <@${executorId}> vì ${type} quá nhanh!`).catch(() => {});
  }
  cfg.actions[executorId] = [];
  saveNuke();
  return true;
}

async function getExecutor(guild, type) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 1 });
    return logs.entries.first()?.executor?.id || null;
  } catch { return null; }
}

async function startBot(token, label) {
  console.log(`>>> [${label}] Đang chạy TOKEN:`, !!token);
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildModeration] });

  const voice = new VoiceManager(label);
  const onReady = () => {
    console.log(`[${label}] Online ${client.user.tag}`);
    try { client.user.setPresence({ status: "online", activities: [{ name: "Mất Chất Gang | !gang", type: ActivityType.Watching }] }); } catch {}
  };
  client.once("ready", onReady);
  client.once("clientReady", onReady);
  client.on("error", e => console.log(`[${label}] LỖI:`, e.message));

  client.on("ChannelCreate", async (ch) => {
    if (!ch.guild) return;
    const ex = await getExecutor(ch.guild, 10);
    if (ex) await handleNukeAction(client, ch.guild, ex, "tạo kênh", async () => { try { await ch.delete("Anti-Nuke revert"); } catch {} });
  });
  client.on("ChannelDelete", async (ch) => {
    if (!ch.guild) return;
    const ex = await getExecutor(ch.guild, 12);
    if (ex) await handleNukeAction(client, ch.guild, ex, "xóa kênh", null);
  });
  client.on("RoleCreate", async (role) => {
    const ex = await getExecutor(role.guild, 30);
    if (ex) await handleNukeAction(client, role.guild, ex, "tạo role", async () => { try { await role.delete("Anti-Nuke revert"); } catch {} });
  });
  client.on("RoleDelete", async (role) => {
    const ex = await getExecutor(role.guild, 32);
    if (ex) await handleNukeAction(client, role.guild, ex, "xóa role", null);
  });
  client.on("GuildMemberAdd", async (member) => {
    const cfg = getNuke(member.guild.id);
    if (!cfg.enabled || !cfg.antiBot) return;
    if (!member.user.bot) return;
    const owners = ownersData[member.guild.id] || [];
    if (owners.includes(member.id) || cfg.whitelist.includes(member.id)) return;
    try {
      if (member.kickable) await member.kick("MCG Anti-Bot: Bot lạ");
      if (cfg.log) {
        const ch = member.guild.channels.cache.get(cfg.log);
        if (ch) ch.send(`🤖 Đã kick bot lạ: ${member.user.tag}`).catch(() => {});
      }
    } catch {}
  });

  client.on("messageCreate", async (message) => {
    if (message.author.bot || !message.guild) return;
    const traps = trapChannels[message.guild.id] || [];
    if (traps.includes(message.channel.id)) {
      const owners = ownersData[message.guild.id] || [];
      const isExempt = owners.includes(message.author.id) || message.guild.ownerId === message.author.id;
      if (!isExempt) {
        try {
          await message.delete().catch(() => {});
          const member = await message.guild.members.fetch(message.author.id).catch(() => null);
          if (member && member.kickable) await member.kick(`Honey Trap: Nhắn vào kênh bẫy ${message.channel.name}`);
        } catch {}
        return;
      }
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
    if (name === "gang") return message.reply(`**🔗 Mất Chất Gang:**\n${INVITE_LINK}`);
    if (name === "uptime") {
      const up = process.uptime();
      const h = Math.floor(up / 3600);
      const m = Math.floor((up % 3600) / 60);
      const s = Math.floor(up % 60);
      return message.reply(`🟢 **Bot đang chạy ngon:** ${h} giờ ${m} phút ${s} giây\nHost: FadeHost - Không ngủ`);
    }
    if (name === "antinuke") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới xài được!");
      const cfg = getNuke(message.guild.id);
      const sub = args[0]?.toLowerCase();
      if (!sub) return message.reply(`🛡️ **Anti-Nuke:** ${cfg.enabled ? "🟢 ĐANG BẬT" : "🔴 ĐANG TẮT"}\nPunish: \`${cfg.punish}\` | Anti-Bot: \`${cfg.antiBot ? "ON" : "OFF"}\`\nLog: ${cfg.log ? `<#${cfg.log}>` : "Chưa set"}`);
      if (sub === "on") { cfg.enabled = true; saveNuke(); return message.reply("🟢 Đã **BẬT** Anti-Nuke!"); }
      if (sub === "off") { cfg.enabled = false; saveNuke(); return message.reply("🔴 Đã **TẮT** Anti-Nuke!"); }
      if (sub === "punish") {
        const p = args[1]?.toLowerCase();
        if (!["ban","kick","timeout"].includes(p)) return message.reply("Dùng: `!antinuke punish ban/kick/timeout`");
        cfg.punish = p; saveNuke(); return message.reply(`✅ Punish đã đổi thành **${p}**`);
      }
      if (sub === "log") {
        const ch = message.mentions.channels.first();
        if (!ch) return message.reply("Tag kênh đi: `!antinuke log #kênh`");
        cfg.log = ch.id; saveNuke(); return message.reply(`✅ Log Anti-Nuke đã set ở ${ch}`);
      }
      if (sub === "bot") {
        const v = args[1]?.toLowerCase();
        if (v === "on") cfg.antiBot = true;
        else if (v === "off") cfg.antiBot = false;
        else return message.reply("Dùng: `!antinuke bot on/off`");
        saveNuke(); return message.reply(`✅ Anti-Bot: ${cfg.antiBot ? "ON" : "OFF"}`);
      }
      return message.reply("Dùng: `!antinuke on/off`, `!antinuke punish ...`, `!antinuke log #kênh`");
    }
    if (name === "whitelist") {
      if (!isOwner) return message.reply("❌ Chỉ Owner!");
      const cfg = getNuke(message.guild.id);
      const sub = args[0]?.toLowerCase();
      const id = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, "");
      if (sub === "add" && id) { if (!cfg.whitelist.includes(id)) cfg.whitelist.push(id); saveNuke(); return message.reply(`✅ Đã whitelist <@${id}>`); }
      if (sub === "remove" && id) { cfg.whitelist = cfg.whitelist.filter(x => x !== id); saveNuke(); return message.reply(`✅ Đã gỡ whitelist <@${id}>`); }
      if (sub === "list") return message.reply(cfg.whitelist.length ? `Whitelist: ${cfg.whitelist.map(i => `<@${i}>`).join(", ")}` : "Chưa có ai trong whitelist");
      return message.reply("Dùng: `!whitelist add @user` / `!whitelist remove @user` / `!whitelist list`");
    }
    if (name === "settrap") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới được đặt bẫy!");
      const ch = message.mentions.channels.first() || message.channel;
      if (!trapChannels[message.guild.id]) trapChannels[message.guild.id] = [];
      if (trapChannels[message.guild.id].includes(ch.id)) return message.reply(`Kênh ${ch} đã là bẫy rồi!`);
      trapChannels[message.guild.id].push(ch.id); saveTrap();
      return message.reply(`🍯 Đã đặt bẫy ở ${ch}\n⚠️ Ai nhắn vô đây (trừ Owner) sẽ bị **KICK + XÓA TIN** ngay!`);
    }
    if (name === "removetrap") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới gỡ được!");
      const ch = message.mentions.channels.first() || message.channel;
      trapChannels[message.guild.id] = (trapChannels[message.guild.id] || []).filter(id => id !== ch.id); saveTrap();
      return message.reply(`✅ Đã gỡ bẫy ở ${ch}`);
    }
    if (name === "traps") {
      const list = trapChannels[message.guild.id] || [];
      if (!list.length) return message.reply("Chưa có kênh bẫy nào. Dùng `!settrap #kênh`");
      return message.reply(`🍯 Kênh bẫy: ${list.map(id => `<#${id}>`).join(", ")}`);
    }
    if (name === "lock" || name === "lockchannel") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới được khóa kênh!");
      await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: false });
      return message.reply(`🔒 Đã khóa ${message.channel}`);
    }
    if (name === "unlock" || name === "unlockchannel") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới được mở khóa!");
      await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: null });
      return message.reply(`🔓 Đã mở khóa ${message.channel}`);
    }
    if (name === "set") {
      const sub = args[0]?.toLowerCase();
      if (!isOwner) return message.reply("Chỉ owner mới được đổi ní ơi!");
      if (sub === "avatar") {
        let url = message.attachments.first()?.url || args[1];
        if (!url) return message.reply("Gửi kèm ảnh: `!set avatar` + ảnh");
        try { await client.user.setAvatar(url); return message.reply("✅ Đã đổi avatar!"); } catch (e) { return message.reply(`Lỗi: ${e.message}`); }
      }
      if (sub === "banner") {
        let isAo = args.includes("ảo") || args.includes("ao");
        let url = message.attachments.first()?.url || args[1];
        if (args[1]?.toLowerCase() === "ảo" || args[1]?.toLowerCase() === "ao") url = message.attachments.first()?.url || args[2];
        if (!url) return message.reply("Dùng: `!set banner https://link.png` hoặc `!set banner ảo https://link.png`");
        fakeBanners[client.user.id] = url; saveFake();
        if (isAo) return message.reply(`✅ Đã set banner ẢO: ${url}`);
        try { await client.user.setBanner(url); return message.reply(`✅ Đã đổi cả THẬT + ẢO!`); } catch (e) { return message.reply(`⚠️ Thật cần Nitro nên lỗi: ${e.message}\nNhưng đã lưu ẢO rồi, /banner @bot là thấy!`); }
      }
    }
    if (name === "setowner") {
      if (owners.length > 0 && !isOwner) return message.reply("❌ Chỉ Owner mới được thêm owner khác!");
      const ids = message.mentions.users.map(u => u.id);
      if (!ids.length) return message.reply("Tag user đi: `!set owners @user`");
      ownersData[message.guild.id] = [...new Set([...(ownersData[message.guild.id] || []), ...ids])]; saveOwners();
      return message.reply(`✅ Bạn Đã Có Quyền Bot Owner`);
    }
    if (name === "owners") {
      const list = ownersData[message.guild.id] || [];
      return message.reply(list.length ? `Owner quyền cao: ${list.map(i => `<@${i}>`).join(", ")}` : "Chưa có owner nào");
    }
    if (name === "removeowner") {
      if (!isOwner) return message.reply("Chỉ Owner mới gỡ được");
      const ids = message.mentions.users.map(u => u.id);
      ownersData[message.guild.id] = (ownersData[message.guild.id] || []).filter(x => !ids.includes(x)); saveOwners();
      return message.reply("Đã gỡ owner");
    }
    if (name === "mute") {
      if (!isOwner) return message.reply("Chỉ Owner");
      const m = message.mentions.members.first();
      if (!m) return message.reply("Tag user đi: `!mute @user`");
      await m.timeout(10 * 60 * 1000); return message.reply(`Muted ${m}`);
    }
    if (name === "unmute") {
      if (!isOwner) return message.reply("Chỉ Owner");
      const m = message.mentions.members.first();
      if (!m) return;
      await m.timeout(null); return message.reply(`Unmuted ${m}`);
    }
    if (name === "ban") {
      if (!isOwner) return message.reply("❌ Chỉ Owner mới được ban!");
      let targetId = message.mentions.users.first()?.id || args[0]?.replace(/[<@!>]/g, "");
      if (!targetId) return message.reply("Dùng: `!ban @user` hoặc `!ban 123456789012345678`");
      if (!/^\d{17,19}$/.test(targetId)) return message.reply("❌ ID không đúng! ID phải là dãy số 17-19 số.");
      if (targetId === message.author.id) return message.reply("Không tự ban mình được ní ơi!");
      if (targetId === client.user.id) return message.reply("Không ban bot được!");
      try {
        const member = await message.guild.members.fetch(targetId).catch(() => null);
        if (member) {
          if (!member.bannable) return message.reply("❌ Bot không ban được người này! Role bot thấp hơn role người đó rồi, kéo role bot lên trên đi.");
          await member.ban({ reason: `Banned by ${message.author.tag}` });
        } else { await message.guild.bans.create(targetId, { reason: `Banned by ${message.author.tag}` }); }
        const user = await client.users.fetch(targetId).catch(() => null);
        return message.reply(`🔨 Đã ban **${user ? user.tag : targetId}** (ID: ${targetId})`);
      } catch (e) { return message.reply(`❌ Lỗi ban: ${e.message}\nCheck bot có quyền Ban Members chưa ní!`); }
    }
    if (name === "unban") {
      if (!isOwner) return message.reply("Chỉ Owner");
      const targetId = args[0]?.replace(/[<@!>]/g, "");
      if (!targetId || !/^\d{17,19}$/.test(targetId)) return message.reply("Dùng: `!unban 123456789012345678`");
      try { await message.guild.bans.remove(targetId); return message.reply(`✅ Đã unban ${targetId}`); } catch (e) { return message.reply(`Lỗi: ${e.message}`); }
    }
    if (name === "join") {
      const vc = message.member?.voice.channel;
      if (!vc) return message.reply("Vào voice trước đi ní!");
      leaveVoice(voice, message.guild.id);
      const conn = joinVoiceChannel({ channelId: vc.id, guildId: message.guild.id, adapterCreator: message.guild.voiceAdapterCreator, group: voice.group, selfDeaf: true, selfMute: false });
      voice.setConnection(message.guild.id, conn);
      return message.reply(`Đã vào **${vc.name}**`);
    }
    if (name === "leave") {
      if (!isOwner) return message.reply("Chỉ Owner");
      leaveVoice(voice, message.guild.id);
      return message.reply("Đã rời voice");
    }
  });

  client.on("interactionCreate", async (i) => {
    if (!i.isChatInputCommand()) return;
    await i.deferReply();
    if (i.commandName === "uptime") {
      const up = process.uptime();
      const h = Math.floor(up / 3600);
      const m = Math.floor((up % 3600) / 60);
      const s = Math.floor(up % 60);
      return i.editReply(`🟢 **Bot đang chạy ngon:** ${h} giờ ${m} phút ${s} giây\nHost: FadeHost - Không ngủ`);
    }
    if (i.commandName === "help") {
      const panel = new ContainerBuilder().setAccentColor(0x00FF7F)
        .addTextDisplayComponents(t => t.setContent(`## MẤT CHẤT GANG BOT - FULL LỆNH`))
        .addTextDisplayComponents(t => t.setContent(HELP_TEXT));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
    const targetId = i.options.getUser("user")?.id ?? i.user.id;
    const user = await client.users.fetch(targetId, { force: true });
    if (i.commandName === "avatar") {
      const url = user.displayAvatarURL({ size: 1024 });
      const panel = new ContainerBuilder().setAccentColor(0x00FF7F)
        .addTextDisplayComponents(t => t.setContent(`**Avatar ${user.tag}**`))
        .addMediaGalleryComponents(g => g.addItems(x => x.setURL(url)));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
    if (i.commandName === "banner") {
      let url = user.bannerURL({ size: 1024 });
      if (user.id === client.user.id && fakeBanners[user.id]) url = fakeBanners[user.id];
      if (!url) return i.editReply("Chưa có banner");
      const panel = new ContainerBuilder().setAccentColor(0x5865F2)
        .addTextDisplayComponents(t => t.setContent(`**Banner của ${user.tag}** ${user.id === client.user.id && fakeBanners[user.id] ? '(Ảo)' : ''}`))
        .addMediaGalleryComponents(g => g.addItems(x => x.setURL(url)));
      return i.editReply({ components: [panel], flags: MessageFlags.IsComponentsV2 });
    }
  });

  console.log(`>>> [${label}] Đang login...`);
  try { await client.login(token); console.log(`>>> [${label}] Login gọi xong`); } catch (e) { console.log(`❌ [${label}] LOGIN LỖI:`, e.message); return null; }
  try {
    const rest = new REST().setToken(token);
    await rest.put(Routes.applicationCommands(client.user.id), { body: [avatarCmd.toJSON(), bannerCmd.toJSON(), helpCmd.toJSON(), uptimeCmd.toJSON()] });
    console.log(`>>> [${label}] Đăng ký slash xong`);
  } catch (e) { console.log(`⚠️ [${label}] Lỗi slash nhưng bot vẫn on:`, e.message); }
  return client;
}

const t1 = process.env.TOKEN || process.env.DISCORD_TOKEN || process.env.BOT_TOKEN;
const t2 = process.env.DISCORD_TOKEN2;
console.log(">>> TOKEN t1:", !!t1, "t2:", !!t2);
if (!t1) console.log("❌ Thiếu TOKEN");
else {
  try { await startBot(t1, "MCG-1"); } catch (e) { console.log("❌ startBot lỗi:", e.message); }
  if (t2) { try { await startBot(t2, "MCG-2"); } catch (e) { console.log("❌ MCG-2 lỗi:", e.message); } }
}
console.log("Mat Chat Gang Bot Ready");
