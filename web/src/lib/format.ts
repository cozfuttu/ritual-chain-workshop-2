import { formatEther } from "viem";

/** 0x1234…abcd */
export function shortenAddress(address?: string, chars = 4): string {
  if (!address) return "";
  if (address.length < 2 + chars * 2) return address;
  return `${address.slice(0, 2 + chars)}…${address.slice(-chars)}`;
}

/** Format a wei value as a human native-token amount, e.g. "1.5 RITUAL". */
export function formatRitual(wei?: bigint, symbol = "RITUAL"): string {
  if (wei === undefined) return "-";
  return `${trimZeros(formatEther(wei))} ${symbol}`;
}

/** formatEther keeps trailing zeros; a UI does not want "1.500000000000000000". */
export function trimZeros(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/\.?0+$/, "");
}

/** Long URLs would blow out a card, so show enough to recognise the endpoint. */
export function shortenUrl(url: string, max = 44): string {
  if (url.length <= max) return url;
  return `${url.slice(0, max - 12)}…${url.slice(-10)}`;
}

export function isAddressEqual(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}
