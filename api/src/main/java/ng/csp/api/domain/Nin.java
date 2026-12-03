package ng.csp.api.domain;

import java.nio.charset.StandardCharsets;
import ng.csp.api.crypto.KeyVault;
import org.springframework.stereotype.Component;

/**
 * The NIN, which is never stored in the clear.
 *
 * <p>Level 3 under the cloud policy. One representation: {@link #hmac} — deterministic, for
 * matching and deduplication. One NIN is one member, and the unique index on this column is
 * what enforces it. Reversing it needs the key.
 *
 * <p>There used to be a second representation, the value itself encrypted for a path that
 * might re-transmit it to NIMC. The design (§9, Appendix A) keeps verification receipts, not
 * the number, and no such path is documented anywhere — no caller ever read the ciphertext
 * back — so the column is gone (V22) and so are the encrypt/decrypt methods. A NIN that must
 * be shown to NIMC again is re-supplied by the member and verified as a vNIN token, never
 * recovered from storage.
 *
 * <p>The cryptography is not here. It is behind {@link KeyVault}, which either derives keys from
 * configuration for local work or reaches an in-country HSM where the key never leaves the device.
 * This class owns the two things that are about NINs rather than about keys: that a NIN is
 * normalised before it is matched, and that nothing else in the system touches one.
 *
 * <p>That second part is why this is one small class. Every read and write of a NIN goes through
 * these two methods, so "where could a NIN leak from" has a short answer.
 */
@Component
public class Nin {

  private final KeyVault keys;

  public Nin(KeyVault keys) {
    this.keys = keys;
  }

  /** Normalised first, so 1234 5678 901 and 12345678901 are the same person. */
  public byte[] hmac(String nin) {
    if (nin == null || nin.isBlank()) {
      return null;
    }
    return keys.hmac(KeyVault.Purpose.NIN_HMAC, bytes(nin));
  }

  private static byte[] bytes(String nin) {
    return normalise(nin).getBytes(StandardCharsets.UTF_8);
  }

  private static String normalise(String nin) {
    return nin.replaceAll("\\D", "");
  }
}
