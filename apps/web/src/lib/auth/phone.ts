/* ============================================================
 * PHONE NUMBERS (sign in with an SMS code)
 *
 * Supabase wants E.164: "+" then country code and number, no
 * spaces. People type local numbers ("012 345 678"), so a
 * leading 0 gets the default country code (Cambodia, +855).
 * Safe for the browser.
 * ============================================================ */

export const DEFAULT_COUNTRY_CODE = "855";

/** Six-digit code from the SMS. */
export const PHONE_CODE_PATTERN = /^\d{6}$/;

/** "+85512345678" from what the user typed, or null when it can't be a number. */
export function normalizePhone(input: unknown, countryCode: string = DEFAULT_COUNTRY_CODE): string | null {
  if (typeof input !== "string") {
    return null;
  }

  // Spaces, dashes, dots and brackets are only formatting.
  let phone = input.trim().replace(/[\s\-.()]/g, "");

  if (phone.startsWith("00")) {
    phone = `+${phone.slice(2)}`;
  } else if (phone.startsWith("0")) {
    phone = `+${countryCode}${phone.slice(1)}`;
  } else if (!phone.startsWith("+")) {
    phone = `+${phone}`;
  }

  // E.164: at most 15 digits; 8 is the shortest real number with its country code.
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

/** "+855 12 345 678" → hide most digits in messages: "+855 •••• 678". */
export function maskPhone(phone: string): string {
  return phone.length > 7 ? `${phone.slice(0, 4)} •••• ${phone.slice(-3)}` : phone;
}
