import { devIdToken, type DevIdentity, type IdTokenCredential } from "@smriti/app-core";

/** The development form supplies a name and email; Google supplies an ID token and nonce. */
export type GoogleIdentity = DevIdentity & { credential?: IdTokenCredential };

export function googleCredential(identity: GoogleIdentity): IdTokenCredential {
  return identity.credential ?? { provider: "google", idToken: devIdToken(identity), nonce: crypto.randomUUID() };
}
