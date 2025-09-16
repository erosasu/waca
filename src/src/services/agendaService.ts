// services/agendaService.ts
import crypto from 'crypto';

import { AgendaItem } from '../AgendaItem.js';

// Normaliza fecha: si viene solo fecha (YYYY-MM-DD), agrega 09:00 local -06:00
export function normalizeISO(fechaISO: string): string {
  // si ya trae “T”, la respetamos
  if (fechaISO.includes('T')) return fechaISO;
  // agrega 09:00 hora CDMX por defecto
  return `${fechaISO}T09:00:00-06:00`;
}

// Crea hash para evitar duplicados (mismo día/hora + título + contacto)
export function buildUniqueHash(
  titulo: string,
  fechaISO: string,
  clienteContacto?: string
) {
  const base = `${titulo.trim().toLowerCase()}|${new Date(
    fechaISO
  ).getTime()}|${(clienteContacto || '').trim()}`;
  return crypto.createHash('sha1').update(base).digest('hex');
}

// (Opcional) Crear evento en Google Calendar — activa con config.googleCalendar.enabled
/*export async function createGCalEventIfEnabled(item: any) {
  if (!config.googleCalendar?.enabled) return { eventId: null, htmlLink: null };
  // Aquí iría tu integración real con googleapis (service account / OAuth).
  // Deja este stub listo:
  try {
    // const gcal = await getGoogleClient();
    // const res = await gcal.events.insert({ ... });
    // return { eventId: res.data.id, htmlLink: res.data.htmlLink };
    return {
      eventId: 'stub-event-id',
      htmlLink: 'https://calendar.google.com/event?stub',
    };
  } catch (e) {
    console.error('Google Calendar error:', e);
    return { eventId: null, htmlLink: null };
  }
}*/

// Alta principal
export async function createAgendaItem({
  tipo,
  titulo,
  descripcion,
  fechaISO,
  ubicacion,
  clienteNombre,
  clienteContacto,
  material,
  cantidad,
  account_id,
  thread_id,
  fuenteMensajeTs,
}: any) {
  const fechaNorm = normalizeISO(fechaISO);
  const hashUnico = buildUniqueHash(titulo, fechaNorm, clienteContacto);

  // Rechaza duplicados exactos
  const yaExiste = await AgendaItem.findOne({ hashUnico, account_id });
  if (yaExiste) return { ok: true, duplicated: true, item: yaExiste };

  const item = new AgendaItem({
    tipo,
    titulo,
    descripcion,
    fechaISO: new Date(fechaNorm),
    ubicacion,
    clienteNombre,
    clienteContacto,
    material,
    cantidad,
    account_id,
    thread_id,
    fuenteMensajeTs,
    hashUnico,
  });

  // (Opcional) intenta crear evento de calendario
  const { eventId, htmlLink } = await createGCalEventIfEnabled(item);
  if (eventId) {
    item.gcal_eventId = eventId;
    item.gcal_htmlLink = htmlLink;
  }

  const saved = await item.save();
  return { ok: true, duplicated: false, item: saved };
}
