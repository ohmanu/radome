import { z } from 'zod';

/**
 * JSON-RPC 2.0 over a loopback WebSocket (ADR-0001). Clients authenticate with the
 * per-start token in the first message (`daemon.hello`).
 */
export const RpcId = z.union([z.string(), z.number()]);

export const RpcRequest = z.object({
  jsonrpc: z.literal('2.0'),
  id: RpcId,
  method: z.string(),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof RpcRequest>;

export const RpcNotification = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  params: z.unknown().optional(),
});
export type RpcNotification = z.infer<typeof RpcNotification>;

export const RpcError = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type RpcError = z.infer<typeof RpcError>;

export const RpcResponse = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id: RpcId, result: z.unknown() }),
  z.object({ jsonrpc: z.literal('2.0'), id: RpcId.nullable(), error: RpcError }),
]);
export type RpcResponse = z.infer<typeof RpcResponse>;

export const RpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  Internal: -32603,
  Unauthorized: -32001,
  NotFound: -32004,
} as const;

/** Request methods: params and result schemas. */
export const Methods = {
  'daemon.hello': {
    params: z.object({ token: z.string(), client: z.string() }),
    result: z.object({ version: z.string(), pid: z.number().int() }),
  },
  'daemon.ping': {
    params: z.object({}).optional(),
    result: z.object({ pong: z.literal(true), uptimeMs: z.number() }),
  },
  'pty.spawn': {
    params: z.object({
      cols: z.number().int().min(2).max(1000),
      rows: z.number().int().min(2).max(500),
      cwd: z.string().optional(),
      shell: z.string().optional(),
      sessionId: z.string().optional(),
    }),
    result: z.object({ id: z.string(), shell: z.string(), pid: z.number().int() }),
  },
  'pty.write': { params: z.object({ id: z.string(), data: z.string() }), result: z.null() },
  'pty.resize': {
    params: z.object({
      id: z.string(),
      cols: z.number().int().min(2).max(1000),
      rows: z.number().int().min(2).max(500),
    }),
    result: z.null(),
  },
  'pty.kill': { params: z.object({ id: z.string() }), result: z.null() },
} as const;
export type MethodName = keyof typeof Methods;
export type MethodParams<M extends MethodName> = z.input<(typeof Methods)[M]['params']>;
export type MethodResult<M extends MethodName> = z.infer<(typeof Methods)[M]['result']>;

/** Server → client notifications. */
export const Notifications = {
  'pty.data': z.object({ id: z.string(), data: z.string() }),
  'pty.exit': z.object({ id: z.string(), exitCode: z.number().int(), signal: z.number().int().optional() }),
} as const;
export type NotificationName = keyof typeof Notifications;
export type NotificationParams<N extends NotificationName> = z.infer<(typeof Notifications)[N]>;
