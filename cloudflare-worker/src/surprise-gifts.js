import {runNotifications} from './notifications.js';
export function randomBelow(max) {
  const limit=Math.floor(0x100000000/max)*max;
  const bytes=new Uint32Array(1);
  do {crypto.getRandomValues(bytes);} while(bytes[0]>=limit);
  return bytes[0]%max;
}
export async function runGiftNotifications(env,{sheet,bot},code) {
  return runNotifications(env,{sheet,bot});
}
