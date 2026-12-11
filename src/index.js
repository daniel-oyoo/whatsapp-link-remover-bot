require('dotenv').config();
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');

// Configuration from .env
const TARGET_GROUP_NAME = process.env.TARGET_GROUP_NAME;
const TARGET_GROUP_ID = process.env.TARGET_GROUP_ID || ''; // Optional: lock by exact ID
const ALLOWED_INVITE_CODE = process.env.ALLOWED_INVITE_CODE;

// Initialize WhatsApp Client with LocalAuth (saves session so QR scan is only needed once)
const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu'
        ]
    }
});

// 1. Display QR code in terminal for initial login
client.on('qr', (qr) => {
    console.log('\n[QR CODE] Scan this with the BOT WhatsApp number:\n');
    qrcode.generate(qr, { small: true });
});

// 2. Ready confirmation
client.on('ready', () => {
    console.log(' WhatsApp Link Remover Bot is ONLINE and monitoring!');
    console.log(` Target Group: "${TARGET_GROUP_NAME}"`);
});

// 3. Handle disconnections cleanly
client.on('disconnected', (reason) => {
    console.log(' Client disconnected:', reason);
    console.log('Restarting or re-scan QR code if session expired.');
});

/**
 * Checks if a message contains a prohibited link while ignoring the group's own invite link.
 */
function containsProhibitedLink(text, allowedInviteCode) {
    if (!text) return false;

    // Remove the group's own invite link variations before checking for other links
    let cleanedText = text;
    if (allowedInviteCode) {
        const ownInviteRegex = new RegExp(
            `(https?:\\/\\/)?(www\\.)?chat\\.whatsapp\\.com\\/${allowedInviteCode}\\S*`,
            'gi'
        );
        cleanedText = cleanedText.replace(ownInviteRegex, '');
    }

    // Broad link regex: matches http://, https://, www., shorteners (bit.ly, t.me), and domain TLDs
    const linkRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)|(\b[a-z0-9-]+\.(com|net|org|io|co|me|ly|gg|xyz|info|biz|tv|app|dev|tech|online|site|store|shop|link|click|us|uk|ke|ng|za|in)\b(\/[^\s]*)?)/i;

    return linkRegex.test(cleanedText);
}

// 4. Listen to all incoming group messages
client.on('message', async (msg) => {
    try {
        const chat = await msg.getChat();

        // Rule: Monitor ONLY group chats
        if (!chat.isGroup) return;

        // Log Group ID on first activity so you can lock TARGET_GROUP_ID in .env
        if (chat.name === TARGET_GROUP_NAME && !TARGET_GROUP_ID) {
            console.log(` Detected Group ID for "${chat.name}": ${chat.id._serialized}`);
        }

        // Rule: Monitor 1 specific group only
        const isTargetGroup = TARGET_GROUP_ID
            ? chat.id._serialized === TARGET_GROUP_ID
            : chat.name === TARGET_GROUP_NAME;

        if (!isTargetGroup) return;

        // Ignore messages sent by the bot itself
        if (msg.fromMe) return;

        // Identify the sender inside the group
        const senderId = msg.author || msg.from;
        const participant = chat.participants.find(
            (p) => p.id._serialized === senderId
        );

        // Rule: IGNORE messages from admins (including superadmins)
        if (participant && (participant.isAdmin || participant.isSuperAdmin)) {
            return;
        }

        // Check message body (covers both plain text AND captions on images/videos)
        const messageText = msg.body || '';
        if (!containsProhibitedLink(messageText, ALLOWED_INVITE_CODE)) {
            return;
        }

        console.log(` Prohibited link detected from ${senderId}: "${messageText}"`);

        // Step A: Delete the message for everyone instantly
        await msg.delete(true);
        console.log(' Message deleted for everyone.');

        // Step B: Remove the member from the group instantly
        await chat.removeParticipants([senderId]);
        console.log(` Removed participant: ${senderId}`);

        // Step C: Announce removal in the group with @mention
        const contact = await client.getContactById(senderId);
        const userNumber = contact.number || senderId.split('@')[0];

        await chat.sendMessage(`@${userNumber} was removed for sending a link`, {
            mentions: [contact]
        });

    } catch (error) {
        console.error(' Error processing message:', error.message);
    }
});

// Start the client
client.initialize();