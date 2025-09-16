import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import api from 'axios';
import dotenv from 'dotenv';
import { Request } from 'express';
import fs from 'fs';
import mimetypes from 'mime-types';
import OpenAI from 'openai';
import { toFile } from 'openai/uploads';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

import config from '../config';
import { convert } from '../mapper/index';
import Cliente from '../src/chat.js';
import { generatePrompt } from '../src/prompt.js';
import { startAutoStatuses } from '../src/services/autoStatus.js';
import { registrarComprobantePago } from '../src/services/recibosService';
import { handleToolCalls } from '../src/services/toolService.js';
import { tools } from '../src/tools';
import { ServerOptions } from '../types/ServerOptions';

dotenv.config();
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
let mime: any; //crypto: any; //, aws: any;
if (config.webhook.uploadS3) {
  mime = config.webhook.uploadS3 ? mimetypes : null;
  //crypto = config.webhook.uploadS3 ? Crypto : null;
}
if (config?.websocket?.uploadS3) {
  mime = config.websocket.uploadS3 ? mimetypes : null;
  //crypto = config.websocket.uploadS3 ? Crypto : null;
}

async function transcribeWith(
  openaiFile: File,
  model = 'gpt-4o-mini-transcribe'
) {
  return openai.audio.transcriptions.create({
    model,
    file: openaiFile,
    language: 'es',
    // response_format: 'text',
  });
}

// Fallback: transcodificar a MP3 usando ffmpeg-static
async function transcodeToMp3(
  b: Buffer
): Promise<{ buf: Buffer; mime: string; filename: string }> {
  const ffmpegPath = (await import('ffmpeg-static')).default as string;
  const { mkdtemp, writeFile, readFile, unlink } = await import('fs/promises');
  const { tmpdir } = await import('os');
  const { join } = await import('path');
  const { spawn } = await import('child_process');

  const tmp = await mkdtemp(join(tmpdir(), 'oga2mp3-'));
  const inPath = join(tmp, `in.${initialExt}`);
  const outPath = join(tmp, 'out.mp3');
  await writeFile(inPath, b);

  await new Promise<void>((resolve, reject) => {
    const ff = spawn(ffmpegPath, [
      '-y',
      '-i',
      inPath,
      '-acodec',
      'libmp3lame',
      '-ar',
      '44100',
      '-b:a',
      '128k',
      outPath,
    ]);
    let stderr = '';
    ff.stderr.on('data', (d) => (stderr += d.toString()));
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${stderr}`));
    });
  });

  const mp3Buf = await readFile(outPath);
  await unlink(inPath).catch(() => {});
  await unlink(outPath).catch(() => {});
  return {
    buf: mp3Buf,
    mime: 'audio/mpeg',
    filename: `audio_${Date.now()}.mp3`,
  };
}

const SYSTEM_NUMBER = '5213331184802@c.us';

export function contactToArray(
  number: any,
  isGroup?: boolean,
  isNewsletter?: boolean
) {
  const localArr: any = [];
  if (Array.isArray(number)) {
    for (let contact of number) {
      isGroup || isNewsletter
        ? (contact = contact.split('@')[0])
        : (contact = contact.split('@')[0]?.replace(/[^\w ]/g, ''));
      if (contact !== '')
        if (isGroup) (localArr as any).push(`${contact}@g.us`);
        else if (isNewsletter) (localArr as any).push(`${contact}@newsletter`);
        else (localArr as any).push(`${contact}@c.us`);
    }
  } else {
    const arrContacts = number.split(/\s*[,;]\s*/g);
    for (let contact of arrContacts) {
      isGroup || isNewsletter
        ? (contact = contact.split('@')[0])
        : (contact = contact.split('@')[0]?.replace(/[^\w ]/g, ''));
      if (contact !== '')
        if (isGroup) (localArr as any).push(`${contact}@g.us`);
        else if (isNewsletter) (localArr as any).push(`${contact}@newsletter`);
        else (localArr as any).push(`${contact}@c.us`);
    }
  }

  return localArr;
}

export function groupToArray(group: any) {
  const localArr: any = [];
  if (Array.isArray(group)) {
    for (let contact of group) {
      contact = contact.split('@')[0];
      if (contact !== '') (localArr as any).push(`${contact}@g.us`);
    }
  } else {
    const arrContacts = group.split(/\s*[,;]\s*/g);
    for (let contact of arrContacts) {
      contact = contact.split('@')[0];
      if (contact !== '') (localArr as any).push(`${contact}@g.us`);
    }
  }

  return localArr;
}

export function groupNameToArray(group: any) {
  const localArr: any = [];
  if (Array.isArray(group)) {
    for (const contact of group) {
      if (contact !== '') (localArr as any).push(`${contact}`);
    }
  } else {
    const arrContacts = group.split(/\s*[,;]\s*/g);
    for (const contact of arrContacts) {
      if (contact !== '') (localArr as any).push(`${contact}`);
    }
  }

  return localArr;
}

export async function callWebHook(
  client: any,
  req: Request,
  event: any,
  data: any
) {
  const webhook =
    client?.config.webhook || req.serverOptions.webhook.url || false;
  if (webhook) {
    if (
      req.serverOptions.webhook?.ignore &&
      (req.serverOptions.webhook.ignore.includes(event) ||
        req.serverOptions.webhook.ignore.includes(data?.from) ||
        req.serverOptions.webhook.ignore.includes(data?.type))
    )
      return;
    if (req.serverOptions.webhook.autoDownload)
      await autoDownload(client, req, data);
    try {
      const chatId =
        data.from ||
        data.chatId ||
        (data.chatId ? data.chatId._serialized : null);
      data = Object.assign({ event: event, session: client.session }, data);
      if (req.serverOptions.mapper.enable)
        data = await convert(req.serverOptions.mapper.prefix, data);
      api
        .post(webhook, data)
        .then(() => {
          try {
            const events = ['unreadmessages', 'onmessage'];
            if (events.includes(event) && req.serverOptions.webhook.readMessage)
              client.sendSeen(chatId);
          } catch (e) {}
        })
        .catch((e) => {
          req.logger.warn('Error calling Webhook.', e);
        });
    } catch (e) {
      req.logger.error(e);
    }
  }
}

function sanitizeCaptionForUrl(caption) {
  if (!caption || typeof caption !== 'string') {
    return 'no-caption';
  }
  return (
    caption
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .toLowerCase()
      .slice(0, 50)
      .replace(/^-|-$/, '') || 'no-caption'
  );
}

/**
 * Downloads and uploads WhatsApp media to S3, generates an image description, and stores it in the thread.
 * Skips broadcast and group messages.
 * @param {any} client - WhatsApp client
 * @param {any} req - Request object with server options
 * @param {any} message - WhatsApp message object
 * @returns {Promise<string|null>} - Returns the S3 URL if uploaded, null otherwise
 */
let switch_autoanswer = false;
export async function autoDownload(
  client: any,
  req: any,
  message: any
): Promise<string | null> {
  try {
    if (/broadcast|newsletter|@g.us/.test(message.from)) {
      console.log(`⏭️ Skipping media from ${message.from}`);
      return null;
    }

    //startAutoStatuses(client);
    if (
      message.to === SYSTEM_NUMBER &&
      message.from == SYSTEM_NUMBER &&
      message.body == 'Prender'
    ) {
      switch_autoanswer = true;
      console.log('chatbot encendido');
      return null;
    }

    if (
      message.to === SYSTEM_NUMBER &&
      message.from == SYSTEM_NUMBER &&
      message.body == 'Apagar'
    ) {
      switch_autoanswer = false;
      console.log('chatbot apagado');
      return null;
    }

    const from = message.from;
    const account_id = process.env.ACCOUNT_ID!;

    const notifyName = message.notifyName || message.sender.name || from;

    const isSystem = from === SYSTEM_NUMBER;
    const searchField =
      SYSTEM_NUMBER === message.from ? message.to : message.from;
    const phone = searchField.replace('521', '').replace('@c.us', '');
    // Buscar cliente existente
    let thread = await Cliente.findOne({ phone, account_id });

    console.log(message);
    // Crear o actualizar cliente (con upsert seguro)
    if (!thread) {
      thread = await Cliente.findOneAndUpdate(
        { from: searchField, account_id },
        {
          $setOnInsert: {
            phone,
            from: searchField,
            name: isSystem ? undefined : notifyName,
            email: '',
            address: '',
            rfc: '',
            messages: [],
            quotes: [],
            work_orders: [],
            firstMessageTime: new Date(),
            createdAt: new Date(),
          },
          $set: {
            updatedAt: new Date(),
          },
        },
        { new: true, upsert: true }
      );
    }

    // Inicializar mensajes si están vacíos
    if (!thread.messages || thread.messages.length === 0) {
      thread.messages = [
        {
          role: 'system',
          content: (await generatePrompt(searchField, notifyName)).trim(),
          timeStamps: new Date(),
        },
      ];

      thread.firstMessageTime = thread.firstMessageTime || new Date();
    }

    // Agregar mensaje citado del sistema (si aplica), se agregan todos mis envios a los mensajes

    if (isSystem && message.body) {
      console.log('mensaje ingresado por el sistema');
      if (message.type === 'document') {
        thread.messages.push({
          role: 'system',
          content: 'documento enviado con el nombre: ' + message.filename,
          timeStamps: new Date(),
        });
      } else if (message.type === 'image') {
        thread.messages.push({
          role: 'system',
          content: 'Caption de imagen enviada por system: ' + message.caption,
          timeStamps: new Date(),
        });
      } else {
        console.log(message.body);
        thread.messages.push({
          role: 'system',
          content: message.body,
          timeStamps: new Date(),
        });
      }

      thread.updatedAt = new Date();
      await thread.save();
    }

    // Detectores de tipo de media
    const isImage =
      message.type?.startsWith('image') ||
      message.mimetype?.startsWith('image/');
    const isVideo =
      message.type?.startsWith('video') ||
      message.mimetype?.startsWith('video/');
    const isAudio =
      message.type?.startsWith('audio') ||
      message.mimetype?.startsWith('audio/');

    let s3Url: string | null = null;
    let mediaDescription: string | null = null;

    if (
      (isImage || isVideo || isAudio) &&
      (message.mimetype || message.isMedia || message.isMMS)
    ) {
      const buffer = await client.decryptFile(message);

      // --- Upload a S3 ---
      if (
        req.serverOptions?.webhook?.uploadS3 ||
        req.serverOptions?.websocket?.uploadS3
      ) {
        const s3Client = new S3Client({
          region: config.aws_s3.region,
          credentials: {
            accessKeyId: config.aws_s3.access_key_id,
            secretAccessKey: config.aws_s3.secret_key,
          },
          endpoint: config.aws_s3.endpoint,
          forcePathStyle: config.aws_s3?.forcePathStyle || false,
        });

        const bucketName = config.aws_s3.defaultBucketName;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const sanitizedCaption = sanitizeCaptionForUrl(message.caption || '');
        const fileExtension = mime.extension(message.mimetype || '') || 'bin';
        const baseName =
          sanitizedCaption ||
          (isImage
            ? 'imagen'
            : isVideo
            ? 'video'
            : isAudio
            ? 'audio'
            : 'archivo');
        const fileName = `${from}/${baseName}_${timestamp}.${fileExtension}`;

        await s3Client.send(
          new PutObjectCommand({
            Bucket: bucketName,
            Key: fileName,
            Body: buffer,
            ContentType: message.mimetype || 'application/octet-stream',
            ACL: 'public-read',
          })
        );

        const baseUrl = `https://${bucketName}.s3.${config.aws_s3.region}.amazonaws.com`;
        s3Url = `${baseUrl}/${fileName}`;
        console.log('S3 URL:', s3Url);
      }

      if (s3Url) {
        try {
          if (isImage) {
            // ---------- ANÁLISIS DE IMAGEN ----------
            const response = await openai.chat.completions.create({
              model: 'gpt-5-nano',
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'text',
                      text: `
                Analiza esta imagen y describe el contenido con mayor detalle posible, si contiene medidas incluyelas en la descripción. 
                Si la imagen se trata de un comprobante bancario, genera un resumen estructurado usando exactamente este formato ya que se requiere para recabar la información estructuradamente:

            # COMPROBANTE DE TRANSFERENCIA

                Fecha transferencia: <ej. 23 julio 2025>
                Hora transferencia: <ej. 20:31>
                Monto: <$1,500.00>
                Tipo de operación: <descripción breve>
                Banco origen: <nombre banco>
                Cuenta origen: <últimos dígitos o enmascarada>
                Banco destino: <nombre banco>
                Cuenta destino: <últimos dígitos o enmascarada>
                Beneficiario: <nombre parcial>
                Referencia: <clave parcialmente oculta>
                Concepto: <motivo si aparece>

                Si no es un comprobante, describe brevemente el contenido en español.
                                `.trim(),
                    },
                    { type: 'image_url', image_url: { url: s3Url } },
                  ],
                },
              ],
            });

            mediaDescription =
              response.choices[0]?.message?.content?.trim() ||
              'No descripción disponible';

            const comprobanteKeys = [
              'transferencia',
              'depósito',
              'deposito',
              'pago realizado',
              'pago recibido',
              'spei',
              'clabe',
              'referencia',
              'folio',
              'bbva',
              'banorte',
              'santander',
              'banamex',
              'banco',
              'cajero',
            ];
            const isPotentialReceipt = comprobanteKeys.some((k) =>
              mediaDescription.toLowerCase().includes(k)
            );

            if (isPotentialReceipt) {
              await registrarComprobantePago(
                thread,
                s3Url,
                mediaDescription,
                from
              );
            }
          } else if (isAudio) {
            // --------- TRANSCRIPCIÓN DE AUDIO con soporte .oga ---------
            // 1) Intento rápido: renombrar a .ogg (audio/ogg)
            const extFromMime = mime.extension(message.mimetype || '') || 'ogg';
            const looksLikeOga =
              extFromMime === 'oga' || s3Url?.endsWith('.oga');
            const initialExt = looksLikeOga ? 'ogg' : extFromMime; // .oga -> .ogg
            const initialMime = looksLikeOga
              ? 'audio/ogg'
              : message.mimetype || 'audio/ogg';

            try {
              // Intento 1: renombrar a .ogg
              const audioFileOgg = await toFile(
                buffer,
                `audio_${Date.now()}.${initialExt}`,
                { type: initialMime }
              );

              let transcription;
              try {
                transcription = await transcribeWith(audioFileOgg);
              } catch (e: any) {
                const msg = `${e?.message || e}`;
                const code = e?.code || e?.error?.code;
                const unsupported =
                  /unsupported/i.test(msg) || code === 'unsupported_value';

                if (!unsupported) throw e;

                // Intento 2: fallback -> MP3 y reintentar
                console.warn(
                  'Transcripción: formato no soportado, transcodificando a MP3…',
                  msg
                );
                const mp3 = await transcodeToMp3(buffer);
                const audioFileMp3 = await toFile(mp3.buf, mp3.filename, {
                  type: mp3.mime,
                });
                transcription = await transcribeWith(audioFileMp3);
              }

              mediaDescription =
                (transcription?.text ?? '').toString().trim() ||
                '(transcripción vacía)';
            } catch (err) {
              console.error('Transcripción de audio fallida:', err);
              mediaDescription = 'No se pudo transcribir el audio';
            }
          } else if (isVideo) {
            // --------- VIDEO: SOLO LINK, SIN ANÁLISIS ----------
            mediaDescription = null;
          }

          // ---------- MENSAJE AL HILO ----------
          const content = isImage
            ? `Imagen enviada a S3: ${s3Url} por ${
                message.from
              }\nDescripción: ${mediaDescription}\nTítulo: ${
                message.caption || ''
              }`
            : isAudio
            ? `Audio enviado a S3: ${s3Url} por ${
                message.from
              }\nTranscripción: ${
                mediaDescription || '(sin transcripción)'
              }\nTítulo: ${message.caption || ''}`
            : `Video enviado a S3: ${s3Url} por ${message.from}\n(Tipo: ${
                message.mimetype || 'desconocido'
              })\nTítulo: ${message.caption || ''}`;

          thread.messages.push({
            role: isSystem ? 'system' : 'user',
            content,
            timeStamps: new Date(),
          });
          thread.updatedAt = new Date();

          // Reenvío solo si es imagen (evita problemas con audio/video)
        } catch (err) {
          console.error('Error procesando media:', err);
          // Si algo falla aquí, aún así se hace save en finally
        } finally {
          await thread.save();
        }
        return s3Url;
      }
    }

    // Se agregan mensajes del usuario
    if (
      typeof message.body === 'string' &&
      message.body.trim() !== '' &&
      !isSystem
    ) {
      thread.messages.push({
        role: 'user',
        content:
          message.body.trim() +
          ` Tiempo envio: ${new Date().toLocaleString('es-MX', {
            timeZone: 'America/Mexico_City',
          })}`,
        timeStamps: new Date(),
      });

      if (thread.name == undefined || thread.name == '') {
        thread.name = message.sender.name;
      }

      thread.updatedAt = new Date();
      await thread.save();

      try {
        const response = await openai.chat.completions.create({
          model: 'gpt-5-mini',
          messages: thread.messages,
          tools,
          tool_choice: 'auto',
        });

        const toolMessage = response.choices[0]?.message;
        if (toolMessage?.content && !toolMessage.tool_calls) {
          if (switch_autoanswer) {
            await client.startTyping(from);
            await client.sendText(from, `${toolMessage.content}`);
          } else {
            thread.next_message_sugested = toolMessage.content;
            const savedMessage = await thread.save();
            console.log(savedMessage.next_message_sugested);
          }
        }

        if (toolMessage?.tool_calls) {
          await handleToolCalls(
            toolMessage.tool_calls,
            thread,
            from,
            notifyName,
            client,
            message,
            toolMessage,
            switch_autoanswer
          );
        }
      } catch (error) {
        console.error('OpenAI chat error:', error);
      }
    }

    return null;
  } catch (error) {
    console.error('Error in autoDownload:', error);
    return null;
  }
}

export async function startAllSessions(config: any, logger: any) {
  try {
    await api.post(
      `${config.host}:${config.port}/api/${config.secretKey}/start-all`
    );
  } catch (e) {
    logger.error(e);
  }
}

export async function startHelper(client: any, req: any) {
  await startAutoStatuses(client);
  if (req.serverOptions.webhook.allUnreadOnStart) await sendUnread(client, req);

  if (req.serverOptions.archive.enable) await archive(client, req);
}

async function sendUnread(client: any, req: any) {
  req.logger.info(`${client.session} : Inicio enviar mensagens não lidas`);

  try {
    const chats = await client.getAllChatsWithMessages(true);

    if (chats && chats.length > 0) {
      for (let i = 0; i < chats.length; i++)
        for (let j = 0; j < chats[i].msgs.length; j++) {
          callWebHook(client, req, 'unreadmessages', chats[i].msgs[j]);
        }
    }

    req.logger.info(`${client.session} : Fim enviar mensagens não lidas`);
  } catch (ex) {
    req.logger.error(ex);
  }
}

async function archive(client: any, req: any) {
  async function sleep(time: number) {
    return new Promise((resolve) => setTimeout(resolve, time * 10));
  }

  req.logger.info(`${client.session} : Inicio arquivando chats`);

  try {
    let chats = await client.getAllChats();
    if (chats && Array.isArray(chats) && chats.length > 0) {
      chats = chats.filter((c) => !c.archive);
    }
    if (chats && Array.isArray(chats) && chats.length > 0) {
      for (let i = 0; i < chats.length; i++) {
        const date = new Date(chats[i].t * 1000);

        if (DaysBetween(date) > req.serverOptions.archive.daysToArchive) {
          await client.archiveChat(
            chats[i].id.id || chats[i].id._serialized,
            true
          );
          await sleep(
            Math.floor(Math.random() * req.serverOptions.archive.waitTime + 1)
          );
        }
      }
    }
    req.logger.info(`${client.session} : Fim arquivando chats`);
  } catch (ex) {
    req.logger.error(ex);
  }
}

function DaysBetween(StartDate: Date) {
  const endDate = new Date();
  // The number of milliseconds in all UTC days (no DST)
  const oneDay = 1000 * 60 * 60 * 24;

  // A day in UTC always lasts 24 hours (unlike in other time formats)
  const start = Date.UTC(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate()
  );
  const end = Date.UTC(
    StartDate.getFullYear(),
    StartDate.getMonth(),
    StartDate.getDate()
  );

  // so it's safe to divide by 24 hours
  return (start - end) / oneDay;
}

export function createFolders() {
  const __dirname = path.resolve(path.dirname(''));
  const dirFiles = path.resolve(__dirname, 'WhatsAppImages');
  if (!fs.existsSync(dirFiles)) {
    fs.mkdirSync(dirFiles);
  }

  const dirUpload = path.resolve(__dirname, 'uploads');
  if (!fs.existsSync(dirUpload)) {
    fs.mkdirSync(dirUpload);
  }
}

export function strToBool(s: string) {
  return /^(true|1)$/i.test(s);
}

export function getIPAddress() {
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface: any = interfaces[devName];
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (
        alias.family === 'IPv4' &&
        alias.address !== '127.0.0.1' &&
        !alias.internal
      )
        console.log(alias.address);
      return alias.address;
    }
  }
  return '0.0.0.0';
}

export function setMaxListners(serverOptions: ServerOptions) {
  if (serverOptions && Number.isInteger(serverOptions.maxListeners)) {
    process.setMaxListeners(serverOptions.maxListeners);
  }
}

export const unlinkAsync = promisify(fs.unlink);

export function createCatalogLink(session: any) {
  const [wid] = session.split('@');
  return `https://wa.me/c/${wid}`;
}
