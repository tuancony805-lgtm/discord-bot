import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ActivityType,
  AuditLogEvent,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  PermissionsBitField,
  REST,
  Routes,
  SlashCommandBuilder,
} from "discord.js";
import { joinVoiceChannel } from "@discordjs/voice";

// -----------------------------------------------------------------------------
// Render health check
// -----------------------------------------------------------------------------
const app = express();
app.get("/", (_req, res) => res.status(200).send("Mat Chat Gang Bot Running - OK"));
app.get("/ping", (_req, res) => res.status(200).send("pong"));
const PORT = Number(process.env.PORT) || 10000;
app.listen(PORT, "0.0.0.0", () => console.log(`[WEB] Health server listening on ${PORT}`));

// -----------------------------------------------------------------------------
// Configuration and persistent JSON storage
// On Render, set DATA_DIR to the mount path of a Persistent Disk (e.g. /var/data).
// -----------------------------------------------------------------------------
const PREFIX = process.env.PREFIX || "!";
const INVITE_LINK = process.env.INVITE_LINK || "https://discord.gg/TK2JfvWduq";
const DATA_DIR = process.env.DATA_DIR || path.resolve("./data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const FILES = {
  owners: path.join(DATA_DIR, "owners.json"),
  fakeBanners: path.join(DATA_DIR, "fakebanner.json"),
  traps: path.join(DATA_DIR, "trap.json"),
  antinuke: path.join(DATA_DIR, "antinuke.json"),
  whitelist: path.join(DATA_DIR, "whitelist.json"),
};

function loadJson(file, fallback = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch (error) {
    if (error.code !== "ENOENT") console.error(`[DATA] Cannot read ${path.basename(file)}:`, error.message);
    return fallback;
  }
}

function saveJson(file, data) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(temp, file);
}

const ownersData = loadJson(FILES.owners);
const fakeBanners = loadJson(FILES.fakeBanners);
const trapChannels = loadJson(FILES.traps);
const antinukeData = loadJson(FILES.antinuke);
const whitelistData = loadJson(FILES.whitelist);
// Owner login sessions are intentionally in-memory and expire automatically.
// Configure OWNER_PASSWORD in Render Environment; never hardcode it in this file.
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || "";
const OWNER_SESSION_TTL_MS = 30 * 60 * 1000;
const ownerSessions = new Map();
function hasOwnerSession(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const expiresAt = ownerSessions.get(key);
  if (!expiresAt || expiresAt <= Date.now()) {
    ownerSessions.delete(key);
    return false;
  }
  return true;
}
const saveOwners = () => saveJson(FILES.owners, ownersData);
const saveFake = () => saveJson(FILES.fakeBanners, fakeBanners);
const saveTrap = () => saveJson(FILES.traps, trapChannels);
const saveAntinuke = () => saveJson(FILES.antinuke, antinukeData);
const saveWhitelist = () => saveJson(FILES.whitelist, whitelistData);

const DEFAULT_ANTI = Object.freeze({
  enabled: true,
  antiBotInvite: true,
  antiWebhook: true,
  antiMassMention: true,
  banLimit: 3,
  kickLimit: 3,
  channelLimit: 3,
  roleLimit: 3,
  webhookLimit: 2,
  timeWindow: 10000,
  punish: "ban",
  logChannel: null,
});

function getAnti(guildId) {
  const current = antinukeData[guildId] || {};
  const merged = { ...DEFAULT_ANTI, ...current };
  // Clamp values so a damaged/old config cannot disable rate limiting accidentally.
  for (const key of ["banLimit", "kickLimit", "channelLimit", "roleLimit", "webhookLimit"]) {
    const n = Number(merged[key]);
    merged[key] = Number.isFinite(n) ? Math.max(1, Math.min(100, Math.floor(n))) : DEFAULT_ANTI[key];
  }
  const windowMs = Number(merged.timeWindow);
  merged.timeWindow = Number.isFinite(windowMs) ? Math.max(1000, Math.min(60000, windowMs)) : DEFAULT_ANTI.timeWindow;
  if (!["ban", "kick", "timeout"].includes(merged.punish)) merged.punish = "ban";
  antinukeData[guildId] = merged;
  return merged;
}

function isOwner(guild, userId) {
  return guild.ownerId === userId || (ownersData[guild.id] || []).includes(userId);
}

function isWhitelisted(guild, userId) {
  return isOwner(guild, userId) || (whitelistData[guild.id] || []).includes(userId);
}

function canManageProtection(member) {
  return Boolean(member?.permissions?.has(PermissionsBitField.Flags.ManageMessages));
}

function getLogChannel(guild) {
  const configuredId = getAnti(guild.id).logChannel;
  const botMember = guild.members.me;
  if (!botMember) return guild.systemChannel;
  if (configuredId) {
    const configured = guild.channels.cache.get(configuredId);
    if (configured?.isTextBased() && configured.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages)) return configured;
  }
  return guild.channels.cache.find((channel) =>
    channel.isTextBased() && /log|anti/i.test(channel.name) &&
    channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages)
  ) || guild.systemChannel;
}

async function sendLog(guild, content) {
  try {
    const channel = getLogChannel(guild);
    if (channel?.isTextBased()) await channel.send({ content, allowedMentions: { parse: [] } });
  } catch (error) {
    console.warn(`[LOG] Could not send log in ${guild.id}: ${error.message}`);
  }
}

// -----------------------------------------------------------------------------
// Anti-Nuke helpers
// Audit-log entries are matched to the affected target, not merely the newest
// entry. A short retry accounts for Discord's audit-log propagation delay.
// -----------------------------------------------------------------------------
const actionTracker = new Map();
function trackAction(guildId, userId, type, limit, windowMs) {
  const key = `${guildId}:${userId}:${type}`;
  const now = Date.now();
  const recent = (actionTracker.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
  recent.push(now);
  actionTracker.set(key, recent);
  return recent.length >= limit;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function findAuditEntry(guild, auditType, targetId, maxAgeMs = 12000) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const logs = await guild.fetchAuditLogs({ type: auditType, limit: 6 });
      const entry = logs.entries.find((item) =>
        (!targetId || item.target?.id === targetId) && Date.now() - item.createdTimestamp <= maxAgeMs
      );
      if (entry) return entry;
    } catch (error) {
      console.warn(`[AUDIT] ${guild.id}: ${error.message}`);
      return null;
    }
    if (attempt < 2) await wait(450);
  }
  return null;
}

async function punishNuker(guild, userId, reason) {
  const cfg = getAnti(guild.id);
  if (!userId || isWhitelisted(guild, userId)) return;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    await sendLog(guild, `🛡️ Anti-Nuke phát hiện <@${userId}> nhưng không thể lấy thành viên để xử lý. Lý do: ${reason}`);
    return;
  }
  try {
    if (cfg.punish === "ban") {
      if (!member.bannable) throw new Error("Bot không đủ quyền ban hoặc role bot thấp hơn người này");
      await member.ban({ reason: `Anti-Nuke: ${reason}` });
    } else if (cfg.punish === "kick") {
      if (!member.kickable) throw new Error("Bot không đủ quyền kick hoặc role bot thấp hơn người này");
      await member.kick(`Anti-Nuke: ${reason}`);
    } else {
      if (!member.moderatable) throw new Error("Bot không đủ quyền timeout hoặc role bot thấp hơn người này");
      await member.timeout(60 * 60 * 1000, `Anti-Nuke: ${reason}`);
    }
    await sendLog(guild, `🛡️ **ANTI-NUKE** Đã ${cfg.punish} <@${userId}>. Lý do: ${reason}`);
  } catch (error) {
    await sendLog(guild, `⚠️ Anti-Nuke phát hiện <@${userId}> nhưng xử lý thất bại: ${error.message}. Lý do: ${reason}`);
  }
}

async function processRateLimit(guild, executorId, type, limit, reason) {
  if (!executorId || isWhitelisted(guild, executorId)) return;
  const cfg = getAnti(guild.id);
  if (trackAction(guild.id, executorId, type, limit, cfg.timeWindow)) {
    await punishNuker(guild, executorId, `${reason} trong ${cfg.timeWindow / 1000}s`);
  }
}

// -----------------------------------------------------------------------------
// Voice connections are kept separate for each bot instance.
// -----------------------------------------------------------------------------
class VoiceManager {
  constructor(group) {
    this.group = group;
    this.connections = new Map();
  }
  get(guildId) { return this.connections.get(guildId); }
  set(guildId, connection) { this.connections.set(guildId, connection); }
  remove(guildId) { this.connections.delete(guildId); }
}
function leaveVoice(voice, guildId) {
  const connection = voice.get(guildId);
  voice.remove(guildId);
  try { connection?.destroy(); } catch {}
}

// -----------------------------------------------------------------------------
// Slash commands
// -----------------------------------------------------------------------------
const slashCommands = [
  new SlashCommandBuilder().setName("avatar").setDescription("Xem avatar người dùng")
    .addUserOption((option) => option.setName("user").setDescription("Người dùng cần xem").setRequired(false)),
  new SlashCommandBuilder().setName("banner").setDescription("Xem banner người dùng")
    .addUserOption((option) => option.setName("user").setDescription("Người dùng cần xem").setRequired(false)),
  new SlashCommandBuilder().setName("help").setDescription("Xem danh sách lệnh của Mất Chất Gang Bot"),
].map((command) => command.toJSON());

function makeHelpText() {
  return [
    "**MẤT CHẤT GANG BOT — DANH SÁCH LỆNH**",
    `Prefix: \`${PREFIX}\``,
    "",
    "**🎙️ Voice**",
    "`!join` — Bot vào voice của bạn | `!leave` — Bot rời voice",
    "",
    "**🛡️ Anti-Nuke / Anti-Raid (Owner)**",
    "`!antinuke` — Xem trạng thái | `!antinuke on/off` — Bật/tắt",
    "`!antinuke punish ban/kick/timeout` — Chọn hình phạt",
    "`!antinuke log #kênh` — Chọn kênh log",
    "`!antinuke bot on/off` — Chặn link mời bot và bot lạ",
    "`!antinuke webhook on/off` — Bật/tắt bảo vệ webhook",
    "`!antinuke mention on/off` — Bật/tắt chống spam tag",
    "`!antinuke window 10` — Cửa sổ phát hiện (giây, 1–60)",
    "`!whitelist add/remove/list @user` — Quản lý whitelist",
    "",
    "**🔒 Channel (Owner)**",
    "`!lock` — Khóa kênh | `!unlock` — Mở khóa",
    "",
    "**🍯 Honey Trap (Owner)**",
    "`!settrap #kênh` — Đặt bẫy | `!removetrap #kênh` — Gỡ bẫy | `!traps` — Xem bẫy",
    "",
    "**👤 Quản lý (Owner)**",
    "`!ownerlogin <mật_khẩu>` — Đăng nhập Owner (phiên 30 phút) | `!ownerlogout` — Đăng xuất",
    "`!setowners @user` — Thêm Owner | `!removeowner @user` — Gỡ Owner | `!owners` — Danh sách",
    "`!mute @user` / `!unmute @user` — Timeout / gỡ timeout",
    "`!ban @user/ID` / `!unban ID` — Ban / unban",
    "",
    "**🤖 Bot**",
    "`!set avatar` — Đổi avatar bot | `!set banner [ảo] URL` — Đổi banner",
    "`/avatar [user]` | `/banner [user]` | `/help`",
    "`!gang` — Link Discord Mất Chất Gang",
    INVITE_LINK,
  ].join("\n");
}

async function downloadImage(url) {
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error("URL ảnh không hợp lệ");
  const response = await fetch(parsed, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Không tải được ảnh (HTTP ${response.status})`);
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.startsWith("image/")) throw new Error("Link phải trỏ trực tiếp tới file ảnh");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 8 * 1024 * 1024) throw new Error("Ảnh quá lớn (tối đa 8 MB)");
  return buffer;
}

async function startBot(token, label) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildWebhooks,
    ],
  });
  const voice = new VoiceManager(label);

  client.on("error", (error) => console.error(`[${label}] Discord client error:`, error));
  client.on("shardError", (error) => console.error(`[${label}] Gateway shard error:`, error));
  client.once("ready", () => {
    console.log(`[${label}] Online as ${client.user.tag}`);
    client.user.setPresence({
      status: "online",
      activities: [{ name: "Mất Chất Gang | !help", type: ActivityType.Watching }],
    });
  });

  // Ban: only count a matching audit-log target.
  client.on("guildBanAdd", async (ban) => {
    const cfg = getAnti(ban.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(ban.guild, executorId)) return;
    await processRateLimit(ban.guild, executorId, "ban", cfg.banLimit, `Ban hàng loạt (${cfg.banLimit} lần)`);
  });

  // MemberRemove also fires when someone leaves voluntarily; only count it if
  // Discord has a recent MemberKick audit entry for that exact member.
  client.on("guildMemberRemove", async (member) => {
    const cfg = getAnti(member.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(member.guild, AuditLogEvent.MemberKick, member.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(member.guild, executorId)) return;
    await processRateLimit(member.guild, executorId, "kick", cfg.kickLimit, `Kick hàng loạt (${cfg.kickLimit} lần)`);
  });

  client.on("channelDelete", async (channel) => {
    if (!channel.guild) return;
    const cfg = getAnti(channel.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(channel.guild, executorId)) return;
    await processRateLimit(channel.guild, executorId, "channelDelete", cfg.channelLimit, `Xóa kênh (${cfg.channelLimit} lần)`);
  });

  client.on("channelCreate", async (channel) => {
    if (!channel.guild) return;
    const cfg = getAnti(channel.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(channel.guild, executorId)) return;
    const hit = trackAction(channel.guild.id, executorId, "channelCreate", cfg.channelLimit, cfg.timeWindow);
    if (hit) {
      await channel.delete("Anti-Nuke: tạo kênh hàng loạt").catch(() => {});
      await punishNuker(channel.guild, executorId, `Tạo quá nhiều kênh (${cfg.channelLimit} lần trong ${cfg.timeWindow / 1000}s)`);
    }
  });

  client.on("roleDelete", async (role) => {
    const cfg = getAnti(role.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(role.guild, AuditLogEvent.RoleDelete, role.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(role.guild, executorId)) return;
    await processRateLimit(role.guild, executorId, "roleDelete", cfg.roleLimit, `Xóa role (${cfg.roleLimit} lần)`);
  });

  client.on("roleCreate", async (role) => {
    const cfg = getAnti(role.guild.id);
    if (!cfg.enabled) return;
    const entry = await findAuditEntry(role.guild, AuditLogEvent.RoleCreate, role.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(role.guild, executorId)) return;
    if (role.permissions.has(PermissionsBitField.Flags.Administrator)) {
      await role.delete("Anti-Nuke: role Administrator không được phép").catch(() => {});
      await sendLog(role.guild, `🛡️ Đã chặn role Administrator **${role.name}** được tạo bởi <@${executorId}>.`);
      await punishNuker(role.guild, executorId, "Tạo role có quyền Administrator");
      return;
    }
    await processRateLimit(role.guild, executorId, "roleCreate", cfg.roleLimit, `Tạo role (${cfg.roleLimit} lần)`);
  });

  // Remove only newly-added roles that grant Administrator, not all member roles.
  client.on("guildMemberUpdate", async (oldMember, newMember) => {
    const cfg = getAnti(newMember.guild.id);
    if (!cfg.enabled) return;
    const oldRoleIds = new Set(oldMember.roles.cache.keys());
    const newlyAddedAdminRoles = newMember.roles.cache.filter((role) =>
      !oldRoleIds.has(role.id) && role.permissions.has(PermissionsBitField.Flags.Administrator)
    );
    if (!newlyAddedAdminRoles.size) return;
    const entry = await findAuditEntry(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
    const executorId = entry?.executor?.id;
    if (!executorId || executorId === client.user.id || isWhitelisted(newMember.guild, executorId)) return;
    await newMember.roles.remove(newlyAddedAdminRoles, "Anti-Nuke: gỡ role Administrator vừa được cấp").catch(() => {});
    await punishNuker(newMember.guild, executorId, `Cấp role Administrator cho ${newMember.user.tag}`);
  });

  // Only delete the exact webhook identified by the matching audit-log entry.
  client.on("webhookUpdate", async (channel) => {
    if (!channel.guild) return;
    const cfg = getAnti(channel.guild.id);
    if (!cfg.enabled || !cfg.antiWebhook) return;
    const logs = await channel.guild.fetchAuditLogs({ type: AuditLogEvent.WebhookCreate, limit: 5 }).catch(() => null);
    const entry = logs?.entries.find((item) =>
      item.extra?.channel?.id === channel.id && Date.now() - item.createdTimestamp < 12000
    );
    if (!entry?.executor?.id || !entry.target?.id) return;
    const executorId = entry.executor.id;
    if (executorId === client.user.id || isWhitelisted(channel.guild, executorId)) return;
    const webhooks = await channel.fetchWebhooks().catch(() => null);
    const suspiciousWebhook = webhooks?.get(entry.target.id);
    if (suspiciousWebhook) await suspiciousWebhook.delete("Anti-Nuke: webhook được tạo bởi người không được phép").catch(() => {});
    const hit = trackAction(channel.guild.id, executorId, "webhookCreate", cfg.webhookLimit, cfg.timeWindow);
    await sendLog(channel.guild, `🛡️ Đã phát hiện thao tác tạo webhook tại ${channel} bởi <@${executorId}>${suspiciousWebhook ? " và đã xóa webhook đó" : ""}.`);
    if (hit) await punishNuker(channel.guild, executorId, `Tạo webhook liên tục (${cfg.webhookLimit} lần trong ${cfg.timeWindow / 1000}s)`);
  });

  // A bot join is only acted on when the inviter can be identified and is not
  // trusted. Unknown audit-log attribution is logged, not blindly punished.
  client.on("guildMemberAdd", async (member) => {
    if (!member.user.bot || member.id === client.user.id) return;
    const cfg = getAnti(member.guild.id);
    if (!cfg.enabled || !cfg.antiBotInvite) return;
    const entry = await findAuditEntry(member.guild, AuditLogEvent.BotAdd, member.id);
    const executorId = entry?.executor?.id;
    if (!executorId) {
      await sendLog(member.guild, `⚠️ Bot mới **${member.user.tag}** vừa vào nhưng không xác định được người mời. Vui lòng kiểm tra audit log.`);
      return;
    }
    if (isWhitelisted(member.guild, executorId)) return;
    await member.kick("Anti Bot Invite: người mời không nằm trong Owner/Whitelist").catch(() => {});
    await sendLog(member.guild, `🤖 Đã kick bot **${member.user.tag}** vì được mời bởi <@${executorId}> không nằm trong whitelist.`);
  });

  client.on("messageCreate", async (message) => {
    if (!message.guild || message.author.bot) return;
    const cfg = getAnti(message.guild.id);
    const trusted = isWhitelisted(message.guild, message.author.id) || canManageProtection(message.member);

    if (cfg.enabled && cfg.antiBotInvite && !trusted) {
      const contentLower = message.content.toLowerCase();
      const hasBotOAuth = /discord(?:app)?\.com\/oauth2\/authorize|discord\.com\/oauth2\/authorize/.test(contentLower);
      if (hasBotOAuth && /(?:scope=|permissions=|client_id=)/.test(contentLower)) {
        await message.delete().catch(() => {});
        const warning = await message.channel.send({ content: `❌ <@${message.author.id}> Không được gửi link mời bot ở đây!`, allowedMentions: { users: [message.author.id] } }).catch(() => null);
        if (warning) setTimeout(() => warning.delete().catch(() => {}), 5000);
        return;
      }
    }

    if (cfg.enabled && cfg.antiMassMention && !trusted) {
      const massMention = message.mentions.users.size >= 5 || message.mentions.roles.size >= 3 || message.mentions.everyone;
      if (massMention) {
        await message.delete().catch(() => {});
        const member = message.member;
        if (member?.moderatable) await member.timeout(5 * 60 * 1000, "Anti Mass Mention").catch(() => {});
        const warning = await message.channel.send({ content: `⚠️ <@${message.author.id}> Spam tag, đã xử lý theo Anti-Mass-Mention.`, allowedMentions: { users: [message.author.id] } }).catch(() => null);
        if (warning) setTimeout(() => warning.delete().catch(() => {}), 5000);
        return;
      }
    }

    const traps = trapChannels[message.guild.id] || [];
    if (traps.includes(message.channel.id) && !isWhitelisted(message.guild, message.author.id)) {
      await message.delete().catch(() => {});
      const member = await message.guild.members.fetch(message.author.id).catch(() => null);
      if (member?.kickable) await member.kick(`Honey Trap: nhắn vào kênh bẫy ${message.channel.name}`).catch(() => {});
      return;
    }

    const content = message.content.trim();
    if (!content.startsWith(PREFIX)) return;
    const parts = content.slice(PREFIX.length).trim().split(/\s+/).filter(Boolean);
    let name = (parts.shift() || "").toLowerCase();
    let args = parts;
    // Keep the original `!set owner(s) @user` syntax as an alias.
    if (name === "set" && ["owner", "owners"].includes((args[0] || "").toLowerCase())) {
      name = "setowner";
      args = args.slice(1);
    }
    const owner = isOwner(message.guild, message.author.id);
    const mentionIds = message.mentions.users.map((user) => user.id);
    const mentionedChannel = message.mentions.channels.first();

    try {
      // Aliases retained from the original bot.
      const command = ({ "anti-nuke": "antinuke", setowners: "setowner", addowner: "setowner", removeowners: "removeowner", band: "ban", bann: "ban", unband: "unban", lockchannel: "lock", unlockchannel: "unlock" })[name] || name;

      if (command === "ownerlogin") {
        if (!owner) return message.reply("❌ Chỉ Guild Owner hoặc Owner đã được cấp mới có thể đăng nhập!");
        if (!OWNER_PASSWORD) return message.reply("⚠️ Bot chưa được cấu hình OWNER_PASSWORD trong Render Environment.");
        const supplied = args.join(" ");
        // Delete the command message so the password is not left visible in channel history.
        await message.delete().catch(() => {});
        if (!supplied) return message.channel.send(`Dùng: \`${PREFIX}ownerlogin <mật_khẩu>\``);
        if (supplied !== OWNER_PASSWORD) return message.channel.send("❌ Mật khẩu Owner không đúng!");
        ownerSessions.set(`${message.guild.id}:${message.author.id}`, Date.now() + OWNER_SESSION_TTL_MS);
        return message.channel.send("✅ Đăng nhập Owner thành công! Phiên đăng nhập có hiệu lực 30 phút. Bây giờ dùng `!setowners @user`.");
      }
      if (command === "ownerlogout") {
        ownerSessions.delete(`${message.guild.id}:${message.author.id}`);
        return message.reply("✅ Đã đăng xuất phiên Owner.");
      }

      if (command === "help") return message.reply({ content: makeHelpText(), allowedMentions: { parse: [] } });
      if (command === "gang") return message.reply(`**🔗 Mất Chất Gang:**\n${INVITE_LINK}`);

      if (command === "antinuke") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được chỉnh Anti-Nuke!");
        const cfgNow = getAnti(message.guild.id);
        const sub = (args[0] || "status").toLowerCase();
        if (["status", "info"].includes(sub)) {
          return message.reply(`**🛡️ ANTI-NUKE: ${cfgNow.enabled ? "BẬT" : "TẮT"}**\nBan: ${cfgNow.banLimit} | Kick: ${cfgNow.kickLimit} | Kênh: ${cfgNow.channelLimit} | Role: ${cfgNow.roleLimit} | Webhook: ${cfgNow.webhookLimit}\nCửa sổ: ${cfgNow.timeWindow / 1000}s | Hình phạt: ${cfgNow.punish}\nBot invite: ${cfgNow.antiBotInvite ? "BẬT" : "TẮT"} | Webhook: ${cfgNow.antiWebhook ? "BẬT" : "TẮT"} | Mass mention: ${cfgNow.antiMassMention ? "BẬT" : "TẮT"}\nDùng: \`${PREFIX}antinuke on/off\`, \`${PREFIX}antinuke punish ban/kick/timeout\`, \`${PREFIX}antinuke log #kênh\``);
        }
        if (sub === "on" || sub === "off") {
          cfgNow.enabled = sub === "on"; saveAntinuke();
          return message.reply(`✅ Anti-Nuke đã ${cfgNow.enabled ? "BẬT" : "TẮT"}.`);
        }
        if (sub === "punish") {
          const value = (args[1] || "").toLowerCase();
          if (!["ban", "kick", "timeout"].includes(value)) return message.reply(`Dùng: \`${PREFIX}antinuke punish ban/kick/timeout\``);
          cfgNow.punish = value; saveAntinuke();
          return message.reply(`✅ Hình phạt Anti-Nuke: **${value}**`);
        }
        if (sub === "log") {
          if (!mentionedChannel?.isTextBased()) return message.reply(`Tag kênh log: \`${PREFIX}antinuke log #kênh\``);
          cfgNow.logChannel = mentionedChannel.id; saveAntinuke();
          return message.reply(`✅ Đã đặt kênh log: ${mentionedChannel}`);
        }
        if (["bot", "antibot"].includes(sub)) {
          cfgNow.antiBotInvite = (args[1] || "on").toLowerCase() !== "off"; saveAntinuke();
          return message.reply(`🤖 Anti Bot Invite: **${cfgNow.antiBotInvite ? "BẬT" : "TẮT"}**`);
        }
        if (sub === "webhook") {
          cfgNow.antiWebhook = (args[1] || "on").toLowerCase() !== "off"; saveAntinuke();
          return message.reply(`🪝 Anti-Webhook: **${cfgNow.antiWebhook ? "BẬT" : "TẮT"}**`);
        }
        if (["mention", "massmention"].includes(sub)) {
          cfgNow.antiMassMention = (args[1] || "on").toLowerCase() !== "off"; saveAntinuke();
          return message.reply(`📣 Anti-Mass-Mention: **${cfgNow.antiMassMention ? "BẬT" : "TẮT"}**`);
        }
        if (sub === "window") {
          const seconds = Number(args[1]);
          if (!Number.isFinite(seconds) || seconds < 1 || seconds > 60) return message.reply(`Dùng: \`${PREFIX}antinuke window 10\` (1–60 giây)`);
          cfgNow.timeWindow = seconds * 1000; saveAntinuke();
          return message.reply(`✅ Cửa sổ Anti-Nuke: **${seconds}s**`);
        }
        return message.reply(`Dùng: \`${PREFIX}antinuke status/on/off/punish/log/bot/webhook/mention/window\``);
      }

      if (command === "whitelist" || command === "wl") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được quản lý whitelist!");
        const sub = (args[0] || "list").toLowerCase();
        const ids = mentionIds.length ? mentionIds : args.slice(1).filter((id) => /^\d{17,20}$/.test(id));
        whitelistData[message.guild.id] ||= [];
        if (sub === "add") {
          if (!ids.length) return message.reply(`Tag user hoặc nhập ID: \`${PREFIX}whitelist add @user\``);
          whitelistData[message.guild.id] = [...new Set([...whitelistData[message.guild.id], ...ids])];
          saveWhitelist(); return message.reply(`✅ Đã whitelist: ${ids.map((id) => `<@${id}>`).join(", ")}`);
        }
        if (["remove", "del"].includes(sub)) {
          if (!ids.length) return message.reply(`Tag user cần gỡ: \`${PREFIX}whitelist remove @user\``);
          whitelistData[message.guild.id] = whitelistData[message.guild.id].filter((id) => !ids.includes(id));
          saveWhitelist(); return message.reply("✅ Đã gỡ khỏi whitelist.");
        }
        const list = whitelistData[message.guild.id];
        return message.reply(list.length ? `🤍 Whitelist: ${list.map((id) => `<@${id}>`).join(", ")}` : "Whitelist hiện đang trống.");
      }

      if (command === "antibot") {
        if (!owner) return message.reply("❌ Chỉ Owner!");
        const cfgNow = getAnti(message.guild.id);
        cfgNow.antiBotInvite = (args[0] || "on").toLowerCase() !== "off"; saveAntinuke();
        return message.reply(`🤖 Anti Bot Invite: **${cfgNow.antiBotInvite ? "BẬT" : "TẮT"}**`);
      }

      if (command === "settrap") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được đặt bẫy!");
        const channel = mentionedChannel || message.channel;
        trapChannels[message.guild.id] ||= [];
        if (trapChannels[message.guild.id].includes(channel.id)) return message.reply(`${channel} đã là kênh bẫy rồi.`);
        trapChannels[message.guild.id].push(channel.id); saveTrap();
        return message.reply(`🍯 Đã đặt Honey Trap tại ${channel}. Người không nằm trong Owner/Whitelist nhắn ở đây sẽ bị xóa tin và kick.`);
      }
      if (command === "removetrap") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được gỡ bẫy!");
        const channel = mentionedChannel || message.channel;
        trapChannels[message.guild.id] = (trapChannels[message.guild.id] || []).filter((id) => id !== channel.id);
        saveTrap(); return message.reply(`✅ Đã gỡ bẫy tại ${channel}.`);
      }
      if (command === "traps") {
        const list = trapChannels[message.guild.id] || [];
        return message.reply(list.length ? `🍯 Kênh bẫy: ${list.map((id) => `<#${id}>`).join(", ")}` : "Chưa có kênh bẫy nào.");
      }

      if (["lock", "unlock"].includes(command)) {
        if (!owner) return message.reply("❌ Chỉ Owner mới được khóa/mở kênh!");
        if (!message.channel.permissionOverwrites?.edit) return message.reply("Kênh này không hỗ trợ khóa bằng permission overwrite.");
        await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: command === "lock" ? false : null });
        return message.reply(command === "lock" ? `🔒 Đã khóa ${message.channel}.` : `🔓 Đã mở khóa ${message.channel}.`);
      }

      if (command === "set") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được chỉnh bot!");
        const sub = (args[0] || "").toLowerCase();
        if (sub === "avatar") {
          const url = message.attachments.first()?.url || args[1];
          if (!url) return message.reply(`Gửi ảnh kèm lệnh: \`${PREFIX}set avatar\` hoặc nhập URL ảnh trực tiếp.`);
          try { await client.user.setAvatar(await downloadImage(url)); return message.reply("✅ Đã đổi avatar bot!"); }
          catch (error) { return message.reply(`❌ Không đổi được avatar: ${error.message}`); }
        }
        if (sub === "banner") {
          const isFake = ["ảo", "ao"].includes((args[1] || "").toLowerCase());
          const url = message.attachments.first()?.url || args[isFake ? 2 : 1];
          if (!url) return message.reply(`Dùng: \`${PREFIX}set banner URL\` hoặc \`${PREFIX}set banner ảo URL\``);
          try {
            const imageBuffer = await downloadImage(url);
            if (isFake) {
              fakeBanners[client.user.id] = url; saveFake();
              return message.reply(`✅ Đã lưu banner ảo: ${url}`);
            }
            await client.user.setBanner(imageBuffer);
            fakeBanners[client.user.id] = url; saveFake();
            return message.reply("✅ Đã đổi banner thật và lưu bản hiển thị cho lệnh /banner.");
          } catch (error) {
            fakeBanners[client.user.id] = url; saveFake();
            return message.reply(`⚠️ Không đổi được banner thật: ${error.message}\nĐã lưu URL làm banner ảo cho lệnh /banner.`);
          }
        }
        return message.reply(`Dùng: \`${PREFIX}set avatar\`, \`${PREFIX}set banner URL\`, \`${PREFIX}set banner ảo URL\``);
      }

      if (command === "setowner") {
        // Only an existing Owner with a valid password-authenticated session can grant Owner.
        if (!owner) return message.reply("❌ Chỉ Owner hiện tại mới được thêm Owner!");
        if (!hasOwnerSession(message.guild.id, message.author.id)) {
          return message.reply(`🔐 Bạn cần đăng nhập trước bằng \`${PREFIX}ownerlogin <mật_khẩu>\` rồi mới dùng \`${PREFIX}setowners @user\`.`);
        }
        if (!mentionIds.length) return message.reply(`Tag người cần thêm: \`${PREFIX}setowners @user\``);
        ownersData[message.guild.id] = [...new Set([...(ownersData[message.guild.id] || []), ...mentionIds])];
        saveOwners(); return message.reply(`✅ Đã thêm Owner: ${mentionIds.map((id) => `<@${id}>`).join(", ")}`);
      }
      if (command === "owners") {
        const list = ownersData[message.guild.id] || [];
        return message.reply(list.length ? `👑 Owner: ${list.map((id) => `<@${id}>`).join(", ")}` : "Chưa có Owner phụ nào. Chủ server vẫn luôn có quyền Owner.");
      }
      if (command === "removeowner") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được gỡ Owner!");
        if (!mentionIds.length) return message.reply(`Tag người cần gỡ: \`${PREFIX}removeowner @user\``);
        ownersData[message.guild.id] = (ownersData[message.guild.id] || []).filter((id) => !mentionIds.includes(id));
        saveOwners(); return message.reply("✅ Đã gỡ Owner được chọn.");
      }

      if (command === "mute" || command === "unmute") {
        if (!owner) return message.reply("❌ Chỉ Owner!");
        const target = message.mentions.members.first();
        if (!target) return message.reply(`Tag người cần ${command === "mute" ? "mute" : "unmute"}.`);
        if (!target.moderatable) return message.reply("❌ Bot không thể timeout người này. Kiểm tra quyền Moderate Members và thứ tự role.");
        if (command === "mute") await target.timeout(10 * 60 * 1000, `By ${message.author.tag}`);
        else await target.timeout(null, `Unmute by ${message.author.tag}`);
        return message.reply(command === "mute" ? `🔇 Đã timeout ${target} trong 10 phút.` : `🔊 Đã gỡ timeout cho ${target}.`);
      }

      if (command === "ban") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được ban!");
        const targetId = message.mentions.users.first()?.id || args[0]?.replace(/[<@!>]/g, "");
        if (!targetId || !/^\d{17,20}$/.test(targetId)) return message.reply(`Dùng: \`${PREFIX}ban @user\` hoặc \`${PREFIX}ban ID\``);
        if (targetId === message.author.id || targetId === client.user.id) return message.reply("Không thể tự ban mình hoặc ban chính bot.");
        const targetMember = await message.guild.members.fetch(targetId).catch(() => null);
        if (targetMember && !targetMember.bannable) return message.reply("❌ Bot không ban được người này. Kiểm tra quyền Ban Members và thứ tự role.");
        await message.guild.members.ban(targetId, { reason: `Banned by ${message.author.tag}` });
        return message.reply(`🔨 Đã ban ID: ${targetId}`);
      }
      if (command === "unban") {
        if (!owner) return message.reply("❌ Chỉ Owner!");
        const targetId = args[0]?.replace(/[<@!>]/g, "");
        if (!targetId || !/^\d{17,20}$/.test(targetId)) return message.reply(`Dùng: \`${PREFIX}unban ID\``);
        await message.guild.bans.remove(targetId, `Unbanned by ${message.author.tag}`);
        return message.reply(`✅ Đã unban ID: ${targetId}`);
      }

      if (command === "join") {
        const voiceChannel = message.member?.voice?.channel;
        if (!voiceChannel) return message.reply("Bạn cần vào voice trước!");
        if (!voiceChannel.joinable || !voiceChannel.speakable) return message.reply("❌ Bot không có quyền Connect/Speak trong voice này.");
        leaveVoice(voice, message.guild.id);
        const connection = joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: message.guild.id,
          adapterCreator: message.guild.voiceAdapterCreator,
          group: voice.group,
          selfDeaf: true,
          selfMute: false,
        });
        voice.set(message.guild.id, connection);
        return message.reply(`🎙️ Đã vào voice **${voiceChannel.name}**.`);
      }
      if (command === "leave") {
        if (!owner) return message.reply("❌ Chỉ Owner mới được gọi bot rời voice!");
        leaveVoice(voice, message.guild.id);
        return message.reply("👋 Bot đã rời voice.");
      }
    } catch (error) {
      console.error(`[${label}] Command ${name} failed:`, error);
      return message.reply(`❌ Lệnh gặp lỗi: ${error.message}`).catch(() => {});
    }
  });

  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    try {
      if (interaction.commandName === "help") {
        return interaction.reply({
          embeds: [new EmbedBuilder().setColor(0x00ff7f).setTitle("Mất Chất Gang Bot — Help").setDescription(makeHelpText()).setTimestamp()],
        });
      }
      await interaction.deferReply();
      const target = interaction.options.getUser("user") || interaction.user;
      const user = await client.users.fetch(target.id, { force: true });
      if (interaction.commandName === "avatar") {
        const avatarUrl = user.displayAvatarURL({ size: 1024 });
        const embed = new EmbedBuilder().setColor(0x00ff7f).setTitle(`Avatar của ${user.tag}`).setImage(avatarUrl);
        return interaction.editReply({ embeds: [embed] });
      }
      if (interaction.commandName === "banner") {
        let bannerUrl = user.bannerURL({ size: 1024 });
        const isFake = user.id === client.user.id && Boolean(fakeBanners[user.id]);
        if (isFake) bannerUrl = fakeBanners[user.id];
        if (!bannerUrl) return interaction.editReply("Người dùng này chưa có banner hoặc Discord không cung cấp banner.");
        const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`Banner của ${user.tag}${isFake ? " (Ảo)" : ""}`).setImage(bannerUrl);
        return interaction.editReply({ embeds: [embed] });
      }
    } catch (error) {
      console.error(`[${label}] Interaction failed:`, error);
      const reply = { content: `❌ Có lỗi xảy ra: ${error.message}`, ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
      else await interaction.reply(reply).catch(() => {});
    }
  });

  await client.login(token);
  const rest = new REST({ version: "10" }).setToken(token);
  const route = process.env.DEV_GUILD_ID
    ? Routes.applicationGuildCommands(client.user.id, process.env.DEV_GUILD_ID)
    : Routes.applicationCommands(client.user.id);
  await rest.put(route, { body: slashCommands });
  console.log(`[${label}] Slash commands registered${process.env.DEV_GUILD_ID ? ` in guild ${process.env.DEV_GUILD_ID}` : " globally"}.`);
  return client;
}

// -----------------------------------------------------------------------------
// Start one or two bot accounts. A failed second token won't silently hide the
// first bot's successful login; startup errors are printed clearly for Render.
// -----------------------------------------------------------------------------
const token1 = process.env.TOKEN || process.env.DISCORD_TOKEN;
const token2 = process.env.DISCORD_TOKEN2;
if (!token1) throw new Error("Thiếu TOKEN (hoặc DISCORD_TOKEN) trong Environment của Render.");

await startBot(token1, "MCG-1");
if (token2) {
  try {
    await startBot(token2, "MCG-2");
  } catch (error) {
    console.error("[MCG-2] Không thể khởi động bot thứ hai:", error);
  }
}
console.log("[SYSTEM] Mất Chất Gang Bot startup complete.");
