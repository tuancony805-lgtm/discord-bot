import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import WebSocket from "ws";

export const APP_ID = "ID_APP_CUA_NI";

const linkedTokens = new Map();
const linkedWs = new Map();
const linkedHeartbeat = new Map();
const userConfig = new Map();

export const rpcCommands = [
  new SlashCommandBuilder().setName("link").setDescription("Link token để treo RPC Meta Quest").addStringOption(o => o.setName("token").setDescription("Token acc của ní").setRequired(true)),
  new SlashCommandBuilder().setName("panel").setDescription("Hiện panel Meta Quest"),
  new SlashCommandBuilder().setName("edit").setDescription("Tự chỉnh RPC Meta Quest"),
  new SlashCommandBuilder().setName("unlink").setDescription("Gỡ RPC"),
];

function getConfig(id) {
  return userConfig.get(id) || {
    details: "Đang chơi trên Meta Quest 3", state: "VR - Beat Saber",
    largeImage: "meta-quest", smallImage: "quest-small",
    btn1Label: "Discord của tui", btn1Url: "https://discord.gg/link-cua-ni",
    btn2Label: "TikTok của tui", btn2Url: "https://tiktok.com/@nick-cua-ni"
  };
}
function stopRpc(id) {
  if (linkedHeartbeat.has(id)) { clearInterval(linkedHeartbeat.get(id)); linkedHeartbeat.delete(id); }
  if (linkedWs.has(id)) { try { linkedWs.get(id).close(); } catch {} linkedWs.delete(id); }
  linkedTokens.delete(id);
}
function startRpc(id, token) {
  linkedTokens.set(id, token);
  const cfg = getConfig(id);
  const connect = () => {
    const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
    linkedWs.set(id, ws);
    ws.on('message', (data) => {
      const p = JSON.parse(data);
      if (p.op === 10) {
        const hb = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 1, d: null })); }, p.d.heartbeat_interval);
        linkedHeartbeat.set(id, hb);
        ws.send(JSON.stringify({
          op: 2,
          d: {
            token,
            properties: { os: "iOS", browser: "Discord iOS", device: "iPhone" },
            presence: { activities: [{ name: "Meta Quest 3", type: 0, application_id: APP_ID, details: cfg.details, state: cfg.state, assets: { large_image: cfg.largeImage, large_text: "Meta Quest 3", small_image: cfg.smallImage, small_text: "VR Mode" }, buttons: [{ label: cfg.btn1Label, url: cfg.btn1Url }, { label: cfg.btn2Label, url: cfg.btn2Url }] }], status: "online", afk: false }
          }
        }));
      }
      if (p.op === 9) ws.close();
    });
    ws.on('close', () => { if (linkedTokens.has(id)) setTimeout(() => { if (linkedTokens.has(id)) connect(); }, 5000); });
    ws.on('error', () => {});
  };
  connect();
}

export async function handleRpcInteraction(i) {
  if (i.isChatInputCommand() && i.commandName === 'link') {
    await i.deferReply({ ephemeral: true });
    stopRpc(i.user.id);
    linkedTokens.set(i.user.id, i.options.getString('token'));
    await i.editReply("Đã link xong! Gõ /panel để bật Meta Quest, /edit để tự chỉnh.");
    return true;
  }
  if (i.isChatInputCommand() && i.commandName === 'panel') {
    const cfg = getConfig(i.user.id);
    const embed = new EmbedBuilder().setTitle("🥽 META QUEST RPC").setDescription("Bấm nút dưới để bật Meta Quest.").setColor(0x8b5cf6).addFields({ name: "Dòng 1", value: cfg.details }, { name: "Dòng 2", value: cfg.state });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('quest_on').setLabel('🥽 Bật Meta Quest').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('quest_off').setLabel('❌ Tắt RPC').setStyle(ButtonStyle.Danger)
    );
    await i.reply({ embeds: [embed], components: [row] });
    return true;
  }
  if (i.isChatInputCommand() && i.commandName === 'edit') {
    const cfg = getConfig(i.user.id);
    const modal = new ModalBuilder().setCustomId('edit_modal').setTitle('Chỉnh RPC Meta Quest');
    const f1 = new TextInputBuilder().setCustomId('details').setLabel('Dòng 1').setStyle(TextInputStyle.Short).setValue(cfg.details).setRequired(true);
    const f2 = new TextInputBuilder().setCustomId('state').setLabel('Dòng 2').setStyle(TextInputStyle.Short).setValue(cfg.state).setRequired(true);
    const f3 = new TextInputBuilder().setCustomId('large').setLabel('Key ảnh lớn').setStyle(TextInputStyle.Short).setValue(cfg.largeImage).setRequired(true);
    const f4 = new TextInputBuilder().setCustomId('small').setLabel('Key ảnh nhỏ').setStyle(TextInputStyle.Short).setValue(cfg.smallImage).setRequired(true);
    const f5 = new TextInputBuilder().setCustomId('btns').setLabel('Nút: Tên1 | Link1 | Tên2 | Link2').setStyle(TextInputStyle.Paragraph).setValue(`${cfg.btn1Label} | ${cfg.btn1Url} | ${cfg.btn2Label} | ${cfg.btn2Url}`).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(f1), new ActionRowBuilder().addComponents(f2), new ActionRowBuilder().addComponents(f3), new ActionRowBuilder().addComponents(f4), new ActionRowBuilder().addComponents(f5));
    await i.showModal(modal);
    return true;
  }
  if (i.isModalSubmit() && i.customId === 'edit_modal') {
    const details = i.fields.getTextInputValue('details');
    const state = i.fields.getTextInputValue('state');
    const large = i.fields.getTextInputValue('large');
    const small = i.fields.getTextInputValue('small');
    const b = i.fields.getTextInputValue('btns').split('|').map(s => s.trim());
    const old = getConfig(i.user.id);
    userConfig.set(i.user.id, { details, state, largeImage: large, smallImage: small, btn1Label: b[0] || old.btn1Label, btn1Url: b[1] || old.btn1Url, btn2Label: b[2] || old.btn2Label, btn2Url: b[3] || old.btn2Url });
    if (linkedTokens.has(i.user.id)) {
      const tk = linkedTokens.get(i.user.id);
      if (linkedHeartbeat.has(i.user.id)) clearInterval(linkedHeartbeat.get(i.user.id));
      if (linkedWs.has(i.user.id)) { try { linkedWs.get(i.user.id).close(); } catch {} }
      startRpc(i.user.id, tk);
    }
    await i.reply({ content: "Đã lưu rồi ní! Check profile đi.", ephemeral: true });
    return true;
  }
  if (i.isChatInputCommand() && i.commandName === 'unlink') {
    stopRpc(i.user.id);
    await i.reply({ content: "Đã unlink + tắt RPC rồi ní.", ephemeral: true });
    return true;
  }
  if (i.isButton() && i.customId === 'quest_on') {
    if (!linkedTokens.has(i.user.id)) { await i.reply({ content: "Ní /link trước đã.", ephemeral: true }); return true; }
    const tk = linkedTokens.get(i.user.id);
    if (linkedHeartbeat.has(i.user.id)) clearInterval(linkedHeartbeat.get(i.user.id));
    if (linkedWs.has(i.user.id)) { try { linkedWs.get(i.user.id).close(); } catch {} }
    startRpc(i.user.id, tk);
    await i.reply({ content: "Đã bật Meta Quest rồi ní! 🥽📱", ephemeral: true });
    return true;
  }
  if (i.isButton() && i.customId === 'quest_off') {
    stopRpc(i.user.id);
    await i.reply({ content: "Đã tắt RPC rồi ní.", ephemeral: true });
    return true;
  }
  return false;
}
