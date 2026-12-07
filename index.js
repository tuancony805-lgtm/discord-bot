const { Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, Events } = require('discord.js');
const WebSocket = require('ws');

const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_ID = "ID_APP_CUA_NI";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const linkedTokens = new Map();
const linkedWs = new Map();
const linkedHeartbeat = new Map();

function stopRpc(userId) {
    if (linkedHeartbeat.has(userId)) {
        clearInterval(linkedHeartbeat.get(userId));
        linkedHeartbeat.delete(userId);
    }
    if (linkedWs.has(userId)) {
        try { linkedWs.get(userId).close(); } catch {}
        linkedWs.delete(userId);
    }
    linkedTokens.delete(userId);
}

function startRpc(userId, token) {
    linkedTokens.set(userId, token);

    const connect = () => {
        const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
        linkedWs.set(userId, ws);

        ws.on('message', (data) => {
            const payload = JSON.parse(data);
            if (payload.op === 10) {
                const interval = payload.d.heartbeat_interval;
                const hb = setInterval(() => {
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ op: 1, d: null }));
                    }
                }, interval);
                linkedHeartbeat.set(userId, hb);

                ws.send(JSON.stringify({
                    op: 2,
                    d: {
                        token: token,
                        properties: { os: "iOS", browser: "Discord iOS", device: "iPhone" },
                        presence: {
                            activities: [{
                                name: "Meta Quest 3",
                                type: 0,
                                application_id: APP_ID,
                                details: "Đang chơi trên Meta Quest 3",
                                state: "VR - Beat Saber",
                                assets: {
                                    large_image: "meta-quest",
                                    large_text: "Meta Quest 3",
                                    small_image: "quest-small",
                                    small_text: "VR Mode"
                                },
                                buttons: [
                                    { label: "Discord của tui", url: "https://discord.gg/link-cua-ni" },
                                    { label: "TikTok của tui", url: "https://tiktok.com/@nick-cua-ni" }
                                ]
                            }],
                            status: "online",
                            afk: false
                        }
                    }
                }));
            }
            if (payload.op === 9) ws.close();
        });

        ws.on('close', () => {
            if (linkedTokens.has(userId)) {
                setTimeout(() => {
                    if (linkedTokens.has(userId)) connect();
                }, 5000);
            }
        });

        ws.on('error', () => {});
    };

    connect();
}

client.once(Events.ClientReady, async () => {
    console.log(`Bot online: ${client.user.tag}`);
    const commands = [
        new SlashCommandBuilder().setName('link').setDescription('Link token để treo RPC').addStringOption(o => o.setName('token').setDescription('Token acc của ní').setRequired(true)),
        new SlashCommandBuilder().setName('panel').setDescription('Hiện panel Meta Quest'),
        new SlashCommandBuilder().setName('unlink').setDescription('Gỡ RPC'),
    ];
    await client.application.commands.set(commands);
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand() && interaction.commandName === 'link') {
        const token = interaction.options.getString('token');
        await interaction.deferReply({ ephemeral: true });
        stopRpc(interaction.user.id);
        linkedTokens.set(interaction.user.id, token);
        await interaction.editReply("Đã link xong! Gõ /panel để bật Meta Quest.");
        return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'panel') {
        const embed = new EmbedBuilder()
            .setTitle("🥽 META QUEST RPC")
            .setDescription("Bấm nút dưới để bật trạng thái Meta Quest.")
            .setColor(0x8b5cf6)
            .addFields({ name: "Trạng thái", value: "Đang chơi trên Meta Quest 3\nVR - Beat Saber" });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('quest_on').setLabel('🥽 Bật Meta Quest').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('quest_off').setLabel('❌ Tắt RPC').setStyle(ButtonStyle.Danger),
        );
        await interaction.reply({ embeds: [embed], components: [row] });
        return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'unlink') {
        stopRpc(interaction.user.id);
        await interaction.reply({ content: "Đã unlink + tắt RPC rồi ní.", ephemeral: true });
        return;
    }

    if (interaction.isButton()) {
        if (interaction.customId === 'quest_on') {
            if (!linkedTokens.has(interaction.user.id)) {
                await interaction.reply({ content: "Ní /link token trước đã ní ơi.", ephemeral: true });
                return;
            }
            const token = linkedTokens.get(interaction.user.id);
            if (linkedHeartbeat.has(interaction.user.id)) clearInterval(linkedHeartbeat.get(interaction.user.id));
            if (linkedWs.has(interaction.user.id)) { try { linkedWs.get(interaction.user.id).close(); } catch {} }
            startRpc(interaction.user.id, token);
            await interaction.reply({ content: "Đã bật Meta Quest rồi ní! Check profile đi 🥽📱", ephemeral: true });
            return;
        }
        if (interaction.customId === 'quest_off') {
            stopRpc(interaction.user.id);
            await interaction.reply({ content: "Đã tắt RPC rồi ní.", ephemeral: true });
            return;
        }
    }
});

client.login(BOT_TOKEN);
