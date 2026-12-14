/** Keep image and native-bridge encoding linear without constructing a
 * binary string the size of the input on older WebViews. */
export function encodeBase64(bytes: Uint8Array): string {
  const native = (Uint8Array.prototype as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  // Multiple of three: only the final block can have base64 padding.
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += 0x6000) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 0x6000)));
  }
  return encoded;
}
