const SIMPLE_COMMANDS = new Set(['status', 'list', 'service-stop']);

/** Parses one versioned local control request without echoing invalid input. */
export function parseControlRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('INVALID_CONTROL_REQUEST');
  const keys = Object.keys(value).sort();
  if (value.version !== 1 || typeof value.command !== 'string')
    throw new Error('INVALID_CONTROL_REQUEST');
  if (SIMPLE_COMMANDS.has(value.command)) {
    if (keys.join(',') !== 'command,version') throw new Error('INVALID_CONTROL_REQUEST');
    return { version: 1, command: value.command };
  }
  if (
    !['bot-start', 'bot-recover', 'bot-stop', 'bot-acknowledge', 'bot-evidence'].includes(
      value.command,
    )
  )
    throw new Error('INVALID_CONTROL_REQUEST');
  const expected = ['bot-start', 'bot-recover'].includes(value.command)
    ? 'command,name,password,version'
    : 'command,name,version';
  if (keys.join(',') !== expected) throw new Error('INVALID_CONTROL_REQUEST');
  if (
    typeof value.name !== 'string' ||
    !/^[\x20-\x7e]{1,12}$/.test(value.name) ||
    value.name.trim() !== value.name ||
    value.name.length === 0
  )
    throw new Error('INVALID_CONTROL_REQUEST');
  if (!['bot-start', 'bot-recover'].includes(value.command))
    return { version: 1, command: value.command, name: value.name };
  if (typeof value.password !== 'string' || !/^[\x20-\x7e]{1,20}$/.test(value.password))
    throw new Error('INVALID_CONTROL_REQUEST');
  return { version: 1, command: value.command, name: value.name, password: value.password };
}
