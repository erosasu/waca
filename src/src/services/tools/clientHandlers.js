// services/tools/clientHandlers.js
import { validateToolArguments } from '../../utils.js';
import { createAgendaItem } from '../agendaService.ts';
//import { MaterialPendiente } from '../../models/MaterialPendiente.js';

export const clientHandlers = {
  async getClientAddress(args, { thread }) {
    validateToolArguments(args, ['address']);
    thread.address = args.address;
    await thread.save();
  },

  async getClientEmail(args, { thread }) {
    validateToolArguments(args, ['email']);
    thread.email = args.email;
    await thread.save();
  },

  async getClientName(args, { thread }) {
    validateToolArguments(args, ['name']);
    thread.name = args.name;
  },

  /*async agregarMaterialAListaDeCompra(args, { client, message, thread }) {
    validateToolArguments(args, ['material', 'cantidad', 'razon']);
    const nombreCliente = thread.name || message.notifyName || message.from;

    await MaterialPendiente.create({
      material: args.material,
      cantidad: args.cantidad,
      razon: args.razon,
      cliente: nombreCliente,
      from: message.from,
      creadoPor: 'bot',
      fecha: new Date(),
      estado: 'pendiente',
    });

    await client.sendText(
      process.env.SYSTEM_NUMBER,
      `🧾 Nuevo material agregado:\n📌 ${args.material}\n📦 Cantidad: ${args.cantidad}\n📋 Razón: ${args.razon}\n👤 Cliente: ${nombreCliente}`
    );

    await client.sendText(
      message.from,
      `¡Gracias ${nombreCliente}! He registrado el material "${args.material}" para su compra.`
    );
  },
*/
  async createAgendaItem(
    args,
    { client, thread, message, contact, customerName }
  ) {
    validateToolArguments(args, ['tipo', 'titulo', 'fechaISO']);
    const {
      tipo,
      titulo,
      descripcion,
      fechaISO,
      ubicacion,
      clienteNombre,
      clienteContacto,
      material,
      cantidad,
      fuenteMensajeTs,
    } = args;

    const res = await createAgendaItem({
      tipo,
      titulo,
      descripcion,
      fechaISO,
      ubicacion,
      clienteNombre: clienteNombre || thread.name || customerName,
      clienteContacto: clienteContacto || contact,
      material,
      cantidad,
      account_id: process.env.ACCOUNT_ID,
      thread_id: thread._id,
      fuenteMensajeTs:
        fuenteMensajeTs || message?.timestamp || new Date().toISOString(),
    });

    if (!res.duplicated) {
      await client.sendText(
        '521' + thread.phone,
        `🗓️ ✅ Recordatorio creado: "${titulo}" — ${new Date(
          res.item.fechaISO
        ).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}`
      );
    }
  },
};
