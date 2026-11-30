// Adapted from LostCity Client-TS protocol behavior and the Runehive login experiment.
// Client reference: 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; see ../../LOSTCITY-LICENSE.
import { Buffer } from 'node:buffer';

const exponent = 58778699976184461502525193738213253649000149147835990136706041084440742975821n;
const modulus =
  7162900525229798032761816791230527296329313291232324290237849263501208207972894053929065636522363163621000728841182238772712427862772219676577293600221789n;

/** Host-provided session inputs; never serialize or log this object. */
export type LoginInputs = Readonly<{
  account: string;
  password: string;
  deviceId: number;
  checksums: Uint8Array;
  clientSeed: Uint8Array;
  serverSeed: Uint8Array;
}>;

/** Builds the protocol routing byte without revealing the account in an error. */
export function loginRoute(account: string): number {
  if (!/^[\x20-\x7e]{1,12}$/.test(account)) throw new Error('INVALID_CREDENTIAL_FORMAT');
  let value = 0n;
  for (const c of account.trim().toLowerCase().slice(0, 12)) {
    value *= 37n;
    if (c >= 'a' && c <= 'z') value += BigInt(c.charCodeAt(0) - 96);
    else if (c >= '0' && c <= '9') value += BigInt(c.charCodeAt(0) - 21);
  }
  while (value !== 0n && value % 37n === 0n) value /= 37n;
  return Number((value >> 16n) & 31n);
}

/** Encrypts the login payload with the pinned ordinary-client public key. */
function encrypt(bytes: Uint8Array): Buffer {
  let base = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
  let power = exponent;
  let result = 1n;
  while (power > 0n) {
    if ((power & 1n) !== 0n) result = (result * base) % modulus;
    base = (base * base) % modulus;
    power >>= 1n;
  }
  let hex = result.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  let encrypted = Buffer.from(hex, 'hex');
  if (((encrypted[0] ?? 0) & 128) !== 0) encrypted = Buffer.concat([Buffer.from([0]), encrypted]);
  return Buffer.concat([Buffer.from([encrypted.length]), encrypted]);
}

/** Validates login inputs without writing to a transport or exposing credentials. */
export function validateLogin(inputs: LoginInputs): void {
  loginRoute(inputs.account);
  if (!/^[\x20-\x7e]{1,20}$/.test(inputs.password)) throw new Error('INVALID_CREDENTIAL_FORMAT');
  if (!Number.isSafeInteger(inputs.deviceId) || inputs.deviceId < 0 || inputs.deviceId > 2147483647)
    throw new Error('INVALID_DEVICE_ID');
  if (inputs.checksums.length !== 40) throw new Error('INVALID_CACHE_RESPONSE');
  if (inputs.clientSeed.length !== 8 || inputs.serverSeed.length !== 8)
    throw new Error('INVALID_LOGIN_SEED');
}

/** Encodes one bounded login request and returns separate packet cipher seeds. */
export function encodeLogin(
  inputs: LoginInputs,
): Readonly<{ packet: Buffer; seeds: readonly number[] }> {
  validateLogin(inputs);
  const client = Buffer.from(inputs.clientSeed);
  const server = Buffer.from(inputs.serverSeed);
  const uid = Buffer.alloc(4);
  uid.writeInt32BE(inputs.deviceId);
  const credentials = Buffer.concat([
    Buffer.from([10]),
    client,
    server,
    uid,
    Buffer.from(`${inputs.account}\n${inputs.password}\n`, 'ascii'),
  ]);
  const body = Buffer.concat([
    Buffer.from([255, 1, 18, 0]),
    inputs.checksums.subarray(0, 36),
    encrypt(credentials),
  ]);
  if (body.length > 255) throw new Error('LOGIN_PACKET_TOO_LARGE');
  return {
    packet: Buffer.concat([Buffer.from([16, body.length]), body]),
    seeds: [
      client.readInt32BE(0),
      client.readInt32BE(4),
      server.readInt32BE(0),
      server.readInt32BE(4),
    ],
  };
}
