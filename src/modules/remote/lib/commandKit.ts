import type { CommandError, CommandResult } from "@/modules/commands";

/** One remote command: validates its payload and answers a JSON value. */
export type RemoteHandler = (payload: unknown) => unknown | Promise<unknown>;
export type RemoteHandlers = Record<string, RemoteHandler>;

export function fail(code: CommandError["code"], message: string): never {
  throw { code, message } satisfies CommandError;
}

export function invalid(message: string): never {
  fail("invalid_payload", message);
}

export function payloadObject(payload: unknown): Record<string, unknown> {
  if (payload === undefined || payload === null) return {};
  if (typeof payload !== "object" || Array.isArray(payload))
    invalid("Expected an object payload");
  return payload as Record<string, unknown>;
}

export function optionalString(
  value: unknown,
  name: string,
  maxChars: number,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") invalid(`${name} must be a string`);
  if (value.length > maxChars)
    invalid(`${name} is limited to ${maxChars} characters`);
  return value;
}

export function isUploadId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

export function errorOf(error: unknown): CommandError {
  if (
    typeof error === "object" &&
    error !== null &&
    typeof (error as CommandError).code === "string" &&
    typeof (error as CommandError).message === "string"
  )
    return error as CommandError;
  return {
    code: "command_failed",
    message:
      error instanceof Error
        ? error.message
        : typeof error === "string" && error.length > 0
          ? error
          : "Remote command failed",
  };
}

/** Runs `command` when one of `handlers` owns it; null when none does. */
export async function runRemoteHandler(
  handlers: RemoteHandlers,
  command: string,
  payload: unknown,
): Promise<CommandResult | null> {
  // Own keys only, so a name such as "toString" never reaches the prototype.
  const handler: RemoteHandler | undefined = Object.getOwnPropertyDescriptor(
    handlers,
    command,
  )?.value;
  if (!handler) return null;
  try {
    return { ok: true, value: (await handler(payload)) ?? {} };
  } catch (error) {
    return { ok: false, error: errorOf(error) };
  }
}

/** Shortens text for a phone screen, keeping its start. */
export function clip(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}
