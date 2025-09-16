// services/toolService.js
import { formatContact, validateToolArguments } from '../utils.js';
import { ApiError, ValidationError } from '../errors.js';
import { productHandlers } from './tools/productHandlers.js';
import { clientHandlers } from './tools/clientHandlers.js';
import { systemHandlers } from './tools/systemHandlers.js';

const executingTools = new Set();

async function safeSendText(client, to, text, thread) {
  const lastBotMsg = [...(thread.messages || [])]
    .reverse()
    .find((m) => m.role !== 'user');
  if (lastBotMsg && lastBotMsg.content === text) {
    console.log('[safeSendText] Mensaje duplicado detectado, no se enviará.');
    return;
  }
  await client.sendText(to, text);
}

async function handleToolCall(
  toolCall,
  thread,
  client,
  message,
  contact,
  customerName,
  switch_autoanswer
) {
  const toolCallId = toolCall.id;
  const toolFunctionName = toolCall.function?.name;
  let toolArguments = {};

  try {
    toolArguments =
      typeof toolCall.function?.arguments === 'string'
        ? JSON.parse(toolCall.function.arguments)
        : toolCall.function?.arguments || {};
  } catch (err) {
    throw new ValidationError(
      `Invalid arguments for ${toolFunctionName}: ${err.message}`
    );
  }

  const key = toolFunctionName + JSON.stringify(toolArguments);

  // Evitar ejecuciones duplicadas
  if (executingTools.has(toolCallId)) {
    console.log(`[ToolService] ToolCall ${toolCallId} ya en ejecución`);
    return;
  }
  if (!thread.lastExecuted) thread.lastExecuted = [];
  if (thread.lastExecuted.includes(key)) {
    console.log(`[ToolService] ToolCall repetido (${key}), ignorado`);
    return;
  }

  executingTools.add(toolCallId);

  try {
    const handlers = {
      ...productHandlers,
      ...clientHandlers,
      ...systemHandlers,
    };

    if (handlers[toolFunctionName]) {
      await handlers[toolFunctionName](toolArguments, {
        client,
        message,
        thread,
        contact,
        customerName,
        safeSendText,
        switch_autoanswer,
      });
    } else {
      console.log(`[ToolService] Función ${toolFunctionName} no implementada`);
    }

    // Guardar historial de ejecución
    thread.lastExecuted.push(key);
    if (thread.lastExecuted.length > 20) thread.lastExecuted.shift();
  } catch (err) {
    console.error(`[ToolService] Error ejecutando ${toolFunctionName}:`, err);
  } finally {
    executingTools.delete(toolCallId);
  }
}

export async function handleToolCalls(
  toolCalls,
  thread,
  contact,
  customerName,
  client,
  message,
  toolMessage,
  switch_autoanswer
) {
  if (!toolCalls || toolCalls.length === 0) {
    console.log('[ToolService] No tool calls identificados');
    return;
  }

  // Filtrar duplicados en la misma tanda
  const uniqueToolCalls = [];
  const seen = new Set();
  for (const toolCall of toolCalls) {
    const key =
      toolCall.function.name + JSON.stringify(toolCall.function.arguments);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueToolCalls.push(toolCall);
    }
  }

  for (const toolCall of uniqueToolCalls) {
    await handleToolCall(
      toolCall,
      thread,
      client,
      message,
      contact,
      customerName,
      switch_autoanswer
    );
  }

  await thread.save();
}
