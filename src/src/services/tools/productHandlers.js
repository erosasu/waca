// services/tools/productHandlers.js
import { getProductImages, quoteMultipleProducts } from '../productService.js';
import { formatContact, validateToolArguments } from '../../utils.js';

export const productHandlers = {
  async getProductImages(args, { client, message }) {
    validateToolArguments(args, ['query']);
    const results = await getProductImages(args.query);
    if (Array.isArray(results)) {
      for (const image of results) {
        await client.sendImage(
          message.from,
          image.imagePath,
          image.descripcion,
          image.descripcion
        );
      }
    }
  },

  async quoteMultipleProducts(
    args,
    { client, thread, contact, customerName, switch_autoanswer }
  ) {
    validateToolArguments(args, ['products']);
    const customerInfo = {
      contact: formatContact(contact),
      customerName,
      address: thread.address,
      from: thread.from,
    };
    const quotation = await quoteMultipleProducts(args, customerInfo);

    if (quotation._id && switch_autoanswer) {
      client.startTyping(thread.from);
      await client.sendText(
        thread.from,
        `El precio aproximado del producto que solicitas es de: $${quotation.precioCliente} Permíteme revisarlo para confirmarte si es exactamente o varía. Gracias.`
      );
    }
  },
};
