// services/tools/systemHandlers.js
import { config } from '../../config.js';

export const systemHandlers = {
  async sendAccountInfo(args, { client, message, thread }) {
    const results = config.bank.accountInfo;
    const lastBotMsg = [...(thread.messages || [])]
      .reverse()
      .find((m) => m.role !== 'user');
    if (lastBotMsg && lastBotMsg.content === results) {
      console.log('[sendAccountInfo] Mensaje duplicado detectado, no se envía');
      return;
    }
    await client.sendText(message.from, results);
  },

  async sendAddress(args, { client, message }) {
    await client.sendLocation(
      message.from,
      '20.74780046035927',
      '-103.3983425131533',
      'México'
    );
  },

  async sendCatalog(args, { client, message }) {
    const text = `Revisa nuestro catálogo aquí: ${config.catalog.url}`;
    await client.sendText(message.from, text);
  },
};
