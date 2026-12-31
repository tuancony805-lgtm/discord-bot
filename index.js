import "dotenv/config";
import express from "express";
import fs from "fs";
import { ActivityType, Client, ContainerBuilder, EmbedBuilder, GatewayIntentBits, MessageFlags, REST, Routes, SlashCommandBuilder, AuditLogEvent, PermissionFlagsBits, ChannelType } from "discord.js";
import { joinVoiceChannel } from "@discordjs/voice";

const app = express();
app.get("/", (req,res)=>res.send("Mat Chat Gang Bot Running - OK"));
app.get("/ping",(req,res)=>res.send("pong"));
app.listen(process.env.PORT||10000,()=>console.log(`Web server on ${process.env.PORT||10000}`));

const PREFIX="!";
const INVITE_LINK="https://discord.gg/TK2JfvWduq";
if(!fs.existsSync("./data")) fs.mkdirSync("./data");
if(!fs.existsSync("./data/backups")) fs.mkdirSync("./data/backups");

const OWNER_FILE="./data/owners.json", FAKE_BANNER_FILE="./data/fakebanner.json", TRAP_FILE="./data/trap.json", NUKE_FILE="./data/antinuke.json";
let ownersData={}, fakeBanners={}, trapChannels={}, nukeConfig={};
try{ownersData=JSON.parse(fs.readFileSync(OWNER_FILE,"utf8"))}catch{}
try{fakeBanners=JSON.parse(fs.readFileSync(FAKE_BANNER_FILE,"utf8"))}catch{}
try{trapChannels=JSON.parse(fs.readFileSync(TRAP_FILE,"utf8"))}catch{}
try{nukeConfig=JSON.parse(fs.readFileSync(NUKE_FILE,"utf8"))}catch{}
const saveOwners=()=>fs.writeFileSync(OWNER_FILE,JSON.stringify(ownersData,null,2));
const saveFake=()=>fs.writeFileSync(FAKE_BANNER_FILE,JSON.stringify(fakeBanners,null,2));
const saveTrap=()=>fs.writeFileSync(TRAP_FILE,JSON.stringify(trapChannels,null,2));
const saveNuke=()=>fs.writeFileSync(NUKE_FILE,JSON.stringify(nukeConfig,null,2));
function getNuke(id){ if(!nukeConfig[id]) nukeConfig[id]={enabled:false,punish:"ban",log:null,antiBot:true,whitelist:[],actions:{},limit:3,window:10000}; return nukeConfig[id]; }

// 5 bot cùng lúc: chống trùng lệnh, 1 tin nhắn chỉ 1 bot xử lý
const handledMessages=new Set();
function claimMessage(id){
  if(handledMessages.has(id)) return false;
  handledMessages.add(id);
  setTimeout(()=>handledMessages.delete(id),30000);
  return true;
}
const handledNuke=new Set();
function claimNuke(key){
  if(handledNuke.has(key)) return false;
  handledNuke.add(key);
  setTimeout(()=>handledNuke.delete(key),15000);
  return true;
}

class VoiceManager{constructor(g){this.group=g;this.connections=new Map()}getConnection(id){return this.connections.get(id)}setConnection(id,c){this.connections.set(id,c)}removeConnection(id){this.connections.delete(id)}}
function leaveVoice(v,id){const c=v.getConnection(id);v.removeConnection(id);if(c)try{c.destroy()}catch{}}

function parseDuration(str){
  if(!str) return null;
  let total=0, found=false;
  for(const m of str.matchAll(/(\d+)(s|m|h|d)/gi)){
    found=true;
    total += parseInt(m[1]) * {s:1000,m:60000,h:3600000,d:86400000}[m[2].toLowerCase()];
  }
  return found && total>0 ? total : null;
}
function formatDuration(ms){
  const s=Math.floor(ms/1000), d=Math.floor(s/86400), h=Math.floor(s%86400/3600), m=Math.floor(s%3600/60), sec=s%60;
  return [d&&`${d} ngày`,h&&`${h} giờ`,m&&`${m} phút`,sec&&`${sec} giây`].filter(Boolean).join(" ")||"0 giây";
}

const avatarCmd=new SlashCommandBuilder().setName("avatar").setDescription("Xem avatar").addUserOption(o=>o.setName("user").setDescription("user").setRequired(false));
const bannerCmd=new SlashCommandBuilder().setName("banner").setDescription("Xem banner").addUserOption(o=>o.setName("user").setDescription("user").setRequired(false));
const helpCmd=new SlashCommandBuilder().setName("help").setDescription("Xem tất cả lệnh của bot Mất Chất Gang");
const uptimeCmd=new SlashCommandBuilder().setName("uptime").setDescription("Xem bot chạy được bao lâu rồi");

const HELP_TEXT=`**🥽 MẤT CHẤT GANG BOT - FULL LỆNH**
**🎙️ Voice:** \`!join\` \`!leave\`
**🔒 Kênh (Owner):** \`!lock\` \`!unlock\`
**🍯 Honey Trap (Owner):** \`!settrap #kênh\` \`!removetrap #kênh\` \`!traps\`
**🛡️ Anti-Nuke (Owner):**
\`!antinuke on/off\` \`!antinuke punish ban/kick/timeout/strip\`
\`!antinuke log #kênh\` \`!antinuke bot on/off\` \`!antinuke limit 3\`
\`!whitelist add/remove @user\` \`!whitelist list\`
**💾 Backup (Owner):** \`!backup\` \`!backups\` \`!restore <id>\`
**👤 Thông tin:** \`/avatar\` \`/banner\` \`/help\` \`/uptime\`
**🛠️ Quản lý (Owner):**
\`!set owners @user\` \`!removeowner @user\` \`!owners\`
\`!mute @user <thời gian> [lý do]\` - VD: \`!mute @user 37m spam\`
\`!unmute @user [lý do]\`
\`!ban @user [lý do]\` - Ban vĩnh viễn
\`!unban ID\`
**🤖 Bot:** \`!set avatar [ảnh]\` \`!set banner [link]\` \`!set banner ảo [link]\`
**🔗 Gang:** \`!gang\` ${INVITE_LINK}`;

async function createBackup(guild){
  const data={
    id:Date.now().toString(), guildId:guild.id, name:guild.name, createdAt:new Date().toISOString(),
    roles:guild.roles.cache.filter(r=>r.id!==guild.id && !r.managed).sort((a,b)=>b.position-a.position).map(r=>({name:r.name,color:r.color,hoist:r.hoist,mentionable:r.mentionable,permissions:r.permissions.bitfield.toString(),position:r.position})),
    channels:guild.channels.cache.sort((a,b)=>a.position-b.position).map(c=>({
      name:c.name,type:c.type,parent:c.parent?.name||null,position:c.position,
      topic:c.topic||null,nsfw:!!c.nsfw,rateLimitPerUser:c.rateLimitPerUser||0,bitrate:c.bitrate||null,userLimit:c.userLimit||0,
      overwrites:c.permissionOverwrites.cache.map(o=>({id:o.id,type:o.type,allow:o.allow.bitfield.toString(),deny:o.deny.bitfield.toString(),roleName:o.type===0?guild.roles.cache.get(o.id)?.name||null:null}))
    })),
    emojis:guild.emojis.cache.map(e=>({name:e.name,url:e.url}))
  };
  fs.writeFileSync(`./data/backups/${guild.id}-${data.id}.json`,JSON.stringify(data,null,2));
  return data;
}
async function restoreBackup(guild,backup){
  const roleMap=new Map([[guild.id,guild.roles.everyone]]);
  for(const r of [...backup.roles].reverse()){
    let role=guild.roles.cache.find(x=>x.name===r.name);
    if(!role) role=await guild.roles.create({name:r.name,color:r.color,hoist:r.hoist,mentionable:r.mentionable,permissions:BigInt(r.permissions),reason:"MCG Restore"}).catch(()=>null);
    if(role) roleMap.set(r.name,role);
  }
  const catMap=new Map();
  for(const c of backup.channels.filter(x=>x.type===ChannelType.GuildCategory)){
    let cat=guild.channels.cache.find(x=>x.name===c.name&&x.type===c.type);
    if(!cat) cat=await guild.channels.create({name:c.name,type:c.type,position:c.position,reason:"MCG Restore"}).catch(()=>null);
    if(cat) catMap.set(c.name,cat);
  }
  for(const c of backup.channels.filter(x=>x.type!==ChannelType.GuildCategory)){
    if(guild.channels.cache.find(x=>x.name===c.name&&x.type===c.type)) continue;
    const overwrites=c.overwrites.map(o=>{
      const role=o.roleName?roleMap.get(o.roleName):(o.id===guild.id?guild.roles.everyone:null);
      return role?{id:role.id,allow:BigInt(o.allow),deny:BigInt(o.deny)}:null;
    }).filter(Boolean);
    await guild.channels.create({name:c.name,type:c.type,parent:c.parent?catMap.get(c.parent)?.id:null,position:c.position,topic:c.topic||undefined,nsfw:c.nsfw,rateLimitPerUser:c.rateLimitPerUser||undefined,bitrate:c.bitrate||undefined,userLimit:c.userLimit||undefined,permissionOverwrites:overwrites,reason:"MCG Restore"}).catch(()=>{});
  }
}

const allBotIds=new Set();
function isExempt(client,guild,userId){
  const cfg=getNuke(guild.id);
  return allBotIds.has(userId) || userId===guild.ownerId || (ownersData[guild.id]||[]).includes(userId) || cfg.whitelist.includes(userId);
}
async function punishNuker(client,guild,executorId,type){
  const cfg=getNuke(guild.id);
  const member=await guild.members.fetch(executorId).catch(()=>null);
  if(member){
    try{
      const dangerous=member.roles.cache.filter(r=>r.id!==guild.id && r.permissions.has([PermissionFlagsBits.Administrator,PermissionFlagsBits.ManageGuild,PermissionFlagsBits.ManageChannels,PermissionFlagsBits.ManageRoles,PermissionFlagsBits.BanMembers,PermissionFlagsBits.KickMembers]));
      if(dangerous.size) await member.roles.remove(dangerous,"MCG Anti-Nuke strip").catch(()=>{});
      if(cfg.punish==="ban"&&member.bannable) await member.ban({reason:`MCG Anti-Nuke BAN VĨNH VIỄN: ${type}`,deleteMessageSeconds:604800});
      else if(cfg.punish==="kick"&&member.kickable) await member.kick(`MCG Anti-Nuke: ${type}`);
      else if(cfg.punish==="timeout") await member.timeout(86400000,`MCG Anti-Nuke: ${type}`);
    }catch{}
  } else if(cfg.punish==="ban"){
    await guild.bans.create(executorId,{reason:`MCG Anti-Nuke BAN VĨNH VIỄN: ${type}`}).catch(()=>{});
  }
  if(cfg.log){
    const ch=guild.channels.cache.get(cfg.log);
    if(ch) ch.send({embeds:[new EmbedBuilder().setColor(0xff0000).setTitle("🚨 Anti-Nuke").setDescription(`Đã **${cfg.punish==="ban"?"BAN VĨNH VIỄN":cfg.punish}** <@${executorId}>\nLý do: **${type}** quá nhanh!`).setTimestamp()]}).catch(()=>{});
  }
}
async function handleNukeAction(client,guild,executorId,type,revertFn,instant=false){
  const cfg=getNuke(guild.id);
  if(!cfg.enabled||!executorId||isExempt(client,guild,executorId)) return false;
  if(!claimNuke(`${guild.id}-${executorId}-${type}-${Math.floor(Date.now()/2000)}`)) return false;
  const now=Date.now();
  cfg.actions[executorId]=(cfg.actions[executorId]||[]).filter(t=>now-t<(cfg.window||10000));
  cfg.actions[executorId].push(now); saveNuke();
  if(revertFn) try{await revertFn()}catch{}
  if(!instant && cfg.actions[executorId].length < (cfg.limit||3)) return false;
  cfg.actions[executorId]=[]; saveNuke();
  await punishNuker(client,guild,executorId,type);
  return true;
}
async function getExecutor(guild,type,targetId){
  try{
    const logs=await guild.fetchAuditLogs({type,limit:5});
    const entry=logs.entries.find(e=>!targetId||e.target?.id===targetId) || logs.entries.first();
    if(entry && Date.now()-entry.createdTimestamp<15000) return entry.executor?.id||null;
  }catch{}
  return null;
}

async function startBot(token,label){
  const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildVoiceStates,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent,GatewayIntentBits.GuildModeration]});
  const voice=new VoiceManager(label);
  client.once("clientReady",()=>{
    console.log(`[${label}] Online ${client.user.tag}`);
    allBotIds.add(client.user.id);
    try{client.user.setPresence({status:"online",activities:[{name:"Mất Chất Gang | !gang",type:ActivityType.Watching}]})}catch{}
  });
  client.on("error",e=>console.log(`[${label}] LỖI:`,e.message));

  client.on("channelCreate",async ch=>{if(!ch.guild)return;const ex=await getExecutor(ch.guild,AuditLogEvent.ChannelCreate,ch.id);await handleNukeAction(client,ch.guild,ex,"tạo kênh",async()=>ch.delete("Anti-Nuke revert").catch(()=>{}))});
  client.on("channelDelete",async ch=>{if(!ch.guild)return;const ex=await getExecutor(ch.guild,AuditLogEvent.ChannelDelete,ch.id);await handleNukeAction(client,ch.guild,ex,"xóa kênh",null)});
  client.on("roleCreate",async role=>{const ex=await getExecutor(role.guild,AuditLogEvent.RoleCreate,role.id);await handleNukeAction(client,role.guild,ex,"tạo role",async()=>role.delete("Anti-Nuke revert").catch(()=>{}))});
  client.on("roleDelete",async role=>{const ex=await getExecutor(role.guild,AuditLogEvent.RoleDelete,role.id);await handleNukeAction(client,role.guild,ex,"xóa role",null)});
  client.on("guildBanAdd",async ban=>{const ex=await getExecutor(ban.guild,AuditLogEvent.MemberBanAdd,ban.user.id);await handleNukeAction(client,ban.guild,ex,"ban thành viên",async()=>ban.guild.bans.remove(ban.user.id,"Anti-Nuke unban").catch(()=>{}))});
  client.on("guildMemberRemove",async member=>{const ex=await getExecutor(member.guild,AuditLogEvent.MemberKick,member.id);if(ex)await handleNukeAction(client,member.guild,ex,"kick thành viên",null)});
  client.on("webhookUpdate",async ch=>{const ex=await getExecutor(ch.guild,AuditLogEvent.WebhookCreate);if(ex)await handleNukeAction(client,ch.guild,ex,"tạo webhook",null)});
  client.on("roleUpdate",async(oldRole,newRole)=>{
    if(!oldRole.permissions.has(PermissionFlagsBits.Administrator)&&newRole.permissions.has(PermissionFlagsBits.Administrator)){
      const ex=await getExecutor(newRole.guild,AuditLogEvent.RoleUpdate,newRole.id);
      await handleNukeAction(client,newRole.guild,ex,"cấp quyền Administrator",async()=>newRole.setPermissions(oldRole.permissions,"Anti-Nuke revert").catch(()=>{}),true);
    }
  });
  client.on("guildMemberAdd",async member=>{
    const cfg=getNuke(member.guild.id);
    if(!cfg.enabled||!cfg.antiBot||!member.user.bot||isExempt(client,member.guild,member.id))return;
    const ex=await getExecutor(member.guild,AuditLogEvent.BotAdd,member.id);
    if(member.kickable) await member.kick("MCG Anti-Bot: Bot lạ").catch(()=>{});
    if(ex) await handleNukeAction(client,member.guild,ex,"thêm bot lạ",null,true);
  });

  client.on("messageCreate",async message=>{
    if(message.author.bot||!message.guild)return;
    const traps=trapChannels[message.guild.id]||[];
    if(traps.includes(message.channel.id)){
      const isExemptTrap=(ownersData[message.guild.id]||[]).includes(message.author.id)||message.guild.ownerId===message.author.id;
      if(!isExemptTrap){
        if(!claimMessage("trap-"+message.id)) return;
        await message.delete().catch(()=>{});
        const member=await message.guild.members.fetch(message.author.id).catch(()=>null);
        if(member?.kickable) await member.kick(`Honey Trap: ${message.channel.name}`).catch(()=>{});
        return;
      }
    }
    const content=message.content.trim();
    if(!content.startsWith(PREFIX))return;
    if(!claimMessage(message.id)) return;
    let parts=content.slice(1).split(/\s+/), name=parts[0].toLowerCase(), args=parts.slice(1);
    if(name==="set"&&["owner","owners"].includes(args[0]?.toLowerCase())){name="setowner";args=args.slice(1)}
    if(["setowners","addowner"].includes(name))name="setowner";
    if(name==="removeowners")name="removeowner";
    if(["band","bann"].includes(name))name="ban";
    if(name==="unband")name="unban";
    if(name==="antibot")name="antinuke";
    const owners=ownersData[message.guild.id]||[];
    const isOwner=owners.includes(message.author.id)||message.guild.ownerId===message.author.id;

    if(name==="help")return message.reply(HELP_TEXT);
    if(name==="gang")return message.reply(`**🔗 Mất Chất Gang:**\n${INVITE_LINK}`);
    if(name==="uptime"){const up=process.uptime();return message.reply(`🟢 **Bot đang chạy ngon:** ${Math.floor(up/3600)} giờ ${Math.floor(up%3600/60)} phút ${Math.floor(up%60)} giây\n🤖 Đang chạy **${allBotIds.size} acc bot** cùng lúc`)}

    if(name==="backup"){
      if(!isOwner)return message.reply("❌ Chỉ Owner!");
      const b=await createBackup(message.guild);
      return message.reply({embeds:[new EmbedBuilder().setColor(0x00ff7f).setTitle("💾 Backup ✅").setDescription(`ID: \`${b.id}\`\nRole: **${b.roles.length}** | Kênh: **${b.channels.length}** | Emoji: **${b.emojis.length}**\nKhôi phục: \`!restore ${b.id}\``).setTimestamp()]});
    }
    if(name==="backups"){
      if(!isOwner)return message.reply("❌ Chỉ Owner!");
      const files=fs.readdirSync("./data/backups").filter(f=>f.startsWith(message.guild.id+"-")).sort().reverse().slice(0,10);
      return message.reply(files.length?`💾 Backup gần nhất:\n${files.map(f=>`\`${f.split("-")[1].replace(".json","")}\``).join("\n")}`:"Chưa có backup nào, gõ `!backup` đi ní");
    }
    if(name==="restore"){
      if(!isOwner)return message.reply("❌ Chỉ Owner!");
      const file=`./data/backups/${message.guild.id}-${args[0]}.json`;
      if(!args[0]||!fs.existsSync(file))return message.reply("❌ Không thấy backup đó. Xem list bằng `!backups`");
      await message.reply("⏳ Đang khôi phục server...");
      await restoreBackup(message.guild,JSON.parse(fs.readFileSync(file,"utf8")));
      return message.channel.send("✅ Đã khôi phục xong!").catch(()=>{});
    }

    if(name==="antinuke"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới xài được!");
      const cfg=getNuke(message.guild.id), sub=args[0]?.toLowerCase();
      if(!sub)return message.reply(`🛡️ **Anti-Nuke:** ${cfg.enabled?"🟢 ĐANG BẬT":"🔴 ĐANG TẮT"}\nPunish: \`${cfg.punish}\` | Anti-Bot: \`${cfg.antiBot?"ON":"OFF"}\` | Limit: \`${cfg.limit||3} hành động/10s\`\nLog: ${cfg.log?`<#${cfg.log}>`:"Chưa set"}`);
      if(sub==="on"){cfg.enabled=true;cfg.punish="ban";saveNuke();const b=await createBackup(message.guild).catch(()=>null);return message.reply(`🟢 Đã **BẬT** Anti-Nuke! Phạt: **BAN VĨNH VIỄN**${b?`\n💾 Đã tự backup, ID: \`${b.id}\``:""}`)}
      if(sub==="off"){cfg.enabled=false;saveNuke();return message.reply("🔴 Đã **TẮT** Anti-Nuke!")}
      if(sub==="punish"){const p=args[1]?.toLowerCase();if(!["ban","kick","timeout","strip"].includes(p))return message.reply("Dùng: `!antinuke punish ban/kick/timeout/strip`");cfg.punish=p;saveNuke();return message.reply(`✅ Punish: **${p}**`)}
      if(sub==="limit"){const n=parseInt(args[1]);if(!n||n<1||n>20)return message.reply("Dùng: `!antinuke limit 3`");cfg.limit=n;saveNuke();return message.reply(`✅ Limit: **${n} hành động/10 giây** là phạt`)}
      if(sub==="log"){const ch=message.mentions.channels.first();if(!ch)return message.reply("Tag kênh đi: `!antinuke log #kênh`");cfg.log=ch.id;saveNuke();return message.reply(`✅ Log Anti-Nuke: ${ch}`)}
      if(sub==="bot"){const v=args[1]?.toLowerCase();if(v==="on")cfg.antiBot=true;else if(v==="off")cfg.antiBot=false;else return message.reply("Dùng: `!antinuke bot on/off`");saveNuke();return message.reply(`✅ Anti-Bot: ${cfg.antiBot?"ON":"OFF"}`)}
      return message.reply("Dùng: `!antinuke on/off/punish/log/bot/limit`");
    }
    if(name==="whitelist"){
      if(!isOwner)return message.reply("❌ Chỉ Owner!");
      const cfg=getNuke(message.guild.id),sub=args[0]?.toLowerCase(),id=message.mentions.users.first()?.id||args[1]?.replace(/[<@!>]/g,"");
      if(sub==="add"&&id){if(!cfg.whitelist.includes(id))cfg.whitelist.push(id);saveNuke();return message.reply(`✅ Đã whitelist <@${id}>`)}
      if(sub==="remove"&&id){cfg.whitelist=cfg.whitelist.filter(x=>x!==id);saveNuke();return message.reply(`✅ Đã gỡ whitelist <@${id}>`)}
      if(sub==="list")return message.reply(cfg.whitelist.length?`Whitelist: ${cfg.whitelist.map(i=>`<@${i}>`).join(", ")}`:"Chưa có ai trong whitelist");
      return message.reply("Dùng: `!whitelist add/remove @user`, `!whitelist list`");
    }
    if(name==="settrap"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới được đặt bẫy!");
      const ch=message.mentions.channels.first()||message.channel;
      if(!trapChannels[message.guild.id])trapChannels[message.guild.id]=[];
      if(trapChannels[message.guild.id].includes(ch.id))return message.reply(`Kênh ${ch} đã là bẫy rồi!`);
      trapChannels[message.guild.id].push(ch.id);saveTrap();
      return message.reply(`🍯 Đã đặt bẫy ở ${ch}\n⚠️ Ai nhắn vô đây (trừ Owner) sẽ bị **KICK + XÓA TIN** ngay!`);
    }
    if(name==="removetrap"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới gỡ được!");
      const ch=message.mentions.channels.first()||message.channel;
      trapChannels[message.guild.id]=(trapChannels[message.guild.id]||[]).filter(id=>id!==ch.id);saveTrap();
      return message.reply(`✅ Đã gỡ bẫy ở ${ch}`);
    }
    if(name==="traps"){const list=trapChannels[message.guild.id]||[];return message.reply(list.length?`🍯 Kênh bẫy: ${list.map(id=>`<#${id}>`).join(", ")}`:"Chưa có kênh bẫy nào. Dùng `!settrap #kênh`")}
    if(name==="lock"||name==="lockchannel"){if(!isOwner)return message.reply("❌ Chỉ Owner!");await message.channel.permissionOverwrites.edit(message.guild.roles.everyone,{SendMessages:false});return message.reply(`🔒 Đã khóa ${message.channel}`)}
    if(name==="unlock"||name==="unlockchannel"){if(!isOwner)return message.reply("❌ Chỉ Owner!");await message.channel.permissionOverwrites.edit(message.guild.roles.everyone,{SendMessages:null});return message.reply(`🔓 Đã mở khóa ${message.channel}`)}

    if(name==="set"){
      const sub=args[0]?.toLowerCase();
      if(!isOwner)return message.reply("Chỉ owner mới được đổi ní ơi!");
      if(sub==="avatar"){let url=message.attachments.first()?.url||args[1];if(!url)return message.reply("Gửi kèm ảnh: `!set avatar` + ảnh");try{await client.user.setAvatar(url);return message.reply("✅ Đã đổi avatar!")}catch(e){return message.reply(`Lỗi: ${e.message}`)}}
      if(sub==="banner"){
        let isAo=args.includes("ảo")||args.includes("ao");
        let url=message.attachments.first()?.url||args[1];
        if(["ảo","ao"].includes(args[1]?.toLowerCase()))url=message.attachments.first()?.url||args[2];
        if(!url)return message.reply("Dùng: `!set banner https://link.png` hoặc `!set banner ảo https://link.png`");
        fakeBanners[client.user.id]=url;saveFake();
        if(isAo)return message.reply(`✅ Đã set banner ẢO: ${url}`);
        try{await client.user.setBanner(url);return message.reply("✅ Đã đổi cả THẬT + ẢO!")}catch(e){return message.reply(`⚠️ Thật cần Nitro nên lỗi: ${e.message}\nNhưng đã lưu ẢO rồi!`)}
      }
      return;
    }
    if(name==="setowner"){
      if(owners.length>0&&!isOwner)return message.reply("❌ Chỉ Owner mới được thêm owner khác!");
      const ids=message.mentions.users.map(u=>u.id);
      if(!ids.length)return message.reply("Tag user đi: `!set owners @user`");
      ownersData[message.guild.id]=[...new Set([...(ownersData[message.guild.id]||[]),...ids])];saveOwners();
      return message.reply("✅ Bạn Đã Có Quyền Bot Owner");
    }
    if(name==="owners"){const list=ownersData[message.guild.id]||[];return message.reply(list.length?`Owner quyền cao: ${list.map(i=>`<@${i}>`).join(", ")}`:"Chưa có owner nào")}
    if(name==="removeowner"){
      if(!isOwner)return message.reply("Chỉ Owner mới gỡ được");
      const ids=message.mentions.users.map(u=>u.id);
      ownersData[message.guild.id]=(ownersData[message.guild.id]||[]).filter(x=>!ids.includes(x));saveOwners();
      return message.reply("Đã gỡ owner");
    }

    if(name==="mute"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới được mute!");
      const member=message.mentions.members.first();
      if(!member)return message.reply("Dùng: `!mute @user <thời gian> [lý do]`\nVD: `!mute @user 37m spam`");
      const duration=parseDuration(args[1]);
      if(!duration)return message.reply("❌ Thiếu/sai thời gian! Admin gõ bao nhiêu mute bấy nhiêu:\n`!mute @user 5s spam`\n`!mute @user 37m spam`\n`!mute @user 1h30m phá server`\n`!mute @user 3d chửi nhau`");
      if(duration>28*86400000)return message.reply("❌ Discord chỉ cho mute tối đa 28 ngày thôi ní!");
      if(member.id===message.author.id)return message.reply("Không tự mute mình được ní ơi!");
      if(allBotIds.has(member.id))return message.reply("Không mute bot được!");
      if(!member.moderatable)return message.reply("❌ Bot không mute được người này! Kéo role bot lên trên role người đó đi.");
      const reason=args.slice(2).join(" ")||"Không có lý do";
      try{
        await member.timeout(duration,`${reason} | Muted by ${message.author.tag}`);
        const embed=new EmbedBuilder().setColor(0x57f287).setTitle("Mute ✅").setThumbnail(member.user.displayAvatarURL())
          .addFields({name:"👤 Người bị mute",value:`${member}`,inline:true},{name:"⏰ Thời gian",value:formatDuration(duration),inline:true},{name:"📝 Lý do",value:reason},{name:"🛡️ Người mute",value:`${message.author}`})
          .setFooter({text:"Mất Chất Gang Bot"}).setTimestamp();
        return message.reply({embeds:[embed]});
      }catch(e){return message.reply(`❌ Lỗi mute: ${e.message}`)}
    }
    if(name==="unmute"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới được unmute!");
      const member=message.mentions.members.first();
      if(!member)return message.reply("Dùng: `!unmute @user [lý do]`");
      const reason=args.slice(1).join(" ")||"Không có lý do";
      try{
        await member.timeout(null,`${reason} | Unmuted by ${message.author.tag}`);
        const embed=new EmbedBuilder().setColor(0x5865f2).setTitle("Unmute ✅").setThumbnail(member.user.displayAvatarURL())
          .addFields({name:"👤 Người được unmute",value:`${member}`,inline:true},{name:"📝 Lý do",value:reason},{name:"🛡️ Người unmute",value:`${message.author}`})
          .setFooter({text:"Mất Chất Gang Bot"}).setTimestamp();
        return message.reply({embeds:[embed]});
      }catch(e){return message.reply(`❌ Lỗi unmute: ${e.message}`)}
    }
    // BAN VĨNH VIỄN + xóa tin nhắn 7 ngày
    if(name==="ban"){
      if(!isOwner)return message.reply("❌ Chỉ Owner mới được ban!");
      let targetId=message.mentions.users.first()?.id||args[0]?.replace(/[<@!>]/g,"");
      if(!targetId)return message.reply("Dùng: `!ban @user [lý do]` hoặc `!ban ID [lý do]`");
      if(!/^\d{17,19}$/.test(targetId))return message.reply("❌ ID không đúng!");
      if(targetId===message.author.id)return message.reply("Không tự ban mình được ní ơi!");
      if(allBotIds.has(targetId))return message.reply("Không ban bot được!");
      const reason=args.slice(1).join(" ")||"Không có lý do";
      try{
        const member=await message.guild.members.fetch(targetId).catch(()=>null);
        if(member){if(!member.bannable)return message.reply("❌ Bot không ban được người này! Kéo role bot lên trên đi.");await member.ban({reason:`BAN VĨNH VIỄN: ${reason} | Banned by ${message.author.tag}`,deleteMessageSeconds:604800})}
        else await message.guild.bans.create(targetId,{reason:`BAN VĨNH VIỄN: ${reason} | Banned by ${message.author.tag}`,deleteMessageSeconds:604800});
        const user=await client.users.fetch(targetId).catch(()=>null);
        const embed=new EmbedBuilder().setColor(0xff0000).setTitle("Ban Vĩnh Viễn ✅")
          .addFields({name:"👤 Người bị ban",value:`**${user?user.tag:targetId}**`,inline:true},{name:"🆔 ID",value:targetId,inline:true},{name:"📝 Lý do",value:reason},{name:"🛡️ Người ban",value:`${message.author}`})
          .setFooter({text:"Mất Chất Gang Bot"}).setTimestamp();
        return message.reply({embeds:[embed]});
      }catch(e){return message.reply(`❌ Lỗi ban: ${e.message}`)}
    }
    if(name==="unban"){
      if(!isOwner)return message.reply("Chỉ Owner");
      const targetId=args[0]?.replace(/[<@!>]/g,"");
      if(!targetId||!/^\d{17,19}$/.test(targetId))return message.reply("Dùng: `!unban ID`");
      try{await message.guild.bans.remove(targetId);return message.reply(`✅ Đã unban ${targetId}`)}catch(e){return message.reply(`Lỗi: ${e.message}`)}
    }
    if(name==="join"){
      const vc=message.member?.voice.channel;
      if(!vc)return message.reply("Vào voice trước đi ní!");
      leaveVoice(voice,message.guild.id);
      const conn=joinVoiceChannel({channelId:vc.id,guildId:message.guild.id,adapterCreator:message.guild.voiceAdapterCreator,group:voice.group,selfDeaf:true,selfMute:false});
      voice.setConnection(message.guild.id,conn);
      return message.reply(`Đã vào **${vc.name}**`);
    }
    if(name==="leave"){if(!isOwner)return message.reply("Chỉ Owner");leaveVoice(voice,message.guild.id);return message.reply("Đã rời voice")}
  });

  client.on("interactionCreate",async i=>{
    if(!i.isChatInputCommand())return;
    await i.deferReply();
    if(i.commandName==="uptime"){const up=process.uptime();return i.editReply(`🟢 **Bot đang chạy ngon:** ${Math.floor(up/3600)} giờ ${Math.floor(up%3600/60)} phút ${Math.floor(up%60)} giây\n🤖 Đang chạy **${allBotIds.size} acc bot** cùng lúc`)}
    if(i.commandName==="help"){
      const panel=new ContainerBuilder().setAccentColor(0x00ff7f).addTextDisplayComponents(t=>t.setContent("## MẤT CHẤT GANG BOT - FULL LỆNH")).addTextDisplayComponents(t=>t.setContent(HELP_TEXT));
      return i.editReply({components:[panel],flags:MessageFlags.IsComponentsV2});
    }
    const targetId=i.options.getUser("user")?.id??i.user.id;
    const user=await client.users.fetch(targetId,{force:true});
    if(i.commandName==="avatar"){
      const panel=new ContainerBuilder().setAccentColor(0x00ff7f).addTextDisplayComponents(t=>t.setContent(`**Avatar ${user.tag}**`)).addMediaGalleryComponents(g=>g.addItems(x=>x.setURL(user.displayAvatarURL({size:1024}))));
      return i.editReply({components:[panel],flags:MessageFlags.IsComponentsV2});
    }
    if(i.commandName==="banner"){
      let url=user.bannerURL({size:1024});
      if(user.id===client.user.id&&fakeBanners[user.id])url=fakeBanners[user.id];
      if(!url)return i.editReply("Chưa có banner");
      const panel=new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(t=>t.setContent(`**Banner của ${user.tag}** ${user.id===client.user.id&&fakeBanners[user.id]?"(Ảo)":""}`)).addMediaGalleryComponents(g=>g.addItems(x=>x.setURL(url)));
      return i.editReply({components:[panel],flags:MessageFlags.IsComponentsV2});
    }
  });

  try{await client.login(token)}catch(e){console.log(`❌ [${label}] LOGIN LỖI:`,e.message);return null}
  try{
    const rest=new REST().setToken(token);
    await rest.put(Routes.applicationCommands(client.user.id),{body:[avatarCmd.toJSON(),bannerCmd.toJSON(),helpCmd.toJSON(),uptimeCmd.toJSON()]});
  }catch(e){console.log(`⚠️ [${label}] Lỗi slash:`,e.message)}
  return client;
}

// ===== 5 ACC BOT CÙNG LÚC =====
// Trên FadeHost thêm biến môi trường: TOKEN, TOKEN2, TOKEN3, TOKEN4, TOKEN5
const tokens=[
  process.env.TOKEN||process.env.DISCORD_TOKEN||process.env.BOT_TOKEN,
  process.env.TOKEN2||process.env.DISCORD_TOKEN2,
  process.env.TOKEN3||process.env.DISCORD_TOKEN3,
  process.env.TOKEN4||process.env.DISCORD_TOKEN4,
  process.env.TOKEN5||process.env.DISCORD_TOKEN5,
].filter(Boolean);

console.log(`>>> Tìm thấy ${tokens.length} token bot`);
if(!tokens.length) console.log("❌ Thiếu TOKEN");
for(let i=0;i<tokens.length;i++){
  await startBot(tokens[i],`MCG-${i+1}`).catch(e=>console.log(`❌ MCG-${i+1} lỗi:`,e.message));
}
console.log("Mat Chat Gang Bot Ready");
